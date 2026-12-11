-- Linking Claude Code from the web (#59, Stage 5): an account makes a
-- one-time code; the Edge Function claims it with a laptop's key hash.
-- Run with `supabase test db`. All data is fake; key hashes are built from
-- fake words at runtime.
--
-- Fake ids:
--   users  d01 Ali's account (named "Ali", fake-ali@example.com)
--          d02 an anonymous browser

begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

select has_function('public', 'create_device_code', array[]::text[], 'create_device_code exists');
select has_function('public', 'claim_device_code', array['text', 'text', 'text'], 'claim_device_code exists');

insert into auth.users (id, is_anonymous, email) values
  ('00000000-0000-4000-8000-000000000d01', false, 'fake-ali@example.com'),
  ('00000000-0000-4000-8000-000000000d02', true, null);
-- Accounts have confirmed emails (#59: is_account() checks it).
update auth.users set email = coalesce(email, 'fake-' || right(id::text, 4) || '@example.com'), email_confirmed_at = now()
 where not is_anonymous and email_confirmed_at is null;
insert into public.profiles (user_id, display_name) values ('00000000-0000-4000-8000-000000000d01', 'Ali');

create function pg_temp.as_user(p_id text, p_anonymous boolean) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

select set_config('test.hash', encode(extensions.digest('fake-web-device-key', 'sha256'), 'hex'), true);

-- ---------------------------------------------------------------------------
-- Who may make and claim codes
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.create_device_code()$$, '42501', null, 'anon cannot make a code');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000d02', true);
set local role authenticated;
select throws_ok($$select * from public.create_device_code()$$, '28000', null, 'an anonymous browser cannot make a code');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000d01', false);
set local role authenticated;
select throws_ok(format($$select * from public.claim_device_code('ABCD-2345', %L)$$, current_setting('test.hash')), '42501', null,
  'a browser cannot claim a code');
select set_config('test.first', (select code from public.create_device_code()), true);
select set_config('test.code', (select code from public.create_device_code()), true);
reset role;

select matches(current_setting('test.code'), '^[A-Z2-9]{4}-[A-Z2-9]{4}$', 'a code is XXXX-XXXX');
select is((select count(*)::int from public.device_links where user_id = '00000000-0000-4000-8000-000000000d01' and used_at is null), 1,
  'a new code replaces the account''s earlier one');

-- A web code's row has a token, but the approve page never takes it.
select set_config('test.web_token', (select token from public.device_links where code = current_setting('test.code')), true);
select pg_temp.as_user('00000000-0000-4000-8000-000000000d01', false);
set local role authenticated;
select throws_ok(format($$select * from public.approve_device_link(%L)$$, current_setting('test.web_token')), 'P0002', null,
  'the approve page cannot take a web code''s row');
select throws_ok(format($$select * from public.device_link_info(%L)$$, current_setting('test.web_token')), 'P0002', null,
  'nor show it');
reset role;

-- ---------------------------------------------------------------------------
-- Claiming
-- ---------------------------------------------------------------------------

set local role service_role;
select is((select count(*)::int from public.claim_device_code(current_setting('test.first'), current_setting('test.hash'))), 0,
  'a replaced code claims nothing');
select is(
  (select row(user_id, display_name, email)::text
     from public.claim_device_code(lower(' ' || current_setting('test.code') || ' '), current_setting('test.hash'), 'linux')),
  row('00000000-0000-4000-8000-000000000d01'::uuid, 'Ali', 'fake-ali@example.com')::text,
  'a code claims (case and spaces ignored), giving the account''s name and email');
select is((select count(*)::int from public.claim_device_code(current_setting('test.code'), current_setting('test.hash'))), 0,
  'a code works once');
reset role;

select is((select row(user_id, platform)::text from public.devices where key_hash = current_setting('test.hash')),
  row('00000000-0000-4000-8000-000000000d01'::uuid, 'linux')::text, 'the laptop''s key is now the account''s device');

set local role service_role;
select is((select user_id from public.device_account(current_setting('test.hash'))), '00000000-0000-4000-8000-000000000d01'::uuid,
  'so its next share is Ali''s');
reset role;

-- An expired code claims nothing.
select pg_temp.as_user('00000000-0000-4000-8000-000000000d01', false);
set local role authenticated;
select set_config('test.old', (select code from public.create_device_code()), true);
reset role;
update public.device_links set expires_at = now() - interval '1 second' where code = current_setting('test.old');
set local role service_role;
select is((select count(*)::int from public.claim_device_code(current_setting('test.old'),
  encode(extensions.digest('fake-web-device-key-2', 'sha256'), 'hex'))), 0, 'an expired code claims nothing');
reset role;

-- A terminal link's code can't be claimed as a web code.
set local role service_role;
select set_config('test.terminal', (select code from public.start_device_link(
  encode(extensions.digest('fake-terminal-key', 'sha256'), 'hex'))), true);
select is((select count(*)::int from public.claim_device_code(current_setting('test.terminal'),
  encode(extensions.digest('fake-web-device-key-3', 'sha256'), 'hex'))), 0, 'a terminal link''s code is not a web code');
reset role;

select throws_ok($$insert into public.device_links (code) values ('ABCD-2345')$$, '23514', null,
  'a pending link has exactly one side: a key or an account');

select * from finish();
rollback;
