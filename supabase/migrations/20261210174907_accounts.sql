-- Accounts (#59, Stage 1): optional email sign-in for viewers and hosts.
-- Plan: docs/plans/2026-12-10-59-accounts.md.
--
-- Links still work with no account: a browser signs in anonymously and
-- joins with a link's token, as before (#3). An account is optional. The
-- page signs in with an email code (signInWithOtp, then verifyOtp), which
-- makes a new user, or signs in the email's existing one. So the anonymous
-- browser's joins are moved over to the account:
--
--   1. while still anonymous, the page calls begin_account_move() and keeps
--      the one-time ticket it returns (10 minutes);
--   2. once signed in, it calls finish_account_move(ticket), which moves the
--      anonymous user's viewers rows (and who answered or steered) to the
--      account.
--
-- The ticket proves the anonymous identity, the session proves the account.
-- Stage 1 found that turning the anonymous user into the account in place
-- (updateUser({ email })) attaches the email with no proof on the local
-- stack, and fails for an email that already has an account; this one path
-- works for both.
--
-- Every account function refuses anonymous users: anyone with a link holds
-- the `authenticated` role, so a grant alone isn't enough.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- An account's name, used as its name in every session it joins. The email
-- stays in auth.users: nobody else can read it.
create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null
    check (display_name = btrim(display_name) and char_length(display_name) between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One-time tickets for moving an anonymous browser's joins to an account.
-- Server only: no browser can read it.
create table public.account_moves (
  ticket text primary key
    default translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'),
  anon_user uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '10 minutes'
);

create index account_moves_anon_user_idx on public.account_moves (anon_user);

revoke all on public.profiles, public.account_moves from anon, authenticated;
grant select on public.profiles to authenticated;

alter table public.profiles enable row level security;
alter table public.account_moves enable row level security;  -- no policies: server only

create policy "accounts read their own profile" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Is the caller signed in with an account (not an anonymous browser)?
create function public.is_account() returns boolean
language sql stable set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

-- The caller's account name, or null.
create function public.profile_name() returns text
language sql stable security definer set search_path = ''
as $$
  select p.display_name from public.profiles p where p.user_id = (select auth.uid())
$$;

revoke execute on function public.is_account() from public, anon, authenticated;
revoke execute on function public.profile_name() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Browser functions
-- Errors: 28000 = not signed in, or not with the right kind of user;
-- P0002 = no such ticket (unknown, used or expired); 23514 = a bad name.
-- ---------------------------------------------------------------------------

-- Step 1, as the anonymous browser: a ticket for moving its joins. A new
-- ticket replaces the browser's earlier ones.
create function public.begin_account_move() returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ticket text;
begin
  if v_uid is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false then
    raise exception 'only a browser that is not signed in has joins to move' using errcode = '28000';
  end if;

  delete from public.account_moves m where m.anon_user = v_uid or m.expires_at < now();
  insert into public.account_moves (anon_user) values (v_uid) returning ticket into v_ticket;
  return v_ticket;
end;
$$;

-- Step 2, as the account: move the ticket's anonymous user's joins here.
-- Returns how many joins it moved and the account's name (null when it has
-- none yet: the page asks for one).
--
-- - A session the account already joined keeps its rows; the browser's
--   other rows for it are added, so access lasts while any link is live.
-- - The account gets a name from the browser's latest join, if it had none
--   (and the browser's wasn't the default "Guest").
-- - The account's name then becomes its name in every session it joined.
-- - Answers and steers the browser sent are marked as the account's.
-- - The ticket is spent first, so it works once.
create function public.finish_account_move(p_ticket text)
returns table (moved integer, display_name text)
language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_anon uuid;
  v_moved integer := 0;
  v_name text;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;

  delete from public.account_moves m
   where m.ticket = p_ticket and m.expires_at > now()
  returning m.anon_user into v_anon;
  if v_anon is null then
    raise exception 'this sign-in has expired; sign in again' using errcode = 'P0002';
  end if;

  if v_anon <> v_uid and exists (select 1 from auth.users u where u.id = v_anon and u.is_anonymous) then
    -- A name for a new account: the browser's latest one, trimmed again (a
    -- name join_session cut at 60 characters can end in a space).
    insert into public.profiles (user_id, display_name)
    select v_uid, btrim(v.display_name)
      from public.viewers v
     where v.user_id = v_anon and v.display_name <> 'Guest'
     order by v.joined_at desc
     limit 1
    on conflict (user_id) do nothing;

    insert into public.viewers (session_id, user_id, link_token, display_name, joined_at)
    select v.session_id, v_uid, v.link_token, v.display_name, v.joined_at
      from public.viewers v
     where v.user_id = v_anon
    on conflict (session_id, user_id, link_token) do nothing;
    get diagnostics v_moved = row_count;

    delete from public.viewers v where v.user_id = v_anon;
    update public.decisions d set answered_by_user = v_uid where d.answered_by_user = v_anon;
    update public.steers s set author_user = v_uid where s.author_user = v_anon;
  end if;

  v_name := public.profile_name();
  if v_name is not null then
    update public.viewers v set display_name = v_name where v.user_id = v_uid;
  end if;

  return query select v_moved, v_name;
end;
$$;

-- Set the account's name, and use it in every session it joined.
create function public.set_profile_name(p_name text) returns public.profiles
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_profile public.profiles;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;

  insert into public.profiles (user_id, display_name) values (v_uid, v_name)
  on conflict (user_id) do update set display_name = excluded.display_name, updated_at = now()
  returning * into v_profile;

  update public.viewers v set display_name = v_name where v.user_id = v_uid;
  return v_profile;
end;
$$;

revoke execute on function public.begin_account_move() from public, anon;
revoke execute on function public.finish_account_move(text) from public, anon;
revoke execute on function public.set_profile_name(text) from public, anon;
grant execute on function public.begin_account_move() to authenticated;
grant execute on function public.finish_account_move(text) to authenticated;
grant execute on function public.set_profile_name(text) to authenticated;

-- ---------------------------------------------------------------------------
-- join_session: a signed-in account joins under its name.
-- Same as #3's, except a blank name now falls back to the account's name,
-- then the browser's earlier name in this session, then "Guest".
-- ---------------------------------------------------------------------------

create or replace function public.join_session(p_token text, p_display_name text default null)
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

  return query select v_link.session_id, v_link.decision_id;
end;
$$;
