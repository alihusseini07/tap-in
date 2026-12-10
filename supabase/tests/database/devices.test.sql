-- Linking Claude Code to an account (#59, Stage 2): pending device links,
-- approving one, disconnecting a device, and a linked host's sessions.
-- Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. All data is fake; key hashes are built
-- from fake words at runtime.
--
-- Fake ids:
--   Claude sessions  fake-dev-one, fake-dev-two (shared by the linked host),
--                    fake-dev-plain (shared by a host that isn't linked)
--   users            e01 Ali's account (named "Ali")
--                    e02 Noor's account (no device)
--                    e03 an anonymous browser

begin;
create extension if not exists pgtap with schema extensions;

select plan(47);

select has_table('public', 'devices', 'devices exists');
select has_table('public', 'device_links', 'device_links exists');
select has_column('public', 'sessions', 'host_user', 'sessions has host_user');
select has_function('public', 'start_device_link', array['text', 'text'], 'start_device_link exists');
select has_function('public', 'device_account', array['text'], 'device_account exists');
select has_function('public', 'approve_device_link', array['text'], 'approve_device_link exists');
select has_function('public', 'device_link_info', array['text'], 'device_link_info exists');
select has_function('public', 'revoke_device', array['uuid'], 'revoke_device exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000e01', false),  -- Ali
  ('00000000-0000-4000-8000-000000000e02', false),  -- Noor
  ('00000000-0000-4000-8000-000000000e03', true);   -- an anonymous browser
-- Accounts have confirmed emails (#59: is_account() checks it).
update auth.users set email = coalesce(email, 'fake-' || right(id::text, 4) || '@example.com'), email_confirmed_at = now()
 where not is_anonymous and email_confirmed_at is null;
insert into public.profiles (user_id, display_name) values ('00000000-0000-4000-8000-000000000e01', 'Ali');

create function pg_temp.as_user(p_id text, p_anonymous boolean) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- Fake key hashes (the Edge Function hashes the plugin's key).
select set_config('test.hash1', encode(extensions.digest('fake-device-key-one', 'sha256'), 'hex'), true);
select set_config('test.hash2', encode(extensions.digest('fake-device-key-two', 'sha256'), 'hex'), true);

-- ---------------------------------------------------------------------------
-- Browsers can't call the server functions or read the tables
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000e01', false);
set local role authenticated;
select throws_ok(format($$select * from public.start_device_link(%L)$$, current_setting('test.hash1')), '42501', null,
  'an account cannot call start_device_link');
select throws_ok(format($$select * from public.device_account(%L)$$, current_setting('test.hash1')), '42501', null,
  'an account cannot call device_account');
select throws_ok($$select * from public.start_sharing('fake-dev-one', 'x', p_host_user => '00000000-0000-4000-8000-000000000e01')$$, '42501', null,
  'an account cannot call start_sharing');
select throws_ok($$select * from public.device_links$$, '42501', null, 'an account cannot read device_links');
select throws_ok($$select key_hash from public.devices$$, '42501', null, 'an account cannot read key hashes');
select throws_ok($$select host_user from public.sessions$$, '42501', null, 'browsers cannot read host_user');
reset role;

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.approve_device_link('x')$$, '42501', null, 'anon cannot call approve_device_link');
select throws_ok($$select * from public.device_link_info('x')$$, '42501', null, 'anon cannot call device_link_info');
select throws_ok($$select public.revoke_device(gen_random_uuid())$$, '42501', null, 'anon cannot call revoke_device');
reset role;

-- ---------------------------------------------------------------------------
-- A pending link, and who may approve it
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.link', (select row_to_json(r)::text from public.start_device_link(current_setting('test.hash1'), 'macos') r), true);
select set_config('test.link2', (select row_to_json(r)::text from public.start_device_link(current_setting('test.hash2')) r), true);
reset role;

select matches(current_setting('test.link')::json->>'code', '^[A-Z2-9]{4}-[A-Z2-9]{4}$', 'the code is XXXX-XXXX');
select ok(char_length(current_setting('test.link')::json->>'token') = 22, 'the token is 22 characters (128 bits)');
select ok((current_setting('test.link')::json->>'expires_at')::timestamptz between now() + interval '9 minutes' and now() + interval '11 minutes',
  'a link lasts 10 minutes');

select pg_temp.as_user('00000000-0000-4000-8000-000000000e03', true);
set local role authenticated;
select throws_ok(format($$select * from public.device_link_info(%L)$$, current_setting('test.link')::json->>'token'), '28000', null,
  'an anonymous browser cannot see a link''s code');
select throws_ok(format($$select * from public.approve_device_link(%L)$$, current_setting('test.link')::json->>'token'), '28000', null,
  'an anonymous browser cannot approve a link');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000e01', false);
set local role authenticated;
select is((select row(code, platform)::text from public.device_link_info(current_setting('test.link')::json->>'token')),
  row(current_setting('test.link')::json->>'code', 'macos')::text, 'an account sees the link''s code and platform');
select throws_ok($$select * from public.device_link_info('not-a-token')$$, 'P0002', null, 'an unknown link says so');
select is((select platform from public.approve_device_link(current_setting('test.link')::json->>'token')), 'macos',
  'Ali approves the link: a macOS device');
select throws_ok(format($$select * from public.approve_device_link(%L)$$, current_setting('test.link')::json->>'token'), 'P0002', null,
  'a link works once');
select throws_ok(format($$select * from public.device_link_info(%L)$$, current_setting('test.link')::json->>'token'), 'P0002', null,
  'a used link shows no code');
select is((select count(*)::int from public.devices), 1, 'Ali lists his one device');
reset role;

-- An expired link can't be approved.
update public.device_links set expires_at = now() - interval '1 second'
 where token = current_setting('test.link2')::json->>'token';
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02', false);
set local role authenticated;
select throws_ok(format($$select * from public.approve_device_link(%L)$$, current_setting('test.link2')::json->>'token'), 'P0002', null,
  'an expired link cannot be approved');
select is((select count(*)::int from public.devices), 0, 'Noor sees none of Ali''s devices');
reset role;

-- ---------------------------------------------------------------------------
-- The server finds the account behind a key
-- ---------------------------------------------------------------------------

set local role service_role;
select is((select row(user_id, display_name)::text from public.device_account(current_setting('test.hash1'))),
  row('00000000-0000-4000-8000-000000000e01'::uuid, 'Ali')::text, 'a linked key belongs to Ali');
select is((select count(*)::int from public.device_account(current_setting('test.hash2'))), 0,
  'a key that was never approved belongs to nobody');
reset role;
select ok((select last_used_at is not null from public.devices where key_hash = current_setting('test.hash1')),
  'using a key notes when');

-- ---------------------------------------------------------------------------
-- A linked host's sessions
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.s1', (select row_to_json(r)::text
  from public.start_sharing('fake-dev-one', 'demo-app', p_host_user => '00000000-0000-4000-8000-000000000e01') r), true);
select set_config('test.plain', (select row_to_json(r)::text from public.start_sharing('fake-dev-plain', 'demo-app') r), true);
reset role;

select is((select row(host_user, host_name)::text from public.sessions where claude_session_id = 'fake-dev-one'),
  row('00000000-0000-4000-8000-000000000e01'::uuid, 'Ali')::text, 'a linked host''s session records its host and name');
select is((select row(host_user, host_name)::text from public.sessions where claude_session_id = 'fake-dev-plain'),
  row(null::uuid, null::text)::text, 'a host that isn''t linked shares as before');

select pg_temp.as_user('00000000-0000-4000-8000-000000000e01', false);
set local role authenticated;
select ok(public.can_view_session((current_setting('test.s1')::json->>'session_id')::uuid),
  'the host''s account can open its session');
select is((select host_name from public.sessions), 'Ali',
  'and reads its host name');
reset role;

-- The same link again (reused): one row for the host, not two.
set local role service_role;
select is((select reused from public.start_sharing('fake-dev-one', 'demo-app', p_host_user => '00000000-0000-4000-8000-000000000e01')), true,
  'sharing again while live reuses the link');
reset role;
select is((select count(*)::int from public.viewers where user_id = '00000000-0000-4000-8000-000000000e01'), 1,
  'the host has one join for the reused link');

-- A stop cuts the host's account off, like any viewer.
set local role service_role;
select public.stop_sharing('fake-dev-one');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000e01', false);
set local role authenticated;
select ok(not public.can_view_session((current_setting('test.s1')::json->>'session_id')::uuid),
  'stopping sharing cuts the host''s account off');
reset role;

-- Sharing again after a stop: a new link, and the host joins it.
set local role service_role;
select set_config('test.s1again', (select row_to_json(r)::text
  from public.start_sharing('fake-dev-one', 'demo-app', p_host_user => '00000000-0000-4000-8000-000000000e01') r), true);
reset role;
select isnt(current_setting('test.s1again')::json->>'token', current_setting('test.s1')::json->>'token',
  'sharing again after a stop makes a new link');
select pg_temp.as_user('00000000-0000-4000-8000-000000000e01', false);
set local role authenticated;
select ok(public.can_view_session((current_setting('test.s1')::json->>'session_id')::uuid),
  'the host''s account is back in through the new link');
reset role;

-- ---------------------------------------------------------------------------
-- Disconnecting
-- ---------------------------------------------------------------------------

select set_config('test.dev1', (select id::text from public.devices where key_hash = current_setting('test.hash1')), true);
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02', false);
set local role authenticated;
select throws_ok(format($$select public.revoke_device(%L)$$, current_setting('test.dev1')),
  'P0002', null, 'Noor cannot disconnect Ali''s device');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000e01', false);
set local role authenticated;
select lives_ok(format($$select public.revoke_device(%L)$$, current_setting('test.dev1')),
  'Ali disconnects his device');
select ok((select revoked_at is not null from public.devices limit 1), 'it shows as disconnected');
reset role;

set local role service_role;
select is((select count(*)::int from public.device_account(current_setting('test.hash1'))), 0,
  'a disconnected key belongs to nobody');
select set_config('test.s2', (select row_to_json(r)::text from public.start_sharing('fake-dev-two', 'demo-app', p_host_user => null) r), true);
reset role;
select is((select host_user from public.sessions where claude_session_id = 'fake-dev-two'), null,
  'so its next session has no host');

select * from finish();
rollback;
