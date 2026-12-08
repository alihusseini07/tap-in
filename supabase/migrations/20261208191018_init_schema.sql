-- Tap In schema (#3): sessions, steps, decisions, steers, plus link access.
-- Plan: docs/plans/2026-12-08-3-schema.md.
--
-- Who can do what:
-- - The server (the Edge Function, with the secret key / service_role) writes
--   everything; RLS doesn't apply to it.
-- - Browsers (teammates) never log in. The page signs in anonymously, then
--   calls join_session(token) with the token from its /s/ or /d/ link. That
--   records a row in `viewers`, and RLS lets the browser read that session.
--   Realtime uses the same RLS.
-- - Browsers can't write to any table. They answer decisions and send steers
--   only through answer_decision() and send_steer().
-- - The publishable key alone (anon role) can do nothing.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One row per shared Claude Code session.
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  -- The hooks' session_id. Never readable by browsers (see grants below):
  -- the plugin names its session with it.
  claude_session_id text not null unique,
  title text check (char_length(title) <= 200),
  host_name text check (char_length(host_name) <= 100),
  -- Folder name only, never the full path (it can contain the host's username).
  project text check (char_length(project) <= 200),
  status text not null default 'live' check (status in ('live', 'ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

-- The live timeline: host prompts, tool calls and Claude's replies.
-- PreToolUse inserts a tool step as 'running'; PostToolUse updates the same
-- row (found by tool_use_id) to 'done' or 'failed'.
create table public.steps (
  id bigint generated always as identity primary key,  -- also the display order
  session_id uuid not null references public.sessions (id) on delete cascade,
  kind text not null check (kind in ('prompt', 'tool', 'reply', 'notice')),
  tool_use_id text,
  tool_name text,
  agent_id text,  -- set inside subagents
  summary text not null check (char_length(summary) between 1 and 500),  -- "Reading src/signup.tsx"
  detail text check (char_length(detail) <= 10000),  -- short result, prompt or reply; redacted on the laptop
  status text check (status in ('running', 'done', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer check (duration_ms >= 0),
  unique (session_id, tool_use_id)
);

create index steps_session_id_idx on public.steps (session_id, id);

-- Options are a JSON array of at most 5 objects, each with a string label of
-- 1 to 200 characters (decisions.answer holds a label, and is capped at 200).
create function public.valid_options(p_options jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case
    when jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) > 5 then false
    else coalesce((
      select bool_and(coalesce(jsonb_typeof(o->'label') = 'string'
                               and char_length(o->>'label') between 1 and 200, false))
        from jsonb_array_elements(p_options) o
    ), true)
  end
$$;

-- One row per decision brief.
create table public.decisions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  -- The ask_teammate call's id, which links the decision to its session (#8).
  tool_use_id text unique,
  source text not null check (source in ('claude', 'host')),
  role text check (char_length(role) <= 100),  -- who it's for: "designer"
  assignee text check (char_length(assignee) <= 100),  -- "Maya"
  question text not null check (char_length(question) between 1 and 500),
  -- [{label, tradeoff}]; empty for a plain approve / reject.
  options jsonb not null default '[]' check (public.valid_options(options)),
  recommendation text check (char_length(recommendation) <= 200),
  recommendation_reason text check (char_length(recommendation_reason) <= 2000),
  -- The rest of the brief, display only: why_you, affects, undo, context,
  -- evidence. Shape in docs/data-model.md.
  brief jsonb not null default '{}' check (jsonb_typeof(brief) = 'object'),
  blocking boolean not null default false,  -- is Claude waiting on this?
  status text not null default 'open'
    check (status in ('open', 'answered', 'provisional', 'escalated', 'cancelled')),
  deadline timestamptz,
  fallback text check (fallback in ('recommend', 'escalate')),
  answer text check (char_length(answer) <= 200),  -- an option label, 'approve' or 'reject'
  note text check (char_length(note) <= 2000),
  answered_by text,
  answered_by_user uuid references auth.users (id) on delete set null,
  answered_at timestamptz,
  delivered_at timestamptz,  -- null: not yet returned to Claude
  created_at timestamptz not null default now(),
  unique (id, session_id)  -- lets links check a decision belongs to its session
);

create index decisions_session_id_idx on public.decisions (session_id);

-- Notes from viewers to Claude, delivered at the next hook.
create table public.steers (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions (id) on delete cascade,
  body text not null check (char_length(btrim(body)) >= 1 and char_length(body) <= 2000),
  author_name text not null check (char_length(author_name) <= 60),
  author_user uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);

create index steers_pending_idx on public.steers (session_id) where delivered_at is null;

-- A random, URL-safe link token: 128 bits, 22 characters.
create function public.new_link_token() returns text
language sql volatile set search_path = ''
as $$
  select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_')
$$;

-- Share links. /s/<token> (decision_id null) or /d/<token> (opens that
-- decision). Either grants the whole session (Ali, Dec 8). No browser can
-- read this table.
create table public.links (
  token text primary key default public.new_link_token(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  decision_id uuid,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (decision_id, session_id)
    references public.decisions (id, session_id) on delete cascade
);

-- For revoking every link of a session, and cascading deletes.
create index links_session_id_idx on public.links (session_id);

-- Who has joined which session through which link. Written only by
-- join_session(). One row per link a browser used; access lasts while any of
-- them isn't revoked, so revoking a link cuts off everyone who joined only
-- through it.
create table public.viewers (
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  link_token text not null references public.links (token) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id, link_token)
);

create index viewers_user_id_idx on public.viewers (user_id);
create index viewers_link_token_idx on public.viewers (link_token);  -- cascading link deletes

-- ---------------------------------------------------------------------------
-- Privileges. Supabase grants everything on new public tables to anon and
-- authenticated by default; take that back and grant only reads.
-- ---------------------------------------------------------------------------

revoke all on public.sessions, public.steps, public.decisions, public.steers,
  public.links, public.viewers from anon, authenticated;

grant select (id, title, host_name, project, status, created_at, ended_at)
  on public.sessions to authenticated;
grant select on public.steps, public.decisions, public.steers, public.viewers
  to authenticated;

revoke execute on function public.new_link_token() from public, anon, authenticated;
revoke execute on function public.valid_options(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.sessions enable row level security;
alter table public.steps enable row level security;
alter table public.decisions enable row level security;
alter table public.steers enable row level security;
alter table public.links enable row level security;  -- no policies: server only
alter table public.viewers enable row level security;

-- The signed-in browser's name in this session, if it joined through any link
-- that is still live; null otherwise. security definer so the policies don't
-- go through viewers' and links' own RLS.
create function public.viewer_name(p_session_id uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select v.display_name
    from public.viewers v
    join public.links l on l.token = v.link_token
   where v.session_id = p_session_id
     and v.user_id = (select auth.uid())
     and l.revoked_at is null
   limit 1
$$;

-- Has the signed-in browser joined this session through a live link?
create function public.can_view_session(p_session_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.viewer_name(p_session_id) is not null
$$;

create policy "viewers read their sessions" on public.sessions
  for select to authenticated using (public.can_view_session(id));

create policy "viewers read their sessions' steps" on public.steps
  for select to authenticated using (public.can_view_session(session_id));

create policy "viewers read their sessions' decisions" on public.decisions
  for select to authenticated using (public.can_view_session(session_id));

create policy "viewers read their sessions' steers" on public.steers
  for select to authenticated using (public.can_view_session(session_id));

create policy "viewers read their own rows" on public.viewers
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Browser functions. Each checks the caller itself.
-- Errors: P0002 = no such link / not a viewer (the same answer either way, so
-- nothing leaks), P0001 = decision closed, 22023 = invalid answer,
-- 23514 = steer too short or too long (table check).
-- ---------------------------------------------------------------------------

-- Join a session with the token from a /s/ or /d/ link. Returns the session,
-- and for a /d/ link the decision the page should open. A blank name keeps
-- the browser's name from an earlier join, or is "Guest" on a first join.
create function public.join_session(p_token text, p_display_name text default null)
returns table (session_id uuid, decision_id uuid)
language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_link public.links;
  v_name text := left(nullif(btrim(p_display_name), ''), 60);
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;

  select l.* into v_link from public.links l
   where l.token = p_token and l.revoked_at is null;
  if not found then
    raise exception 'this link is invalid or has been turned off' using errcode = 'P0002';
  end if;

  if v_name is null then
    select v.display_name into v_name from public.viewers v
     where v.session_id = v_link.session_id and v.user_id = v_uid
     limit 1;
    v_name := coalesce(v_name, 'Guest');
  end if;

  insert into public.viewers (session_id, user_id, link_token, display_name)
  values (v_link.session_id, v_uid, v_link.token, v_name)
  on conflict (session_id, user_id, link_token) do nothing;

  -- One name per browser per session, whichever link it came through.
  update public.viewers v set display_name = v_name
   where v.session_id = v_link.session_id and v.user_id = v_uid;

  return query select v_link.session_id, v_link.decision_id;
end;
$$;

-- Answer a decision: an option's label, 'approve' or 'reject', plus a note.
-- Works while the decision is open, provisional (a reviewer overturning
-- Claude's fallback, #19) or escalated (the backup answering). Clears
-- delivered_at so the answer reaches Claude.
create function public.answer_decision(p_decision_id uuid, p_answer text, p_note text default null)
returns public.decisions
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_decision public.decisions;
  v_name text;
  v_answer text := btrim(p_answer);
begin
  select d.* into v_decision from public.decisions d where d.id = p_decision_id for update;
  if found then
    v_name := public.viewer_name(v_decision.session_id);
  end if;
  if v_name is null then
    raise exception 'no such decision' using errcode = 'P0002';
  end if;

  if v_decision.status not in ('open', 'provisional', 'escalated') then
    raise exception 'this decision is already %', v_decision.status using errcode = 'P0001';
  end if;

  if v_answer is null
     or not (v_answer in ('approve', 'reject')
             or exists (select 1 from jsonb_array_elements(v_decision.options) o
                         where o->>'label' = v_answer)) then
    raise exception 'answer with one of the options, approve or reject' using errcode = '22023';
  end if;

  update public.decisions
     set status = 'answered',
         answer = v_answer,
         note = nullif(btrim(p_note), ''),
         answered_by = v_name,
         answered_by_user = v_uid,
         answered_at = now(),
         delivered_at = null
   where id = p_decision_id
  returning * into v_decision;

  return v_decision;
end;
$$;

-- Send a note to Claude in a session the browser has joined.
create function public.send_steer(p_session_id uuid, p_body text)
returns public.steers
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_steer public.steers;
begin
  v_name := public.viewer_name(p_session_id);
  if v_name is null then
    raise exception 'no such session' using errcode = 'P0002';
  end if;

  insert into public.steers (session_id, body, author_name, author_user)
  values (p_session_id, coalesce(btrim(p_body), ''), v_name, v_uid)
  returning * into v_steer;

  return v_steer;
end;
$$;

revoke execute on function public.viewer_name(uuid) from public, anon, authenticated;
revoke execute on function public.can_view_session(uuid) from public, anon;
revoke execute on function public.join_session(text, text) from public, anon;
revoke execute on function public.answer_decision(uuid, text, text) from public, anon;
revoke execute on function public.send_steer(uuid, text) from public, anon;
grant execute on function public.can_view_session(uuid) to authenticated;
grant execute on function public.join_session(text, text) to authenticated;
grant execute on function public.answer_decision(uuid, text, text) to authenticated;
grant execute on function public.send_steer(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: the tables the web app watches. links and viewers stay out.
-- ---------------------------------------------------------------------------

alter publication supabase_realtime
  add table public.sessions, public.steps, public.decisions, public.steers;
