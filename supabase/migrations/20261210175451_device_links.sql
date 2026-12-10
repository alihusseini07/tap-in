-- Linking Claude Code to an account (#59, Stage 2), starting from the
-- terminal, like `gh auth login`. Plan: docs/plans/2026-12-10-59-accounts.md.
--
--   1. The host types /tap-in:connect. The plugin makes a device key (32
--      random bytes) and keeps it in ~/.claude/tap-in/device.json; the Edge
--      Function's `link_start` stores only the key's SHA-256 hash, as a
--      pending device link with a URL token and a short code, for 10 minutes
--      (start_device_link).
--   2. The host opens <web>/connect/<token>, signs in, checks the page shows
--      the code their terminal shows, and approves (approve_device_link): the
--      key becomes a device of their account.
--   3. Each `start` sends the key. The Edge Function finds its account
--      (device_account), and start_sharing records the session's host:
--      sessions.host_user (hidden from browsers), host_name from the
--      account's name, and a viewers row for the host's account on the /s/
--      link. So the host's account gets in the way everyone does, and
--      stopping sharing cuts it off too.
--
-- Claude's session id still proves which session it is; the key only says
-- whose it is. The plugin still holds no Supabase key.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Who hosts a session, when the host's Claude Code is linked. Not in the
-- browsers' column grant on sessions, so it stays hidden like
-- claude_session_id.
alter table public.sessions
  add column host_user uuid references auth.users (id) on delete set null;

create index sessions_host_user_idx on public.sessions (host_user);

-- A linked Claude Code. key_hash is the SHA-256 (hex) of the plugin's device
-- key; the key itself is never stored.
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  platform text not null default 'other' check (platform in ('macos', 'linux', 'windows', 'other')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index devices_user_id_idx on public.devices (user_id);

-- Pending links, 10 minutes each. Server only.
create table public.device_links (
  -- In the approve page's URL: 128 random bits, 22 URL-safe characters.
  token text primary key
    default translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'),
  -- Shown in the terminal and on the approve page, to compare: XXXX-XXXX.
  code text not null check (code ~ '^[A-Z2-9]{4}-[A-Z2-9]{4}$'),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  platform text not null default 'other' check (platform in ('macos', 'linux', 'windows', 'other')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  used_at timestamptz
);

revoke all on public.devices, public.device_links from anon, authenticated;
-- An account lists its own devices, never their key hashes.
grant select (id, platform, created_at, last_used_at, revoked_at) on public.devices to authenticated;

alter table public.devices enable row level security;
alter table public.device_links enable row level security;  -- no policies: server only

create policy "accounts read their own devices" on public.devices
  for select to authenticated using (user_id = (select auth.uid()));

-- A short code from 32 unambiguous characters (no 0, 1, I or O), XXXX-XXXX.
-- 32 divides 256, so each character is uniform.
create function public.new_device_code() returns text
language sql volatile set search_path = ''
as $$
  select left(c, 4) || '-' || right(c, 4)
    from (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(r.b, i) % 32) + 1, 1), '' order by i) c
            from (select extensions.gen_random_bytes(8) b) r, generate_series(0, 7) i) x
$$;

revoke execute on function public.new_device_code() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Server functions (the Edge Function, with the secret key)
-- ---------------------------------------------------------------------------

-- Step 1: a pending link for a key's hash. Clears links expired over a day ago.
create function public.start_device_link(p_key_hash text, p_platform text default 'other')
returns table (token text, code text, expires_at timestamptz)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
begin
  delete from public.device_links l where l.expires_at < now() - interval '1 day';
  return query
    insert into public.device_links (code, key_hash, platform)
    values (public.new_device_code(), p_key_hash, coalesce(p_platform, 'other'))
    returning token, code, expires_at;
end;
$$;

-- The account a device key belongs to, if it's linked and not disconnected,
-- with its name (null if it has none). Notes that it was used.
create function public.device_account(p_key_hash text)
returns table (user_id uuid, display_name text)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    update public.devices d set last_used_at = now()
     where d.key_hash = p_key_hash and d.revoked_at is null
    returning d.user_id, (select p.display_name from public.profiles p where p.user_id = d.user_id);
end;
$$;

-- start_sharing (#4) with the session's host (#59). Same as before, plus:
-- with p_host_user, the session records its host (host_user, and host_name
-- from the account's name), and the host's account joins through the /s/
-- link, on every path: a new session, a live link reused, or sharing again
-- after a stop (a new link, so a new row).
drop function public.start_sharing(text, text);

create function public.start_sharing(
  p_claude_session_id text,
  p_project text default null,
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
begin
  if nullif(btrim(p_claude_session_id), '') is null then
    raise exception 'a Claude session id is required' using errcode = '22023';
  end if;

  insert into public.sessions (claude_session_id, project)
  values (p_claude_session_id, nullif(btrim(p_project), ''))
  on conflict (claude_session_id) do nothing;

  select s.* into v_session from public.sessions s
   where s.claude_session_id = p_claude_session_id
     for update;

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

revoke execute on function public.start_sharing(text, text, uuid) from public, anon, authenticated;
revoke execute on function public.start_device_link(text, text) from public, anon, authenticated;
revoke execute on function public.device_account(text) from public, anon, authenticated;
grant execute on function public.start_sharing(text, text, uuid) to service_role;
grant execute on function public.start_device_link(text, text) to service_role;
grant execute on function public.device_account(text) to service_role;

-- ---------------------------------------------------------------------------
-- Browser functions (accounts only)
-- Errors: 28000 = not signed in with an account; P0002 = no such link
-- (unknown, used or expired) or device.
-- ---------------------------------------------------------------------------

-- What the approve page shows: the code to compare, and when it expires.
create function public.device_link_info(p_token text)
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
     where l.token = p_token and l.used_at is null and l.expires_at > now();
  if not found then
    raise exception 'this link has expired or was already used' using errcode = 'P0002';
  end if;
end;
$$;

-- Step 2: link the pending key to the caller's account. Returns the device.
create function public.approve_device_link(p_token text)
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
   where l.token = p_token and l.used_at is null and l.expires_at > now()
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

-- Disconnect one of the caller's devices: its key stops working at once.
create function public.revoke_device(p_device_id uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  update public.devices d set revoked_at = coalesce(d.revoked_at, now())
   where d.id = p_device_id and d.user_id = (select auth.uid());
  if not found then
    raise exception 'no such device' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.device_link_info(text) from public, anon;
revoke execute on function public.approve_device_link(text) from public, anon;
revoke execute on function public.revoke_device(uuid) from public, anon;
grant execute on function public.device_link_info(text) to authenticated;
grant execute on function public.approve_device_link(text) to authenticated;
grant execute on function public.revoke_device(uuid) to authenticated;
