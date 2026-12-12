-- A brief's files (#100, Stage 4; plan:
-- docs/plans/2026-12-11-100-file-panel.md). ask_teammate attaches the
-- current text of up to 5 project files its `affects` names
-- (plugin/scripts/files.mjs, briefFiles), redacted on the laptop. They're
-- stored as `files` rows of the decision rather than of a step, with their
-- text in `file_texts` (no hunks: nothing changed), so the live page opens
-- them in the same file panel, and a stop deletes their text with the rest.

alter table public.files
  add column decision_id uuid references public.decisions (id) on delete cascade,
  -- A file belongs to a Write or Edit step, or to a brief.
  add constraint files_step_or_decision check ((step_id is null) <> (decision_id is null)),
  -- A brief sent again (the same call) updates its files.
  add constraint files_decision_path_key unique (decision_id, path);

-- Stores a brief's files for its decision, or updates them when the same
-- call is sent again. `p_files` is a list of at most 5 `{path, text}`.
-- Returns how many it stored: 0 when the session isn't live. 22023 for a
-- decision of another session, or files that aren't such a list; the
-- tables' checks give 23514 (lengths).
create function public.record_brief_files(p_claude_session_id text, p_decision_id uuid, p_files jsonb)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_session uuid;
  v_file jsonb;
  v_id bigint;
  v_count integer := 0;
begin
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) > 5 then
    raise exception 'files must be a list of at most 5 {path, text}' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_files) f
     where jsonb_typeof(f) <> 'object'
        or jsonb_typeof(f->'path') is distinct from 'string'
        or jsonb_typeof(f->'text') is distinct from 'string'
  ) then
    raise exception 'each file needs a path and a text' using errcode = '22023';
  end if;

  select s.id into v_session from public.sessions s
   where s.claude_session_id = p_claude_session_id and s.status = 'live';
  if v_session is null then
    return 0;
  end if;
  if not exists (select 1 from public.decisions d where d.id = p_decision_id and d.session_id = v_session) then
    raise exception 'that decision is not this session''s' using errcode = '22023';
  end if;

  for v_file in select * from jsonb_array_elements(p_files)
  loop
    insert into public.files (session_id, decision_id, path)
    values (v_session, p_decision_id, v_file->>'path')
    on conflict (decision_id, path) do update set path = excluded.path
    returning id into v_id;

    insert into public.file_texts (file_id, session_id, hunks, text)
    values (v_id, v_session, null, v_file->>'text')
    on conflict (file_id) do update set hunks = null, text = excluded.text;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke execute on function public.record_brief_files(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_brief_files(text, uuid, jsonb) to service_role;
