-- Roles, and invitations by email (#84, Stage 6, Ali, Dec 11). Plan:
-- docs/plans/2026-12-11-84-teams.md, "After Ali tried it".
--
-- A team is a group of people, like a project team, and each member has a
-- role on it ("Designer", "Lead dev"): free text, up to 40 characters, set
-- by the member or the team's owner. Hosts can send to a teammate by role
-- from Claude Code, as by name.
--
-- A member invites someone by email. The invite reaches only the account
-- whose confirmed email matches (my_invitations), which joins or declines
-- it; Stage 7's Edge Function also emails an address with no account.
-- Invites last 7 days. The invite link (team_invites) still works too.

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------

alter table public.team_members add column role text
  check (role is null or (role = btrim(role) and char_length(role) between 1 and 40));

-- The member themselves, or the team's owner. A blank role clears it.
-- Errors: 28000 = not an account; P0002 = no such team or member; 42501 =
-- someone else's role, and not the owner; 23514 = over 40 characters.
create function public.set_member_role(p_team_id uuid, p_user_id uuid, p_role text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_role text := nullif(btrim(coalesce(p_role, '')), '');
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if not public.is_team_member(p_team_id, auth.uid()) or not public.is_team_member(p_team_id, p_user_id) then
    raise exception 'no such member' using errcode = 'P0002';
  end if;
  if p_user_id <> auth.uid()
     and not exists (select 1 from public.teams t where t.id = p_team_id and t.owner_id = auth.uid()) then
    raise exception 'only the owner can set someone else''s role' using errcode = '42501';
  end if;
  update public.team_members m set role = v_role where m.team_id = p_team_id and m.user_id = p_user_id;
end;
$$;

revoke execute on function public.set_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.set_member_role(uuid, uuid, text) to authenticated;

-- my_teams and account_teammates gain the role (their result types change).
drop function public.my_teams();
create function public.my_teams()
returns table (
  team_id uuid, team_name text, team_created_at timestamptz,
  user_id uuid, display_name text, role text, joined_at timestamptz, is_owner boolean, is_me boolean
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    select t.id, t.name, t.created_at, m.user_id, p.display_name, m.role, m.joined_at,
           m.user_id = t.owner_id, m.user_id = auth.uid()
      from public.team_members mine
      join public.teams t on t.id = mine.team_id
      join public.team_members m on m.team_id = t.id
      left join public.profiles p on p.user_id = m.user_id
     where mine.user_id = auth.uid()
     order by t.created_at, t.id, m.joined_at, m.user_id;
end;
$$;
revoke execute on function public.my_teams() from public, anon;
grant execute on function public.my_teams() to authenticated;

drop function public.account_teammates(uuid);
create function public.account_teammates(p_user uuid)
returns table (user_id uuid, display_name text, role text, team_id uuid, team_name text)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, p.display_name, m.role, t.id, t.name
    from public.team_members mine
    join public.teams t on t.id = mine.team_id
    join public.team_members m on m.team_id = t.id and m.user_id <> p_user
    join public.profiles p on p.user_id = m.user_id
   where mine.user_id = p_user
   order by t.name, t.id, p.display_name, m.user_id
$$;
revoke execute on function public.account_teammates(uuid) from public, anon, authenticated;
grant execute on function public.account_teammates(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Invitations by email
-- ---------------------------------------------------------------------------

create table public.team_invitations (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  -- Lowercased and trimmed.
  email text not null check (email = lower(btrim(email)) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and char_length(email) <= 320),
  role text check (role is null or (role = btrim(role) and char_length(role) between 1 and 40)),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  declined_at timestamptz,
  revoked_at timestamptz
);

-- One pending invite per address per team.
create unique index team_invitations_one_pending on public.team_invitations (team_id, email)
  where accepted_at is null and declined_at is null and revoked_at is null;

revoke all on public.team_invitations from anon, authenticated;
alter table public.team_invitations enable row level security;

/** The caller's confirmed email, lowercased; null for anyone else. */
create function public.account_email() returns text
language sql stable security definer set search_path = ''
as $$
  select lower(u.email) from auth.users u
   where u.id = (select auth.uid()) and not u.is_anonymous and u.email_confirmed_at is not null
$$;
revoke execute on function public.account_email() from public, anon, authenticated;

-- Invite an address to the team, as any member. Inviting it again while
-- it's pending renews it (7 more days, the new role). Returns the invite's
-- id. Never says whether the address has an account.
-- Errors: 28000; P0002 = no such team; 22023 = not an email address, or
-- the caller's own; 23505 = already on the team; 23514 = a role over 40.
create function public.invite_to_team(p_team_id uuid, p_email text, p_role text default null) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_role text := nullif(btrim(coalesce(p_role, '')), '');
  v_id uuid;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if not public.is_team_member(p_team_id, auth.uid()) then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 320 then
    raise exception 'not an email address' using errcode = '22023';
  end if;
  if v_email = public.account_email() then
    raise exception 'that''s your own address' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.team_members m join auth.users u on u.id = m.user_id
     where m.team_id = p_team_id and lower(u.email) = v_email
  ) then
    raise exception 'already on the team' using errcode = '23505';
  end if;
  update public.team_invitations i
     set role = v_role, invited_by = auth.uid(), created_at = now(), expires_at = now() + interval '7 days'
   where i.team_id = p_team_id and i.email = v_email
     and i.accepted_at is null and i.declined_at is null and i.revoked_at is null
  returning i.id into v_id;
  if v_id is null then
    insert into public.team_invitations (team_id, email, role, invited_by)
    values (p_team_id, v_email, v_role, auth.uid())
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- The team's pending invites, for its members (the address the inviter
-- typed, the role, who invited, when it runs out).
create function public.team_invitations_for(p_team_id uuid)
returns table (invitation_id uuid, email text, role text, invited_by_name text, created_at timestamptz, expires_at timestamptz)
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
    select i.id, i.email, i.role, (select p.display_name from public.profiles p where p.user_id = i.invited_by),
           i.created_at, i.expires_at
      from public.team_invitations i
     where i.team_id = p_team_id and i.accepted_at is null and i.declined_at is null
       and i.revoked_at is null and i.expires_at > now()
     order by i.created_at desc, i.id;
end;
$$;

-- Any member cancels a pending invite.
create function public.cancel_invitation(p_invitation_id uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  update public.team_invitations i set revoked_at = now()
   where i.id = p_invitation_id and i.accepted_at is null and i.declined_at is null and i.revoked_at is null
     and public.is_team_member(i.team_id, auth.uid());
  if not found then
    raise exception 'no such invite' using errcode = 'P0002';
  end if;
end;
$$;

-- The caller's pending invites: those to its confirmed email, not expired,
-- for teams it isn't on yet.
create function public.my_invitations()
returns table (invitation_id uuid, team_id uuid, team_name text, role text, invited_by_name text, member_count integer,
               created_at timestamptz, expires_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_email text := public.account_email();
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    select i.id, t.id, t.name, i.role, (select p.display_name from public.profiles p where p.user_id = i.invited_by),
           (select count(*)::int from public.team_members m where m.team_id = t.id), i.created_at, i.expires_at
      from public.team_invitations i
      join public.teams t on t.id = i.team_id
     where i.email = v_email and i.accepted_at is null and i.declined_at is null
       and i.revoked_at is null and i.expires_at > now()
       and not public.is_team_member(t.id, auth.uid())
     order by i.created_at desc, i.id;
end;
$$;

-- Join with an invite to the caller's email, taking its role. Returns the
-- team's id. Errors: 28000; P0002 = no such pending invite for this account.
create function public.accept_invitation(p_invitation_id uuid) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_team uuid;
  v_role text;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  update public.team_invitations i set accepted_at = now()
   where i.id = p_invitation_id and i.email = public.account_email()
     and i.accepted_at is null and i.declined_at is null and i.revoked_at is null and i.expires_at > now()
  returning i.team_id, i.role into v_team, v_role;
  if v_team is null then
    raise exception 'no such invite' using errcode = 'P0002';
  end if;
  insert into public.team_members (team_id, user_id, role) values (v_team, auth.uid(), v_role)
  on conflict (team_id, user_id) do nothing;
  return v_team;
end;
$$;

create function public.decline_invitation(p_invitation_id uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  update public.team_invitations i set declined_at = now()
   where i.id = p_invitation_id and i.email = public.account_email()
     and i.accepted_at is null and i.declined_at is null and i.revoked_at is null;
  if not found then
    raise exception 'no such invite' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.invite_to_team(uuid, text, text) from public, anon;
revoke execute on function public.team_invitations_for(uuid) from public, anon;
revoke execute on function public.cancel_invitation(uuid) from public, anon;
revoke execute on function public.my_invitations() from public, anon;
revoke execute on function public.accept_invitation(uuid) from public, anon;
revoke execute on function public.decline_invitation(uuid) from public, anon;
grant execute on function public.invite_to_team(uuid, text, text) to authenticated;
grant execute on function public.team_invitations_for(uuid) to authenticated;
grant execute on function public.cancel_invitation(uuid) to authenticated;
grant execute on function public.my_invitations() to authenticated;
grant execute on function public.accept_invitation(uuid) to authenticated;
grant execute on function public.decline_invitation(uuid) to authenticated;
