-- Teams, invites, and sending a link to a teammate (#84, Stage 1). Run with
-- `supabase test db`.
--
-- Browsers are simulated as in access.test.sql: request.jwt.claims carries
-- the user id and whether it's anonymous. All data is fake.
--
-- Fake ids:
--   users  b01 an anonymous browser (anyone with a link)
--          b02 Ali's account (makes the team)
--          b03 Noor's account (joins it)
--          b04 Kai's account (never on it)
--          b05 Sam's account, with no name (joins, then is removed)
--          b06 a user who isn't anonymous but never confirmed an email

begin;
create extension if not exists pgtap with schema extensions;

select plan(78);

select has_table('public', 'teams', 'teams exists');
select has_table('public', 'team_members', 'team_members exists');
select has_table('public', 'team_invites', 'team_invites exists');
select has_table('public', 'sends', 'sends exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000b01', true),
  ('00000000-0000-4000-8000-000000000b02', false),
  ('00000000-0000-4000-8000-000000000b03', false),
  ('00000000-0000-4000-8000-000000000b04', false),
  ('00000000-0000-4000-8000-000000000b05', false),
  ('00000000-0000-4000-8000-000000000b06', false);
update auth.users set email = 'fake-' || right(id::text, 4) || '@example.com', email_confirmed_at = now()
 where id in ('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b03',
              '00000000-0000-4000-8000-000000000b04', '00000000-0000-4000-8000-000000000b05');
insert into public.profiles (user_id, display_name) values
  ('00000000-0000-4000-8000-000000000b02', 'Ali (fake)'),
  ('00000000-0000-4000-8000-000000000b03', 'Noor (fake)'),
  ('00000000-0000-4000-8000-000000000b04', 'Kai (fake)');

create function pg_temp.as_user(p_id text, p_anonymous boolean) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- ---------------------------------------------------------------------------
-- Nobody without an account touches teams; nobody reads the tables
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.teams$$, '42501', null, 'anon cannot read teams');
select throws_ok($$select * from public.create_team('x')$$, '42501', null, 'anon cannot call create_team');
select throws_ok($$select * from public.sent_to_me()$$, '42501', null, 'anon cannot call sent_to_me');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b01', true);
set local role authenticated;
select throws_ok($$select * from public.create_team('x')$$, '28000', null, 'an anonymous browser cannot make a team');
select throws_ok($$select * from public.my_teams()$$, '28000', null, 'an anonymous browser has no teams');
select throws_ok($$select public.join_team('whatever')$$, '28000', null, 'an anonymous browser cannot join a team');
select throws_ok($$select * from public.sent_to_me()$$, '28000', null, 'an anonymous browser has nothing sent to it');
select throws_ok($$select * from public.account_teammates('00000000-0000-4000-8000-000000000b02')$$, '42501', null,
  'a browser cannot call account_teammates');
select throws_ok($$select public.send_to_teammate(null, null, null, null)$$, '42501', null,
  'a browser cannot call send_to_teammate');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b06', false);
set local role authenticated;
select throws_ok($$select * from public.create_team('x')$$, '28000', null, 'a user with no confirmed email cannot make a team');
reset role;

-- ---------------------------------------------------------------------------
-- Ali makes a team; Noor joins it with the invite
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000b02', false);
set local role authenticated;
select throws_ok($$select * from public.create_team('   ')$$, '23514', null, 'a blank team name is refused');
select throws_ok($$select * from public.create_team(repeat('x', 61))$$, '23514', null, 'a team name over 60 characters is refused');
select set_config('test.team', (select row_to_json(r)::text from public.create_team('  Design (fake) ') r), true);
select is(length(current_setting('test.team')::json ->> 'token'), 22, 'a new team gets a 22-character invite token');
select is((select count(distinct team_id)::int from public.my_teams()), 1, 'Ali has one team');
select is((select team_name from public.my_teams() limit 1), 'Design (fake)', 'its name is trimmed');
select ok((select is_owner and is_me from public.my_teams() limit 1), 'Ali is its owner and only member');
select is(public.team_invite((current_setting('test.team')::json ->> 'team_id')::uuid),
  current_setting('test.team')::json ->> 'token', 'team_invite gives the same live token');
select throws_ok($$select * from public.teams$$, '42501', null, 'an account cannot read teams directly');
select throws_ok($$select * from public.team_members$$, '42501', null, 'nor team_members');
select throws_ok($$select * from public.team_invites$$, '42501', null, 'nor team_invites');
select throws_ok($$select * from public.sends$$, '42501', null, 'nor sends');
select throws_ok($$insert into public.team_members (team_id, user_id) values (gen_random_uuid(), auth.uid())$$, '42501', null,
  'an account cannot write team_members directly');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select is((select count(*)::int from public.my_teams()), 0, 'Noor has no teams yet');
select throws_ok(format('select public.team_invite(%L)', current_setting('test.team')::json ->> 'team_id'), 'P0002', null,
  'a non-member cannot read the invite');
select throws_ok($$select * from public.team_invite_info('not-a-token')$$, 'P0002', null, 'an unknown invite is refused');
select results_eq(
  format('select team_name, owner_name, member_count, already_member from public.team_invite_info(%L)',
    current_setting('test.team')::json ->> 'token'),
  $$values ('Design (fake)'::text, 'Ali (fake)'::text, 1, false)$$,
  'the join page shows the team, its owner and how many are on it');
select is(public.join_team(current_setting('test.team')::json ->> 'token'),
  (current_setting('test.team')::json ->> 'team_id')::uuid, 'Noor joins with the invite');
select is(public.join_team(current_setting('test.team')::json ->> 'token'),
  (current_setting('test.team')::json ->> 'team_id')::uuid, 'joining again changes nothing');
select results_eq(
  $$select display_name, is_owner, is_me from public.my_teams() order by joined_at, user_id$$,
  $$values ('Ali (fake)'::text, true, false), ('Noor (fake)'::text, false, true)$$,
  'Noor sees both members by name, Ali as owner');
select ok(
  (select bool_and(display_name not like '%@%') from public.my_teams()),
  'no email is ever returned');
reset role;

-- Sam (no name) joins too.
select pg_temp.as_user('00000000-0000-4000-8000-000000000b05', false);
set local role authenticated;
select lives_ok(format('select public.join_team(%L)', current_setting('test.team')::json ->> 'token'), 'Sam joins');
select is((select count(*)::int from public.my_teams() where display_name is null), 1, 'an account with no name shows with no name');
reset role;

-- Kai isn't on the team and sees none of it.
select pg_temp.as_user('00000000-0000-4000-8000-000000000b04', false);
set local role authenticated;
select is((select count(*)::int from public.my_teams()), 0, 'Kai sees no team members');
select throws_ok(format('select public.leave_team(%L)', current_setting('test.team')::json ->> 'team_id'), 'P0002', null,
  'Kai cannot leave a team they are not on');
reset role;

-- ---------------------------------------------------------------------------
-- The host's teammates, for the plugin
-- ---------------------------------------------------------------------------

select results_eq(
  $$select display_name, team_name from public.account_teammates('00000000-0000-4000-8000-000000000b02')$$,
  $$values ('Noor (fake)'::text, 'Design (fake)'::text)$$,
  'Ali''s teammates: Noor, not Ali, not Sam (no name to match)');
select is((select count(*)::int from public.account_teammates('00000000-0000-4000-8000-000000000b04')), 0,
  'Kai has no teammates');

-- ---------------------------------------------------------------------------
-- Sending a live link to a teammate
-- ---------------------------------------------------------------------------

select set_config('test.s', (select row_to_json(r)::text
  from public.start_sharing('fake-team-session', 'demo-app', p_host_user => '00000000-0000-4000-8000-000000000b02') r), true);
select set_config('test.d', (select row_to_json(r)::text
  from public.create_decision('fake-team-session', 'One page or a wizard?', 'toolu_fake_team', 'host') r), true);
select set_config('test.other', (select row_to_json(r)::text from public.start_sharing('fake-team-other', 'other-app') r), true);

select is(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b04',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s')::json ->> 'token'), null,
  'nothing is sent to someone not on the team');
select is(public.send_to_teammate('00000000-0000-4000-8000-000000000b04', '00000000-0000-4000-8000-000000000b03',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s')::json ->> 'token'), null,
  'nothing is sent by someone not on the team');
select is(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b02',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s')::json ->> 'token'), null,
  'nothing is sent to yourself');
select is(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b03',
  (current_setting('test.team')::json ->> 'team_id')::uuid, 'not-a-token'), null,
  'nothing is sent for an unknown link');
select isnt(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b03',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s')::json ->> 'token'), null,
  'Ali sends Noor the session');
select isnt(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b03',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.d')::json ->> 'token'), null,
  'Ali sends Noor the decision');
select is((select count(*)::int from public.sends where recipient = '00000000-0000-4000-8000-000000000b03'), 2, 'two sends');
-- Backdate both (now() doesn't move inside a transaction), the session one
-- further, so sending it again (at now()) moves it up with no tie.
update public.sends set created_at = now() - interval '1 hour'
 where link_token = current_setting('test.s')::json ->> 'token';
update public.sends set created_at = now() - interval '30 minutes'
 where link_token = current_setting('test.d')::json ->> 'token';

select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select results_eq(
  $$select kind, sender_name, project, question from public.sent_to_me()$$,
  $$values ('decision'::text, 'Ali (fake)'::text, 'demo-app'::text, 'One page or a wizard?'::text),
           ('session'::text, 'Ali (fake)'::text, 'demo-app'::text, null::text)$$,
  'Noor sees the decision, then the session, newest first');
select is((select token from public.sent_to_me() where kind = 'decision'), current_setting('test.d')::json ->> 'token',
  'each item carries its link''s token');
select is((select count(*)::int from public.sessions), 0, 'being sent a link gives no access by itself: Noor reads no session yet');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b04', false);
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 0, 'Kai sees nothing sent to Noor');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b02', false);
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 0, 'the sender sees nothing in their own list');
reset role;

select isnt(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b03',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s')::json ->> 'token'), null,
  'sending the session again works');
select is((select count(*)::int from public.sends where recipient = '00000000-0000-4000-8000-000000000b03'), 2, 'and adds no row');
select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select is((select kind from public.sent_to_me() limit 1), 'session', 'it moves to the top of Noor''s list');
reset role;

-- A stop takes both items away.
select public.stop_sharing('fake-team-session');
select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 0, 'stopping sharing takes both items out of Noor''s list');
reset role;
select is(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b03',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s')::json ->> 'token'), null,
  'a revoked link cannot be sent');

-- Sharing again makes a new link; the old item stays gone, a new send shows.
select set_config('test.s2', (select row_to_json(r)::text
  from public.start_sharing('fake-team-session', 'demo-app', p_host_user => '00000000-0000-4000-8000-000000000b02') r), true);
select isnt(public.send_to_teammate('00000000-0000-4000-8000-000000000b02', '00000000-0000-4000-8000-000000000b03',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s2')::json ->> 'token'), null,
  'the new link is sent');
select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 1, 'Noor sees only the new link');
reset role;

-- The idle end (#43) takes it away too.
update public.sessions set created_at = now() - interval '2 hours' where claude_session_id = 'fake-team-session';
update public.links set created_at = now() - interval '2 hours'
 where session_id = (select id from public.sessions where claude_session_id = 'fake-team-session');
update public.steps set started_at = now() - interval '2 hours', finished_at = null
 where session_id = (select id from public.sessions where claude_session_id = 'fake-team-session');
update public.decisions set created_at = now() - interval '2 hours'
 where session_id = (select id from public.sessions where claude_session_id = 'fake-team-session');
select ok(public.end_idle_sessions(interval '60 minutes') >= 1, 'the idle end ends the session');
select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 0, 'and the item leaves Noor''s list');
reset role;

-- ---------------------------------------------------------------------------
-- Resetting the invite, removing a member, leaving
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select set_config('test.token2', public.reset_team_invite((current_setting('test.team')::json ->> 'team_id')::uuid), true);
select isnt(current_setting('test.token2'), current_setting('test.team')::json ->> 'token', 'any member can reset the invite');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b04', false);
set local role authenticated;
select throws_ok(format('select public.join_team(%L)', current_setting('test.team')::json ->> 'token'), 'P0002', null,
  'the old invite no longer works');
select throws_ok(format('select * from public.team_invite_info(%L)', current_setting('test.team')::json ->> 'token'), 'P0002', null,
  'and shows nothing');
reset role;
select is((select count(*)::int from public.team_invites
  where team_id = (current_setting('test.team')::json ->> 'team_id')::uuid and revoked_at is null), 1, 'one live invite per team');

select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select throws_ok(format('select public.remove_member(%L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000b05'), '42501', null, 'only the owner can remove a member');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b02', false);
set local role authenticated;
select throws_ok(format('select public.remove_member(%L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000b02'), '22023', null, 'the owner leaves rather than removing themselves');
select throws_ok(format('select public.remove_member(%L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000b04'), 'P0002', null, 'removing someone not on the team is refused');
select lives_ok(format('select public.remove_member(%L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000b05'), 'the owner removes Sam');
select is((select count(*)::int from public.my_teams()), 2, 'two members left');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000b05', false);
set local role authenticated;
select is((select count(*)::int from public.my_teams()), 0, 'Sam no longer sees the team');
reset role;

-- The owner leaves: Noor becomes the owner.
select pg_temp.as_user('00000000-0000-4000-8000-000000000b02', false);
set local role authenticated;
select lives_ok(format('select public.leave_team(%L)', current_setting('test.team')::json ->> 'team_id'), 'Ali leaves');
select is((select count(*)::int from public.my_teams()), 0, 'Ali no longer sees the team');
reset role;
select is((select count(*)::int from public.account_teammates('00000000-0000-4000-8000-000000000b02')), 0,
  'Ali has no teammates left');

select pg_temp.as_user('00000000-0000-4000-8000-000000000b03', false);
set local role authenticated;
select ok((select is_owner from public.my_teams() where is_me), 'the longest-standing member, Noor, owns it now');
select lives_ok(format('select public.leave_team(%L)', current_setting('test.team')::json ->> 'team_id'), 'Noor, the last member, leaves');
reset role;
select is((select count(*)::int from public.teams where id = (current_setting('test.team')::json ->> 'team_id')::uuid), 0,
  'the last member leaving deletes the team');
select is((select count(*)::int from public.team_invites where team_id = (current_setting('test.team')::json ->> 'team_id')::uuid), 0,
  'and its invites');

select * from finish();
rollback;
