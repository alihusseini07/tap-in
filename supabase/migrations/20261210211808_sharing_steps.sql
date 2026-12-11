-- Every start and stop of sharing is a step (#79; plan:
-- docs/plans/2026-12-10-79-show-start-stop-sharing.md).
--
-- The live page showed neither: the host's /tap-in:collaborate prompt is
-- never sent (#5), and a stop showed only above the chat. A start time from
-- sessions.created_at isn't enough either: start_sharing keeps one row per
-- Claude session id and stop_sharing keeps its steps, so a share started
-- again opens with the first start's time and every step since, with
-- nothing marking the stop and the restart (Ali, Dec 10).
--
-- So start_sharing and stop_sharing each add a `sharing` step, with the
-- server's own text, never the laptop's. Steps are already readable by
-- viewers with a live link and pushed by Realtime, so nothing else changes.
-- A page open when sharing stops never receives the stop step: its access
-- goes in the same transaction (see 20261209143829_session_ended_broadcast),
-- so it draws its own stop line. Status is null, as for prompts and notices:
-- nothing runs, and the plugin's closing of running steps (#5) skips it.

alter table public.steps drop constraint steps_kind_check;
alter table public.steps
  add constraint steps_kind_check check (kind in ('prompt', 'tool', 'reply', 'notice', 'sharing'));

-- ---------------------------------------------------------------------------
-- start_sharing: as in 20261210205810_start_sharing_host (#59's host, on top
-- of #78's skills), plus the start step when the session is new or was
-- ended (not when a live link is reused). Same signature, so replaced in
-- place and its grants kept.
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

  return query select v_session.id, v_token, v_reused;
end;
$$;

-- ---------------------------------------------------------------------------
-- stop_sharing: as in 20261208222756_collaborate, plus the stop step when a
-- live session ends. `p_idle` is set only by end_idle_sessions, so its step
-- says why (Ali, Dec 10). Replaced, not overloaded, so the Edge Function's
-- one-argument call stays unambiguous.
-- ---------------------------------------------------------------------------

drop function public.stop_sharing(text);

create function public.stop_sharing(p_claude_session_id text, p_idle boolean default false)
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

  return v_revoked;
end;
$$;

revoke execute on function public.stop_sharing(text, boolean) from public, anon, authenticated;
grant execute on function public.stop_sharing(text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- end_idle_sessions: as in 20261209221804_end_idle_sessions, stopping as an
-- idle end
-- ---------------------------------------------------------------------------

create or replace function public.end_idle_sessions(p_idle interval)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_session record;
  v_ended integer := 0;
begin
  if p_idle is null or p_idle < interval '1 minute' then
    raise exception 'an idle time of at least a minute is required' using errcode = '22023';
  end if;

  for v_session in
    select s.id, s.claude_session_id from public.sessions s
     where s.status = 'live'
       and public.session_last_seen(s.id) < now() - p_idle
  loop
    perform 1 from public.sessions s
     where s.id = v_session.id and s.status = 'live'
       for update skip locked;
    if found and public.session_last_seen(v_session.id) < now() - p_idle then
      perform public.stop_sharing(v_session.claude_session_id, true);
      v_ended := v_ended + 1;
    end if;
  end loop;

  return v_ended;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sessions shared before this migration open with a start step too, at
-- their first start (earlier stops and restarts weren't recorded).
-- ---------------------------------------------------------------------------

insert into public.steps (session_id, kind, summary, started_at)
select s.id, 'sharing', 'The host started sharing', s.created_at
  from public.sessions s
 where not exists (select 1 from public.steps st where st.session_id = s.id and st.kind = 'sharing');
