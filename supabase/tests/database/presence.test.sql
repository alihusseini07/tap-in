-- Who's watching (#15): the policies on realtime.messages that guard the
-- private presence channel `presence:<session id>`. Run with
-- `supabase test db`.
--
-- Realtime checks a private channel's join by reading and writing
-- realtime.messages as the signed-in browser, with `realtime.topic` set to the
-- channel's topic. This test does the same: a select for receiving presence,
-- an insert for tracking it. supabase/tests/realtime-check.mjs checks real
-- joins end to end. All data is fake.
--
-- Fake ids: sessions A = …a001, B = …b001; users maya (session link A),
-- eve (no link), omar (session link B), rita (only a revoked link to A).

begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

select has_table('realtime', 'messages', 'realtime.messages exists (the presence policies need it)');
select set_eq(
  $$select policyname::text from pg_policies where schemaname = 'realtime' and tablename = 'messages'$$,
  array['viewers receive presence in their sessions', 'viewers track presence in their sessions',
        'accounts receive their inbox hints'],
  'realtime.messages has the two presence policies and #60''s inbox policy'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000aa01', true),  -- maya
  ('00000000-0000-4000-8000-00000000aa03', true),  -- eve
  ('00000000-0000-4000-8000-00000000aa04', true),  -- omar
  ('00000000-0000-4000-8000-00000000aa05', true);  -- rita

insert into public.sessions (id, claude_session_id) values
  ('00000000-0000-4000-8000-00000000a001', 'fake-presence-session-a'),
  ('00000000-0000-4000-8000-00000000b001', 'fake-presence-session-b');

insert into public.links (token, session_id, revoked_at) values
  ('fake-presence-token-a', '00000000-0000-4000-8000-00000000a001', null),
  ('fake-presence-revoked-a', '00000000-0000-4000-8000-00000000a001', now()),
  ('fake-presence-token-b', '00000000-0000-4000-8000-00000000b001', null);

insert into public.viewers (session_id, user_id, link_token, display_name) values
  ('00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000aa01', 'fake-presence-token-a', 'Maya'),
  ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000aa04', 'fake-presence-token-b', 'Omar'),
  ('00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000aa05', 'fake-presence-revoked-a', 'Rita');

-- Messages already on the topics, as Realtime would have them (written as the
-- owner, so RLS doesn't apply).
insert into realtime.messages (topic, extension, private) values
  ('presence:00000000-0000-4000-8000-00000000a001', 'presence', true),
  ('presence:00000000-0000-4000-8000-00000000a001', 'broadcast', true),
  ('presence:00000000-0000-4000-8000-00000000b001', 'presence', true);

-- Acts as a browser (`authenticated`, as an anonymous sign-in gets) joining
-- `p_topic`.
create function pg_temp.browser(p_user uuid, p_topic text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  select set_config('realtime.topic', p_topic, true);
$$;

-- What a browser may receive on the topic it's joining.
create function pg_temp.received() returns setof text language sql as $$
  select extension from realtime.messages where topic = current_setting('realtime.topic', true)
$$;

grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------------------
-- Maya: joined A through a live link
-- ---------------------------------------------------------------------------

select pg_temp.browser('00000000-0000-4000-8000-00000000aa01', 'presence:00000000-0000-4000-8000-00000000a001');
set local role authenticated;

select results_eq('select * from pg_temp.received()', $$values ('presence'::text)$$,
  'a viewer receives presence on her session''s channel, and nothing else');
select lives_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('presence:00000000-0000-4000-8000-00000000a001', 'presence', true)$$,
  'a viewer can track presence on her session''s channel');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('presence:00000000-0000-4000-8000-00000000a001', 'broadcast', true)$$,
  '42501', null, 'a viewer cannot send broadcasts on it');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('presence:00000000-0000-4000-8000-00000000b001', 'presence', true)$$,
  '42501', null, 'a viewer cannot track presence on another topic than the one joined');

reset role;
select pg_temp.browser('00000000-0000-4000-8000-00000000aa01', 'presence:00000000-0000-4000-8000-00000000b001');
set local role authenticated;

select is_empty('select * from pg_temp.received()', 'a viewer receives nothing on another session''s channel');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('presence:00000000-0000-4000-8000-00000000b001', 'presence', true)$$,
  '42501', null, 'a viewer cannot track presence on another session''s channel');

reset role;
select pg_temp.browser('00000000-0000-4000-8000-00000000aa01', 'presence:not-a-session');
set local role authenticated;

select is_empty('select * from pg_temp.received()', 'a topic that isn''t a session id allows nothing (no error)');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private) values ('presence:not-a-session', 'presence', true)$$,
  '42501', null, 'tracking on a topic that isn''t a session id is refused, not a cast error');

reset role;
select pg_temp.browser('00000000-0000-4000-8000-00000000aa01', 'session:00000000-0000-4000-8000-00000000a001');
set local role authenticated;

select throws_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('session:00000000-0000-4000-8000-00000000a001', 'presence', true)$$,
  '42501', null, 'presence on #13''s session:<id> topic is refused (only presence:<id>)');

reset role;

-- ---------------------------------------------------------------------------
-- Eve (no link), Omar (another session), Rita (only a revoked link)
-- ---------------------------------------------------------------------------

select pg_temp.browser('00000000-0000-4000-8000-00000000aa03', 'presence:00000000-0000-4000-8000-00000000a001');
set local role authenticated;
select is_empty('select * from pg_temp.received()', 'no link: receives no presence');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('presence:00000000-0000-4000-8000-00000000a001', 'presence', true)$$,
  '42501', null, 'no link: cannot track presence');
reset role;

select pg_temp.browser('00000000-0000-4000-8000-00000000aa04', 'presence:00000000-0000-4000-8000-00000000a001');
set local role authenticated;
select is_empty('select * from pg_temp.received()', 'another session''s viewer receives no presence');
reset role;

select pg_temp.browser('00000000-0000-4000-8000-00000000aa05', 'presence:00000000-0000-4000-8000-00000000a001');
set local role authenticated;
select is_empty('select * from pg_temp.received()', 'only a revoked link: receives no presence');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('presence:00000000-0000-4000-8000-00000000a001', 'presence', true)$$,
  '42501', null, 'only a revoked link: cannot track presence');
reset role;

-- ---------------------------------------------------------------------------
-- After the host stops sharing A, Maya is out too
-- ---------------------------------------------------------------------------

set local role service_role;
select is(public.stop_sharing('fake-presence-session-a'), 1, 'stopping sharing revokes Maya''s link');
reset role;

select pg_temp.browser('00000000-0000-4000-8000-00000000aa01', 'presence:00000000-0000-4000-8000-00000000a001');
set local role authenticated;
select is_empty('select * from pg_temp.received()', 'after a stop: receives no presence');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private)
    values ('presence:00000000-0000-4000-8000-00000000a001', 'presence', true)$$,
  '42501', null, 'after a stop: cannot track presence');
reset role;

select * from finish();
rollback;
