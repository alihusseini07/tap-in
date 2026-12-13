-- Sessions only a team can open (#71, Stage 3). Plan: docs/plans/2026-12-13-71-viewer-permissions.md.
--
-- Ali (Dec 13): once a live session is sent to a team or to a person
-- (`/tap-in:collaborate <who>`, #84), only that team's members, that person
-- and the host can open it, and anyone else already watching is cut off. A
-- send adds to who may: sent again to someone else, both may. The host opens
-- it to anyone with `/tap-in:collaborate anyone` (open_link), and it stays
-- open until sharing stops; sharing again makes a new link, open as before.
--
-- The rule is per link, on a session's /s/ link (where #84's collaborate
-- sends go). A brief's /d/ link keeps today's rule, anyone with it (Ali,
-- Dec 13), even though it opens the whole session: it only gets out if the
-- host passes it on.
--
-- Enforced where every read and write already goes through: viewer_name
-- (and so can_view_session: every table's RLS, Realtime's table events, the
-- presence policies, the browser functions), join_session, and the
-- dashboard's my_joined_link. Someone removed from the team loses access at
-- once, since membership is read each time.
--
-- Open pages learn of a send from a hint, `access`, on the session's public
-- `session:<id>` topic (#13's `ended` topic). Like `ended`, it's only a hint:
-- the page calls join_session again, which refuses with TI401 if it may no
-- longer watch.

-- ---------------------------------------------------------------------------
-- The rule
-- ---------------------------------------------------------------------------

-- Set by open_link: anyone with the link may open it, sends or not.
alter table public.links add column open_to_anyone timestamptz;

-- sends and team_sends are already indexed on link_token (#101).

-- May this user use this link? True for a /d/ link, an opened link, and a
-- link never sent to anyone; otherwise only for the session's host, a person
-- it was sent to, or a current member of a team it was sent to.
create function public.link_open_to(p_token text, p_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select l.decision_id is not null
        or l.open_to_anyone is not null
        or (not exists (select 1 from public.sends s where s.link_token = l.token)
            and not exists (select 1 from public.team_sends t where t.link_token = l.token))
        or (p_user is not null and (
              exists (select 1 from public.sessions ss where ss.id = l.session_id and ss.host_user = p_user)
           or exists (select 1 from public.sends s where s.link_token = l.token and s.recipient = p_user)
           or exists (select 1 from public.team_sends t
                        join public.team_members m on m.team_id = t.team_id
                       where t.link_token = l.token and m.user_id = p_user)))
      from public.links l
     where l.token = p_token
  ), false)
$$;
revoke execute on function public.link_open_to(text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- viewer_name: as in 20261208191018_init_schema, through a link this user may
-- still use. Same signature: can_view_session and every policy follow.
-- ---------------------------------------------------------------------------

create or replace function public.viewer_name(p_session_id uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select v.display_name
    from public.viewers v
    join public.links l on l.token = v.link_token
   where v.session_id = p_session_id
     and v.user_id = (select auth.uid())
     and l.revoked_at is null
     and public.link_open_to(l.token, v.user_id)
   limit 1
$$;

-- ---------------------------------------------------------------------------
-- join_session: as in 20261213175449_viewer_permissions, refusing a link the
-- caller may not use (TI401), before any viewers row is written.
-- ---------------------------------------------------------------------------

create or replace function public.join_session(p_token text, p_display_name text default null)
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

  if not public.link_open_to(v_link.token, v_uid) then
    raise exception 'this session is shared with a team' using errcode = 'TI401';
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

-- ---------------------------------------------------------------------------
-- my_joined_link: as in 20261213010445_dashboard, only links this account
-- may still use. Same signature.
-- ---------------------------------------------------------------------------

create or replace function public.my_joined_link(p_session_id uuid, p_decision_id uuid default null)
returns table (token text, decision_id uuid)
language sql stable security definer set search_path = ''
as $$
  select l.token, l.decision_id
    from public.viewers v
    join public.links l on l.token = v.link_token
   where v.session_id = p_session_id and v.user_id = (select auth.uid()) and l.revoked_at is null
     and public.link_open_to(l.token, v.user_id)
   order by coalesce(l.decision_id = p_decision_id, false) desc,
            (l.decision_id is null) desc, l.created_at
   limit 1
$$;

-- ---------------------------------------------------------------------------
-- For the Edge Function's `start`: open a link to anyone, and say who it's
-- limited to.
-- ---------------------------------------------------------------------------

-- `/tap-in:collaborate anyone`: the session's live /s/ link opens to anyone
-- with it, until sharing stops. Returns whether it's open.
create function public.open_link(p_token text) returns boolean
language sql volatile security definer set search_path = ''
as $$
  update public.links l
     set open_to_anyone = coalesce(l.open_to_anyone, now())
   where l.token = p_token and l.decision_id is null and l.revoked_at is null
  returning true
$$;
revoke execute on function public.open_link(text) from public, anon, authenticated;
grant execute on function public.open_link(text) to service_role;

-- Who a link is limited to, for the host's line (#71: "Only Design can open
-- this link"): the teams' names and the people's names, oldest send first;
-- none when it's open to anyone or was never sent. The names go only to the
-- host's terminal, cleaned there as #84's are.
create function public.link_audience(p_token text)
returns table (kind text, name text)
language sql stable security definer set search_path = ''
as $$
  select a.kind, a.name
    from public.links l
    cross join lateral (
      select 'team' as kind, t.name, ts.created_at
        from public.team_sends ts join public.teams t on t.id = ts.team_id
       where ts.link_token = l.token
      union all
      select 'person', coalesce(p.display_name, 'a teammate'), s.created_at
        from public.sends s left join public.profiles p on p.user_id = s.recipient
       where s.link_token = l.token
    ) a
   where l.token = p_token and l.decision_id is null and l.open_to_anyone is null
   order by a.created_at, a.name
$$;
revoke execute on function public.link_audience(text) from public, anon, authenticated;
grant execute on function public.link_audience(text) to service_role;

-- ---------------------------------------------------------------------------
-- link_status: may the caller use this link, before the page asks for a name
-- ---------------------------------------------------------------------------

-- 'ok', 'team-only' (sent to a team or people the caller isn't), or
-- 'invalid' (unknown or revoked). Writes nothing, unlike join_session, so the
-- live page can refuse a visitor before asking their name (clean-ui review,
-- Stage 4). It says no more than join_session would.
create function public.link_status(p_token text) returns text
language sql stable security definer set search_path = ''
as $$
  select case
           when l.token is null then 'invalid'
           when not public.link_open_to(l.token, (select auth.uid())) then 'team-only'
           else 'ok'
         end
    from (select 1) one
    left join public.links l on l.token = p_token and l.revoked_at is null
$$;
revoke execute on function public.link_status(text) from public, anon;
grant execute on function public.link_status(text) to authenticated;

-- ---------------------------------------------------------------------------
-- The hint to open pages
-- ---------------------------------------------------------------------------

-- A send to a session's /s/ link may cut viewers off: tell its open pages to
-- check (join_session again). Public topic, empty payload, as `ended`.
create function public.broadcast_link_access() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_session uuid;
begin
  select l.session_id into v_session from public.links l
   where l.token = new.link_token and l.decision_id is null;
  if v_session is null then
    return null;
  end if;
  begin
    perform realtime.send('{}'::jsonb, 'access', 'session:' || v_session, false);
  exception
    -- realtime.send() is created by the Realtime service. Without it (CI's
    -- database-only stack) a send must still work.
    when undefined_function then null;
  end;
  return null;
end;
$$;
revoke execute on function public.broadcast_link_access() from public, anon, authenticated;

create trigger broadcast_send_access after insert on public.sends
for each row execute function public.broadcast_link_access();
create trigger broadcast_team_send_access after insert on public.team_sends
for each row execute function public.broadcast_link_access();
