-- Linking Claude Code from the web (#59, Stage 5). Plan:
-- docs/plans/2026-12-10-59-accounts.md.
--
-- The other way round from Stage 2's terminal-first link: the signed-in
-- account page makes a one-time code tied to the account
-- (create_device_code), and the host types /tap-in:connect <code> in Claude
-- Code. The plugin makes its device key and sends it with the code
-- (`link_claim`); claim_device_code binds the key's hash to the code's
-- account and spends the code.
--
-- So device_links holds both kinds of pending link: from the terminal (a key
-- hash, no account yet) and from the web (an account, no key yet).
--
-- A code someone else made links your laptop to their account, so the
-- plugin names the account it linked to, and every share start names it
-- again (Stage 2).

alter table public.device_links
  alter column key_hash drop not null,
  add column user_id uuid references auth.users (id) on delete cascade,
  -- Exactly one side is known while pending: the laptop's key, or the account.
  add constraint device_links_one_side check ((key_hash is null) <> (user_id is null));

-- A web code is looked up by its code alone, so pending ones must be unique.
create unique index device_links_web_code_idx on public.device_links (code)
  where user_id is not null and used_at is null;

-- ---------------------------------------------------------------------------
-- Browser function (accounts only)
-- ---------------------------------------------------------------------------

-- A one-time code (10 minutes) for /tap-in:connect <code>. A new code
-- replaces the account's earlier unused ones.
create function public.create_device_code()
returns table (code text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;

  delete from public.device_links l where l.user_id = v_uid and l.used_at is null;
  return query
    insert into public.device_links (code, user_id)
    values (public.new_device_code(), v_uid)
    returning code, expires_at;
end;
$$;

revoke execute on function public.create_device_code() from public, anon;
grant execute on function public.create_device_code() to authenticated;

-- ---------------------------------------------------------------------------
-- Server function (the Edge Function's `link_claim`)
-- ---------------------------------------------------------------------------

-- Bind a laptop's key to the account behind a pending web code, and spend the
-- code. Returns the account's name and email, for the host's terminal only;
-- no row for an unknown, used or expired code. security definer to read the
-- email from auth.users; only the server can call it (grants below).
create function public.claim_device_code(p_code text, p_key_hash text, p_platform text default 'other')
returns table (user_id uuid, display_name text, email text)
language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid;
begin
  update public.device_links l set used_at = now()
   where l.code = upper(btrim(p_code))
     and l.user_id is not null
     and l.used_at is null
     and l.expires_at > now()
  returning l.user_id into v_user;
  if v_user is null then
    return;
  end if;

  insert into public.devices (user_id, key_hash, platform)
  values (v_user, p_key_hash, coalesce(p_platform, 'other'));

  return query
    select v_user,
           (select p.display_name from public.profiles p where p.user_id = v_user),
           (select u.email::text from auth.users u where u.id = v_user);
end;
$$;

revoke execute on function public.claim_device_code(text, text, text) from public, anon, authenticated;
grant execute on function public.claim_device_code(text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- The approve page (Stage 2) takes only links from the terminal: a web code's
-- row has a token too, but no key to link. Same as Stage 2's, plus
-- `key_hash is not null`.
-- ---------------------------------------------------------------------------

create or replace function public.device_link_info(p_token text)
returns table (code text, platform text, expires_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    select l.code, l.platform, l.expires_at from public.device_links l
     where l.token = p_token and l.key_hash is not null and l.used_at is null and l.expires_at > now();
  if not found then
    raise exception 'this link has expired or was already used' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.approve_device_link(p_token text)
returns table (device_id uuid, platform text)
language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_link public.device_links;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;

  update public.device_links l set used_at = now()
   where l.token = p_token and l.key_hash is not null and l.used_at is null and l.expires_at > now()
  returning l.* into v_link;
  if v_link.token is null then
    raise exception 'this link has expired or was already used' using errcode = 'P0002';
  end if;

  return query
    insert into public.devices (user_id, key_hash, platform)
    values ((select auth.uid()), v_link.key_hash, v_link.platform)
    returning id, platform;
end;
$$;
