-- What viewers can do (#71, Stage 1). Plan: docs/plans/2026-12-13-71-viewer-permissions.md.
--
-- A host chooses, on their account page, what viewers may do on the live
-- page: answer permission prompts (#16), answer Claude's questions (#17) and
-- send notes to Claude, skill requests included (#14, #78). Each is on or
-- off; everything is on until the host turns something off (Ali, Dec 13:
-- account defaults, not per session, and no plugin setting). Decision
-- briefs are always answerable: the host sent them to be answered.
--
-- The switches are the account's (viewer_permissions), copied onto each of
-- its sessions (sessions.viewers_*): start_sharing copies them, and a change
-- reaches the host's live sessions at once through a trigger. So the
-- server's check and the page read the same columns, Realtime carries a
-- change to open pages through their sessions subscription, and viewers
-- never read the host's own row. A session with no host account (the plugin
-- isn't linked) keeps everything on.
--
-- The host's own account is never limited: answering their own prompt from
-- a phone is the point. join_session now says whether the caller is the
-- session's host (is_host), so the page keeps the host's controls; host_user
-- itself stays hidden.
--
-- A refusal is errcode TI403: Tap In's own, so the page never confuses it
-- with P0001 ("taken"), P0002 ("stopped"), or a real grant or RLS error
-- (42501).

-- ---------------------------------------------------------------------------
-- The account's switches
-- ---------------------------------------------------------------------------

create table public.viewer_permissions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  answer_prompts boolean not null default true,
  answer_questions boolean not null default true,
  send_notes boolean not null default true,
  updated_at timestamptz not null default now()
);

revoke all on public.viewer_permissions from anon, authenticated;
grant select on public.viewer_permissions to authenticated;
alter table public.viewer_permissions enable row level security;

create policy "accounts read their own viewer permissions" on public.viewer_permissions
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Copied onto sessions
-- ---------------------------------------------------------------------------

alter table public.sessions
  add column viewers_answer_prompts boolean not null default true,
  add column viewers_answer_questions boolean not null default true,
  add column viewers_send_notes boolean not null default true;

grant select (viewers_answer_prompts, viewers_answer_questions, viewers_send_notes)
  on public.sessions to authenticated;

-- A session's switches from its host's account, or all on with none.
-- Writes only when something changed, so Realtime sends no empty update.
create function public.sync_viewer_permissions(p_session_id uuid) returns void
language sql volatile security definer set search_path = ''
as $$
  with wanted as (
    select coalesce(p.answer_prompts, true) as prompts,
           coalesce(p.answer_questions, true) as questions,
           coalesce(p.send_notes, true) as notes
      from public.sessions s
      left join public.viewer_permissions p on p.user_id = s.host_user
     where s.id = p_session_id
  )
  update public.sessions s
     set viewers_answer_prompts = w.prompts,
         viewers_answer_questions = w.questions,
         viewers_send_notes = w.notes
    from wanted w
   where s.id = p_session_id
     and (s.viewers_answer_prompts, s.viewers_answer_questions, s.viewers_send_notes)
         is distinct from (w.prompts, w.questions, w.notes)
$$;
revoke execute on function public.sync_viewer_permissions(uuid) from public, anon, authenticated;

-- A change reaches the host's live sessions at once (Ali, Dec 13). Ended
-- sessions keep what they had; sharing again copies the switches afresh.
create function public.viewer_permissions_changed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.sync_viewer_permissions(s.id)
     from public.sessions s
    where s.host_user = new.user_id and s.status = 'live';
  return null;
end;
$$;
revoke execute on function public.viewer_permissions_changed() from public, anon, authenticated;

create trigger viewer_permissions_changed
after insert or update on public.viewer_permissions
for each row execute function public.viewer_permissions_changed();

-- ---------------------------------------------------------------------------
-- set_viewer_permissions: the account page's one write
-- ---------------------------------------------------------------------------

create function public.set_viewer_permissions(
  p_answer_prompts boolean,
  p_answer_questions boolean,
  p_send_notes boolean
)
returns public.viewer_permissions
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_row public.viewer_permissions;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if p_answer_prompts is null or p_answer_questions is null or p_send_notes is null then
    raise exception 'set every switch' using errcode = '22023';
  end if;

  insert into public.viewer_permissions as vp (user_id, answer_prompts, answer_questions, send_notes)
  values ((select auth.uid()), p_answer_prompts, p_answer_questions, p_send_notes)
  on conflict (user_id) do update
     set answer_prompts = excluded.answer_prompts,
         answer_questions = excluded.answer_questions,
         send_notes = excluded.send_notes,
         updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;
revoke execute on function public.set_viewer_permissions(boolean, boolean, boolean) from public, anon;
grant execute on function public.set_viewer_permissions(boolean, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- The check: may the caller do this in this session?
-- ---------------------------------------------------------------------------

-- `p_action` is 'prompts', 'questions' or 'notes'. The host's own account
-- always may. Callers check the caller is a viewer first (viewer_name).
create function public.viewer_may(p_session_id uuid, p_action text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select s.host_user = (select auth.uid())
           or case p_action
                when 'prompts' then s.viewers_answer_prompts
                when 'questions' then s.viewers_answer_questions
                when 'notes' then s.viewers_send_notes
              end
      from public.sessions s
     where s.id = p_session_id
  ), false)
$$;
revoke execute on function public.viewer_may(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- start_sharing: as in 20261210211808_sharing_steps, plus copying the host's
-- switches. Same signature, so replaced in place and its grants kept.
-- ---------------------------------------------------------------------------

create or replace function public.start_sharing(
  p_claude_session_id text,
  p_project text default null,
  p_skills jsonb default null,
  p_host_user uuid default null
)
returns table (session_id uuid, token text, reused boolean)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session public.sessions;
  v_token text;
  v_reused boolean := false;
  v_name text;
  v_new integer;
begin
  if nullif(btrim(p_claude_session_id), '') is null then
    raise exception 'a Claude session id is required' using errcode = '22023';
  end if;
  if p_skills is not null and not public.valid_skills(p_skills) then
    raise exception 'skills must be at most 30 {name, description} objects' using errcode = '22023';
  end if;

  insert into public.sessions (claude_session_id, project)
  values (p_claude_session_id, nullif(btrim(p_project), ''))
  on conflict (claude_session_id) do nothing;
  get diagnostics v_new = row_count;

  select s.* into v_session from public.sessions s
   where s.claude_session_id = p_claude_session_id
     for update;

  if p_skills is not null then
    update public.sessions s set skills = p_skills where s.id = v_session.id;
  end if;

  if v_session.status = 'live' then
    select l.token into v_token from public.links l
     where l.session_id = v_session.id
       and l.decision_id is null
       and l.revoked_at is null
     order by l.created_at desc
     limit 1;
    v_reused := v_token is not null;
  else
    update public.sessions s
       set status = 'live',
           ended_at = null,
           project = coalesce(nullif(btrim(p_project), ''), s.project)
     where s.id = v_session.id;
  end if;

  if v_new = 1 or v_session.status <> 'live' then
    insert into public.steps (session_id, kind, summary)
    values (v_session.id, 'sharing', 'The host started sharing');
  end if;

  if v_token is null then
    insert into public.links (session_id) values (v_session.id)
    returning token into v_token;
  end if;

  if p_host_user is not null then
    select p.display_name into v_name from public.profiles p where p.user_id = p_host_user;
    update public.sessions s
       set host_user = p_host_user,
           host_name = coalesce(v_name, s.host_name)
     where s.id = v_session.id;
    insert into public.viewers (session_id, user_id, link_token, display_name)
    values (v_session.id, p_host_user, v_token, coalesce(v_name, 'Host'))
    on conflict (session_id, user_id, link_token) do nothing;
  end if;

  -- #71: the host's switches, or all on with no host account.
  perform public.sync_viewer_permissions(v_session.id);

  return query select v_session.id, v_token, v_reused;
end;
$$;

-- ---------------------------------------------------------------------------
-- join_session: as in 20261210174907_accounts, plus is_host. Its return type
-- changes, so it's dropped and created again, with its grants.
-- ---------------------------------------------------------------------------

drop function public.join_session(text, text);

create function public.join_session(p_token text, p_display_name text default null)
returns table (session_id uuid, decision_id uuid, is_host boolean)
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
    v_name := public.profile_name();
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

  return query
    select v_link.session_id, v_link.decision_id,
           coalesce((select s.host_user = v_uid from public.sessions s where s.id = v_link.session_id), false);
end;
$$;
revoke execute on function public.join_session(text, text) from public, anon;
grant execute on function public.join_session(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- answer_decision: as in 20261210144616_answer_questions, plus the prompts
-- switch for approvals. Same signature, grants kept.
-- ---------------------------------------------------------------------------

create or replace function public.answer_decision(p_decision_id uuid, p_answer text, p_note text default null)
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

  if v_decision.kind = 'question' then
    raise exception 'answer a question with answer_question' using errcode = '22023';
  end if;

  if v_decision.kind = 'approval' and not public.viewer_may(v_decision.session_id, 'prompts') then
    raise exception 'the host turned off answering permission prompts from the live page' using errcode = 'TI403';
  end if;

  if v_decision.status not in ('open', 'provisional', 'escalated') then
    raise exception 'this decision is already %', v_decision.status using errcode = 'P0001';
  end if;

  if v_decision.kind = 'approval' and v_decision.deadline <= now() then
    raise exception 'this approval has timed out' using errcode = 'P0001';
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
         delivered_at = null,
         claim_id = null,
         claimed_at = null
   where id = p_decision_id
  returning * into v_decision;

  return v_decision;
end;
$$;

-- ---------------------------------------------------------------------------
-- answer_question: as in 20261210144616_answer_questions, plus the questions
-- switch. Same signature, grants kept.
-- ---------------------------------------------------------------------------

create or replace function public.answer_question(p_decision_id uuid, p_picks text[], p_note text default null)
returns public.decisions
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_decision public.decisions;
  v_name text;
  v_picks text[] := array(select btrim(p) from unnest(p_picks) p);
begin
  select d.* into v_decision from public.decisions d where d.id = p_decision_id for update;
  if found then
    v_name := public.viewer_name(v_decision.session_id);
  end if;
  if v_name is null then
    raise exception 'no such question' using errcode = 'P0002';
  end if;

  if v_decision.kind <> 'question' then
    raise exception 'answer a decision brief with answer_decision' using errcode = '22023';
  end if;
  if not public.viewer_may(v_decision.session_id, 'questions') then
    raise exception 'the host turned off answering Claude''s questions from the live page' using errcode = 'TI403';
  end if;
  if v_decision.status <> 'open' then
    raise exception 'this question is already %', v_decision.status using errcode = 'P0001';
  end if;
  if v_decision.deadline <= now() then
    raise exception 'this question has timed out' using errcode = 'P0001';
  end if;

  if coalesce(cardinality(v_picks), 0) = 0
     or (not v_decision.multi_select and cardinality(v_picks) <> 1)
     or (select count(distinct p) from unnest(v_picks) p) <> cardinality(v_picks)
     or not (v_picks <@ array(select o->>'label' from jsonb_array_elements(v_decision.options) o)) then
    raise exception 'answer with one of the options, or for multi-select, some of them' using errcode = '22023';
  end if;

  update public.decisions
     set status = 'answered',
         picks = v_picks,
         answer = array_to_string(v_picks, ', '),
         note = nullif(btrim(p_note), ''),
         answered_by = v_name,
         answered_by_user = v_uid,
         answered_at = now()
   where id = p_decision_id
  returning * into v_decision;

  return v_decision;
end;
$$;

-- ---------------------------------------------------------------------------
-- send_steer: as in 20261210180930_project_skills, plus the notes switch
-- (skill requests too). Same signature, grants kept.
-- ---------------------------------------------------------------------------

create or replace function public.send_steer(p_session_id uuid, p_body text, p_skill text default null)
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
  if not public.viewer_may(p_session_id, 'notes') then
    raise exception 'the host turned off notes to Claude from the live page' using errcode = 'TI403';
  end if;
  if p_skill is not null and not exists (
    select 1 from public.sessions s, jsonb_array_elements(s.skills) e
     where s.id = p_session_id and e ->> 'name' = p_skill
  ) then
    raise exception 'not one of the project''s skills' using errcode = '22023';
  end if;

  insert into public.steers (session_id, body, author_name, author_user, skill)
  values (p_session_id, coalesce(btrim(p_body), ''), v_name, v_uid, p_skill)
  returning * into v_steer;

  return v_steer;
end;
$$;
