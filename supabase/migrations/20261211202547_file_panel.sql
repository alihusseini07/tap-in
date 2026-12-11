-- A shared session's file changes (#100; plan:
-- docs/plans/2026-12-11-100-file-panel.md). For each Write and Edit, the
-- plugin sends the redacted diff and the whole file after the change
-- (plugin/scripts/files.mjs), so viewers can open them on the live page.
--
-- Two tables, so the text never rides on Realtime:
--   files       what changed (path, new file, too big to show whole), one row
--               per Write or Edit step. In the Realtime publication, so open
--               pages hear about each change live.
--   file_texts  the redacted hunks and whole file. Not published: the page
--               fetches it when a viewer opens the file. Up to 200 KB a
--               change would fit under Realtime's 1,024 KB payload cap, but
--               it would ride every viewer's stream whether they open it or
--               not, and an oversized row silently loses its long fields.
--
-- Both are readable like steps (can_view_session), so revoking the links
-- cuts viewers off, and written only by the Edge Function, through
-- record_file. Stopping sharing (and the idle end, #43) deletes the
-- session's file_texts (Ali, Dec 11); the files rows and the steps' counts
-- stay.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.files (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions (id) on delete cascade,
  -- The Write or Edit step it came from. (#100, Stage 4 adds briefs' files.)
  step_id bigint unique references public.steps (id) on delete cascade,
  -- Relative to the project, redacted on the laptop.
  path text not null check (char_length(path) between 1 and 500),
  -- A new file: every line added.
  created boolean not null default false,
  -- Over 200 KB or 5,000 lines: the hunks only, no whole file.
  too_big boolean not null default false,
  created_at timestamptz not null default now()
);

create index files_session_id_idx on public.files (session_id, id);

create table public.file_texts (
  file_id bigint primary key references public.files (id) on delete cascade,
  -- Kept here too, so a stop can delete a session's texts and the policy
  -- needs no join.
  session_id uuid not null references public.sessions (id) on delete cascade,
  -- Claude Code's structuredPatch, every line rebuilt from the redacted
  -- texts. Null for a new file, or a Write whose patch didn't apply.
  hunks jsonb check (hunks is null or char_length(hunks::text) <= 300000),
  -- The whole file after the change, redacted. Null when too big.
  text text check (text is null or char_length(text) <= 200000),
  check (hunks is not null or text is not null)
);

create index file_texts_session_id_idx on public.file_texts (session_id);

-- A list of hunks, each { oldStart, oldLines, newStart, newLines } numbers
-- and `lines`, strings that start with " ", "+", "-" or "\".
create function public.valid_hunks(p_hunks jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when jsonb_typeof(p_hunks) <> 'array' then false
    else coalesce((
      select bool_and(
        case
          when jsonb_typeof(h) <> 'object' or jsonb_typeof(h->'lines') is distinct from 'array' then false
          else jsonb_typeof(h->'oldStart') = 'number' and jsonb_typeof(h->'oldLines') = 'number'
           and jsonb_typeof(h->'newStart') = 'number' and jsonb_typeof(h->'newLines') = 'number'
           and coalesce((
             select bool_and(jsonb_typeof(l) = 'string' and left(l #>> '{}', 1) in (' ', '+', '-', '\'))
               from jsonb_array_elements(h->'lines') l
           ), true)
        end)
        from jsonb_array_elements(p_hunks) h
    ), true)
  end
$$;

-- ---------------------------------------------------------------------------
-- Access: read like steps; no browser writes
-- ---------------------------------------------------------------------------

alter table public.files enable row level security;
alter table public.file_texts enable row level security;

revoke all on public.files, public.file_texts from anon, authenticated;
grant select on public.files, public.file_texts to authenticated;

create policy "viewers read their sessions' files" on public.files
  for select to authenticated using (public.can_view_session(session_id));

create policy "viewers read their sessions' file texts" on public.file_texts
  for select to authenticated using (public.can_view_session(session_id));

alter publication supabase_realtime add table public.files;

-- ---------------------------------------------------------------------------
-- record_file: the Edge Function's `file` action
-- ---------------------------------------------------------------------------

-- Stores a Write's or Edit's file change for its step, or updates it when the
-- same call is sent again. Returns the files row's id, or null when the
-- session isn't live or has no Write or Edit step for the call (its
-- PreToolUse never arrived): nothing is stored then.
create function public.record_file(
  p_claude_session_id text,
  p_tool_use_id text,
  p_path text,
  p_created boolean,
  p_too_big boolean,
  p_hunks jsonb,
  p_text text
)
returns bigint
language plpgsql volatile set search_path = ''
as $$
declare
  v_session uuid;
  v_step bigint;
  v_file bigint;
begin
  if p_hunks is null and p_text is null then
    raise exception 'a file change needs its text or its hunks' using errcode = '22023';
  end if;
  if p_hunks is not null and not public.valid_hunks(p_hunks) then
    raise exception 'hunks must be a list of {oldStart, oldLines, newStart, newLines, lines}' using errcode = '22023';
  end if;
  if coalesce(p_too_big, false) and p_text is not null then
    raise exception 'a file too big to show whole has no text' using errcode = '22023';
  end if;

  select s.id into v_session from public.sessions s
   where s.claude_session_id = p_claude_session_id and s.status = 'live';
  if v_session is null then
    return null;
  end if;

  select st.id into v_step from public.steps st
   where st.session_id = v_session
     and st.tool_use_id = p_tool_use_id
     and st.kind = 'tool'
     and st.tool_name in ('Write', 'Edit', 'MultiEdit');
  if v_step is null then
    return null;
  end if;

  insert into public.files (session_id, step_id, path, created, too_big)
  values (v_session, v_step, p_path, coalesce(p_created, false), coalesce(p_too_big, false))
  on conflict (step_id) do update
     set path = excluded.path, created = excluded.created, too_big = excluded.too_big
  returning id into v_file;

  insert into public.file_texts (file_id, session_id, hunks, text)
  values (v_file, v_session, p_hunks, p_text)
  on conflict (file_id) do update set hunks = excluded.hunks, text = excluded.text;

  return v_file;
end;
$$;

revoke execute on function public.valid_hunks(jsonb) from public, anon, authenticated;
revoke execute on function public.record_file(text, text, text, boolean, boolean, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_file(text, text, text, boolean, boolean, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- stop_sharing: as in 20261210211808_sharing_steps, plus deleting the
-- session's file texts (Ali, Dec 11). Same signature, so replaced in place
-- and its grants kept; end_idle_sessions calls it, so the idle end deletes
-- them too.
-- ---------------------------------------------------------------------------

create or replace function public.stop_sharing(p_claude_session_id text, p_idle boolean default false)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_session_id uuid;
  v_revoked integer;
  v_ended integer;
begin
  select s.id into v_session_id from public.sessions s
   where s.claude_session_id = p_claude_session_id
     for update;
  if v_session_id is null then
    return 0;
  end if;

  update public.links l set revoked_at = now()
   where l.session_id = v_session_id and l.revoked_at is null;
  get diagnostics v_revoked = row_count;

  update public.sessions s set status = 'ended', ended_at = now()
   where s.id = v_session_id and s.status = 'live';
  get diagnostics v_ended = row_count;

  if v_ended = 1 then
    -- The cron job's 60 minutes (20261209221804_end_idle_sessions).
    insert into public.steps (session_id, kind, summary)
    values (v_session_id, 'sharing',
            case when p_idle then 'Sharing ended: no activity for an hour' else 'The host stopped sharing' end);
  end if;

  -- #100: whole files are a bigger thing to keep than steps, and after a
  -- stop nobody can open them anyway.
  delete from public.file_texts t where t.session_id = v_session_id;

  return v_revoked;
end;
$$;
