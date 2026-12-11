-- Teams, and sending a session or decision to a teammate by name (#84,
-- Stage 1). Plan: docs/plans/2026-12-11-84-teams.md.
--
-- Accounts (#59) make teams and invite each other by link only (Ali, Dec 10:
-- no invite emails). A host whose Claude Code is linked can then send their
-- session's /s/ link, or a decision's /d/ link, to a teammate by name: a
-- `sends` row the recipient reads through sent_to_me(). What's sent is the
-- link itself, so access is still the link's: can_view_session doesn't
-- change, and a stop (or the idle end, #43) revokes the link, which takes the
-- item out of the recipient's list.
--
-- Browsers read and write all of it only through functions: the tables are
-- server-only. Member names come from profiles (an account's own name);
-- emails are never returned.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  -- Can remove members (Ali, Dec 11): the creator, then, if they leave, the
  -- longest-standing member. Deleting an owner's auth user is refused while
  -- they own a team (accounts can't be deleted yet, #59).
  owner_id uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.team_members (
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create index team_members_user on public.team_members (user_id);

-- One live invite link per team, readable by any member; a reset revokes it
-- and makes another (Ali, Dec 11). Stored plain, like links.token, so a
-- member can copy it again.
create table public.team_invites (
  token text primary key
    default translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'),
  team_id uuid not null references public.teams (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index team_invites_one_live on public.team_invites (team_id) where revoked_at is null;

-- A session's /s/ link or a decision's /d/ link, sent to a teammate. Sending
-- the same link again moves it to the top of their list.
create table public.sends (
  id uuid primary key default gen_random_uuid(),
  recipient uuid not null references auth.users (id) on delete cascade,
  sender uuid not null references auth.users (id) on delete cascade,
  team_id uuid references public.teams (id) on delete set null,
  link_token text not null references public.links (token) on delete cascade,
  created_at timestamptz not null default now(),
  unique (recipient, link_token),
  check (recipient <> sender)
);

revoke all on public.teams, public.team_members, public.team_invites, public.sends from anon, authenticated;

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.team_invites enable row level security;
alter table public.sends enable row level security;

-- ---------------------------------------------------------------------------
-- Helpers (not callable by browsers)
-- ---------------------------------------------------------------------------

create function public.is_team_member(p_team_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.team_members m where m.team_id = p_team_id and m.user_id = p_user_id)
$$;

revoke execute on function public.is_team_member(uuid, uuid) from public, anon, authenticated;

-- The team's live invite token, made if it has none.
create function public.live_team_invite(p_team_id uuid, p_by uuid) returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_token text;
begin
  select i.token into v_token from public.team_invites i where i.team_id = p_team_id and i.revoked_at is null;
  if v_token is null then
    insert into public.team_invites (team_id, created_by) values (p_team_id, p_by) returning token into v_token;
  end if;
  return v_token;
end;
$$;

revoke execute on function public.live_team_invite(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Browser functions (accounts only)
-- Errors: 28000 = not an account (anyone with a link is `authenticated`, so
-- is_account() is the check); P0002 = no such team, or not a member (the
-- same error either way), or an unknown or reset invite; 42501 = only the
-- team's owner can do that; 22023 = a bad argument; 23514 = a bad name.
-- ---------------------------------------------------------------------------

-- Make a team: the caller is its owner and first member, and it gets an
-- invite link.
create function public.create_team(p_name text)
returns table (team_id uuid, token text)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_team uuid;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  insert into public.teams (name, owner_id) values (btrim(coalesce(p_name, '')), v_uid) returning id into v_team;
  insert into public.team_members (team_id, user_id) values (v_team, v_uid);
  return query select v_team, public.live_team_invite(v_team, v_uid);
end;
$$;

-- The team's invite link token, for any member to copy.
create function public.team_invite(p_team_id uuid) returns text
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if not public.is_team_member(p_team_id, auth.uid()) then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  return public.live_team_invite(p_team_id, auth.uid());
end;
$$;

-- Any member: the old invite link stops working, and a new one replaces it.
create function public.reset_team_invite(p_team_id uuid) returns text
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if not public.is_team_member(p_team_id, auth.uid()) then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  update public.team_invites i set revoked_at = now() where i.team_id = p_team_id and i.revoked_at is null;
  return public.live_team_invite(p_team_id, auth.uid());
end;
$$;

-- For the join page: what the invite is for. Never the members' names until
-- the caller joins.
create function public.team_invite_info(p_token text)
returns table (team_id uuid, team_name text, owner_name text, member_count integer, already_member boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_team uuid;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  select i.team_id into v_team from public.team_invites i where i.token = p_token and i.revoked_at is null;
  if v_team is null then
    raise exception 'no such invite' using errcode = 'P0002';
  end if;
  return query
    select t.id, t.name,
           (select p.display_name from public.profiles p where p.user_id = t.owner_id),
           (select count(*)::int from public.team_members m where m.team_id = t.id),
           public.is_team_member(t.id, auth.uid())
      from public.teams t where t.id = v_team;
end;
$$;

-- Join a team with its live invite link. Joining again changes nothing.
create function public.join_team(p_token text) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_team uuid;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  select i.team_id into v_team from public.team_invites i where i.token = p_token and i.revoked_at is null;
  if v_team is null then
    raise exception 'no such invite' using errcode = 'P0002';
  end if;
  insert into public.team_members (team_id, user_id) values (v_team, auth.uid()) on conflict do nothing;
  return v_team;
end;
$$;

-- Leave a team. The last member leaving deletes it; the owner leaving passes
-- ownership to the longest-standing member.
create function public.leave_team(p_team_id uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_next uuid;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  -- Lock the team, so two members leaving at once can't both leave an
  -- ownerless team behind.
  perform 1 from public.teams t where t.id = p_team_id for update;
  delete from public.team_members m where m.team_id = p_team_id and m.user_id = v_uid;
  if not found then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  select m.user_id into v_next from public.team_members m
   where m.team_id = p_team_id order by m.joined_at, m.user_id limit 1;
  if v_next is null then
    delete from public.teams t where t.id = p_team_id;
  else
    update public.teams t set owner_id = v_next where t.id = p_team_id and t.owner_id = v_uid;
  end if;
end;
$$;

-- The owner removes a member (Ali, Dec 11): e.g. someone who joined through
-- a leaked link. Members leave with leave_team, not this.
create function public.remove_member(p_team_id uuid, p_user_id uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if not public.is_team_member(p_team_id, auth.uid()) then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  select t.owner_id into v_owner from public.teams t where t.id = p_team_id for update;
  if v_owner <> auth.uid() then
    raise exception 'only the team''s owner can remove members' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'leave the team instead' using errcode = '22023';
  end if;
  delete from public.team_members m where m.team_id = p_team_id and m.user_id = p_user_id;
  if not found then
    raise exception 'not a member' using errcode = 'P0002';
  end if;
end;
$$;

-- The caller's teams, one row per member: names only (from profiles; null
-- for an account that never named itself), never emails.
create function public.my_teams()
returns table (
  team_id uuid, team_name text, team_created_at timestamptz,
  user_id uuid, display_name text, joined_at timestamptz, is_owner boolean, is_me boolean
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    select t.id, t.name, t.created_at, m.user_id, p.display_name, m.joined_at,
           m.user_id = t.owner_id, m.user_id = auth.uid()
      from public.team_members mine
      join public.teams t on t.id = mine.team_id
      join public.team_members m on m.team_id = t.id
      left join public.profiles p on p.user_id = m.user_id
     where mine.user_id = auth.uid()
     order by t.created_at, t.id, m.joined_at, m.user_id;
end;
$$;

-- What teammates sent the caller, newest first: only items whose link still
-- opens (a stop or the idle end revokes it, and the item goes).
create function public.sent_to_me()
returns table (
  send_id uuid, kind text, token text, session_id uuid, decision_id uuid,
  sender_name text, project text, question text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    select s.id,
           case when l.decision_id is null then 'session' else 'decision' end,
           l.token, l.session_id, l.decision_id,
           coalesce((select p.display_name from public.profiles p where p.user_id = s.sender), ss.host_name),
           ss.project, d.question, s.created_at
      from public.sends s
      join public.links l on l.token = s.link_token
      join public.sessions ss on ss.id = l.session_id
      left join public.decisions d on d.id = l.decision_id
     where s.recipient = auth.uid()
       and l.revoked_at is null
       and ss.status = 'live'
     order by s.created_at desc, s.id;
end;
$$;

revoke execute on function public.create_team(text) from public, anon;
revoke execute on function public.team_invite(uuid) from public, anon;
revoke execute on function public.reset_team_invite(uuid) from public, anon;
revoke execute on function public.team_invite_info(text) from public, anon;
revoke execute on function public.join_team(text) from public, anon;
revoke execute on function public.leave_team(uuid) from public, anon;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
revoke execute on function public.my_teams() from public, anon;
revoke execute on function public.sent_to_me() from public, anon;
grant execute on function public.create_team(text) to authenticated;
grant execute on function public.team_invite(uuid) to authenticated;
grant execute on function public.reset_team_invite(uuid) to authenticated;
grant execute on function public.team_invite_info(text) to authenticated;
grant execute on function public.join_team(text) to authenticated;
grant execute on function public.leave_team(uuid) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.my_teams() to authenticated;
grant execute on function public.sent_to_me() to authenticated;

-- ---------------------------------------------------------------------------
-- Server functions (the Edge Function, with the secret key)
-- ---------------------------------------------------------------------------

-- The host's teammates, for the plugin to match a typed name on the laptop:
-- one row per teammate per shared team, never the host, never an email.
-- Teammates with no name can't be matched, so they're left out.
create function public.account_teammates(p_user uuid)
returns table (user_id uuid, display_name text, team_id uuid, team_name text)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, p.display_name, t.id, t.name
    from public.team_members mine
    join public.teams t on t.id = mine.team_id
    join public.team_members m on m.team_id = t.id and m.user_id <> p_user
    join public.profiles p on p.user_id = m.user_id
   where mine.user_id = p_user
   order by t.name, t.id, p.display_name, m.user_id
$$;

-- Send a live link to a teammate: both must be on p_team_id now. Returns the
-- send's id, or nothing when they don't share that team, the link isn't
-- live, or it's the sender themselves. Sending the same link again moves it
-- to the top of their list.
create function public.send_to_teammate(p_sender uuid, p_recipient uuid, p_team_id uuid, p_link_token text)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_sender is null or p_recipient is null or p_sender = p_recipient then
    return null;
  end if;
  if not (public.is_team_member(p_team_id, p_sender) and public.is_team_member(p_team_id, p_recipient)) then
    return null;
  end if;
  if not exists (select 1 from public.links l where l.token = p_link_token and l.revoked_at is null) then
    return null;
  end if;
  insert into public.sends (recipient, sender, team_id, link_token)
  values (p_recipient, p_sender, p_team_id, p_link_token)
  on conflict (recipient, link_token)
    do update set created_at = now(), sender = excluded.sender, team_id = excluded.team_id
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.account_teammates(uuid) from public, anon, authenticated;
revoke execute on function public.send_to_teammate(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.account_teammates(uuid) to service_role;
grant execute on function public.send_to_teammate(uuid, uuid, uuid, text) to service_role;
