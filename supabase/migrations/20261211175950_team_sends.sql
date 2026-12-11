-- Sending a live session or a decision to a whole team (#84, Stage 9b,
-- Ali, Dec 11). Plan: docs/plans/2026-12-11-84-teams.md.
--
-- `/tap-in:collaborate design` sends the session's /s/ link to the team
-- "Design", not to one person. One row per team and link, never copied per
-- member, so it goes with the team (and with the link). Members see it on
-- the team's page (team_sends_for) and on their home page (sent_to_me),
-- while the link is live, as for a send to one person.

create table public.team_sends (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  sender uuid not null references auth.users (id) on delete cascade,
  link_token text not null references public.links (token) on delete cascade,
  created_at timestamptz not null default now(),
  unique (team_id, link_token)
);

revoke all on public.team_sends from anon, authenticated;
alter table public.team_sends enable row level security;

-- The account's teams, for the plugin to match a typed team name (server only).
create function public.account_teams(p_user uuid)
returns table (team_id uuid, team_name text, member_count integer)
language sql stable security definer set search_path = ''
as $$
  select t.id, t.name, (select count(*)::int from public.team_members m where m.team_id = t.id)
    from public.team_members mine
    join public.teams t on t.id = mine.team_id
   where mine.user_id = p_user
   order by t.name, t.id
$$;
revoke execute on function public.account_teams(uuid) from public, anon, authenticated;
grant execute on function public.account_teams(uuid) to service_role;

-- Send a live link to a whole team: the sender must be on it now. Returns
-- the send's id, or nothing when they aren't or the link isn't live.
-- Sending the same link again moves it up.
create function public.send_to_team(p_sender uuid, p_team_id uuid, p_link_token text) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_sender is null or not public.is_team_member(p_team_id, p_sender) then
    return null;
  end if;
  if not exists (select 1 from public.links l where l.token = p_link_token and l.revoked_at is null) then
    return null;
  end if;
  insert into public.team_sends (team_id, sender, link_token) values (p_team_id, p_sender, p_link_token)
  on conflict (team_id, link_token) do update set created_at = now(), sender = excluded.sender
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.send_to_team(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.send_to_team(uuid, uuid, text) to service_role;

-- sent_to_me gains the teams' sends (not the caller's own), with the team's
-- name; one row per link, a send to you by name first.
drop function public.sent_to_me();
create function public.sent_to_me()
returns table (
  send_id uuid, kind text, token text, session_id uuid, decision_id uuid,
  sender_name text, project text, question text, team_name text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    select x.send_id, x.kind, x.token, x.session_id, x.decision_id, x.sender_name, x.project, x.question, x.team_name, x.created_at
      from (
        select distinct on (l.token)
               s.id as send_id,
               case when l.decision_id is null then 'session' else 'decision' end as kind,
               l.token, l.session_id, l.decision_id,
               coalesce((select p.display_name from public.profiles p where p.user_id = s.sender), ss.host_name) as sender_name,
               ss.project, d.question, s.team_name, s.created_at
          from (
            select ps.id, ps.sender, ps.link_token, null::text as team_name, ps.created_at, 0 as rank
              from public.sends ps
             where ps.recipient = auth.uid()
            union all
            select ts.id, ts.sender, ts.link_token, t.name, ts.created_at, 1
              from public.team_sends ts
              join public.teams t on t.id = ts.team_id
             where ts.sender <> auth.uid() and public.is_team_member(ts.team_id, auth.uid())
          ) s
          join public.links l on l.token = s.link_token
          join public.sessions ss on ss.id = l.session_id
          left join public.decisions d on d.id = l.decision_id
         where l.revoked_at is null and ss.status = 'live'
         order by l.token, s.rank, s.created_at desc
      ) x
     order by x.created_at desc, x.send_id;
end;
$$;
revoke execute on function public.sent_to_me() from public, anon;
grant execute on function public.sent_to_me() to authenticated;

-- What was sent to the whole team, live only, newest first, for its members.
create function public.team_sends_for(p_team_id uuid)
returns table (
  send_id uuid, kind text, token text, sender_name text, project text, question text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if not public.is_team_member(p_team_id, auth.uid()) then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  return query
    select ts.id,
           case when l.decision_id is null then 'session' else 'decision' end,
           l.token,
           coalesce((select p.display_name from public.profiles p where p.user_id = ts.sender), ss.host_name),
           ss.project, d.question, ts.created_at
      from public.team_sends ts
      join public.links l on l.token = ts.link_token
      join public.sessions ss on ss.id = l.session_id
      left join public.decisions d on d.id = l.decision_id
     where ts.team_id = p_team_id and l.revoked_at is null and ss.status = 'live'
     order by ts.created_at desc, ts.id;
end;
$$;
revoke execute on function public.team_sends_for(uuid) from public, anon;
grant execute on function public.team_sends_for(uuid) to authenticated;
