-- Sending to a whole team (#84, Stage 9b). Run with `supabase test db`.
-- Browsers are simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   users  d01 Ali's account (sends)
--          d02 Noor's account (on the team)
--          d03 Kai's account (not on it)

begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

select has_table('public', 'team_sends', 'team_sends exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000d01', false),
  ('00000000-0000-4000-8000-000000000d02', false),
  ('00000000-0000-4000-8000-000000000d03', false);
update auth.users set email = 'fake-' || right(id::text, 4) || '@example.com', email_confirmed_at = now()
 where id::text like '00000000-0000-4000-8000-000000000d0%';
insert into public.profiles (user_id, display_name) values
  ('00000000-0000-4000-8000-000000000d01', 'Ali (fake)'),
  ('00000000-0000-4000-8000-000000000d02', 'Noor (fake)'),
  ('00000000-0000-4000-8000-000000000d03', 'Kai (fake)');

create function pg_temp.as_user(p_id text) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', false)::text, true);
$$;

select pg_temp.as_user('00000000-0000-4000-8000-000000000d01');
set local role authenticated;
select set_config('test.team', (select row_to_json(r)::text from public.create_team('Design (fake)') r), true);
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000d02');
set local role authenticated;
select public.join_team(current_setting('test.team')::json ->> 'token');
reset role;

select results_eq($$select team_name, member_count from public.account_teams('00000000-0000-4000-8000-000000000d01')$$,
  $$values ('Design (fake)'::text, 2)$$, 'account_teams lists the account''s teams and their size');
select pg_temp.as_user('00000000-0000-4000-8000-000000000d02');
set local role authenticated;
select throws_ok($$select * from public.team_sends$$, '42501', null, 'the table is server-only');
reset role;

select set_config('test.s', (select row_to_json(r)::text
  from public.start_sharing('fake-team-send', 'demo-app', p_host_user => '00000000-0000-4000-8000-000000000d01') r), true);

select is(public.send_to_team('00000000-0000-4000-8000-000000000d03', (current_setting('test.team')::json ->> 'team_id')::uuid,
  current_setting('test.s')::json ->> 'token'), null, 'someone not on the team cannot send to it');
select isnt(public.send_to_team('00000000-0000-4000-8000-000000000d01', (current_setting('test.team')::json ->> 'team_id')::uuid,
  current_setting('test.s')::json ->> 'token'), null, 'Ali sends the session to the whole team');
select isnt(public.send_to_team('00000000-0000-4000-8000-000000000d01', (current_setting('test.team')::json ->> 'team_id')::uuid,
  current_setting('test.s')::json ->> 'token'), null, 'sending again works');
select is((select count(*)::int from public.team_sends where team_id = (current_setting('test.team')::json ->> 'team_id')::uuid), 1,
  'and adds no row');

select pg_temp.as_user('00000000-0000-4000-8000-000000000d02');
set local role authenticated;
select results_eq($$select kind, sender_name, project, team_name from public.sent_to_me()$$,
  $$values ('session'::text, 'Ali (fake)'::text, 'demo-app'::text, 'Design (fake)'::text)$$,
  'Noor sees it on her home page, with the team''s name');
select results_eq(format('select kind, sender_name from public.team_sends_for(%L)', current_setting('test.team')::json ->> 'team_id'),
  $$values ('session'::text, 'Ali (fake)'::text)$$, 'and on the team''s page');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000d01');
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 0, 'the sender doesn''t get their own team send');
select is((select count(*)::int from public.team_sends_for((current_setting('test.team')::json ->> 'team_id')::uuid)), 1,
  'but sees it on the team''s page');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000d03');
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 0, 'Kai, not on the team, sees nothing');
select throws_ok(format('select * from public.team_sends_for(%L)', current_setting('test.team')::json ->> 'team_id'), 'P0002', null,
  'and cannot list the team''s sends');
reset role;

-- Sent to Noor by name too: one card, the personal one.
select public.send_to_teammate('00000000-0000-4000-8000-000000000d01', '00000000-0000-4000-8000-000000000d02',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.s')::json ->> 'token');
select pg_temp.as_user('00000000-0000-4000-8000-000000000d02');
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 1, 'a link sent both ways shows once');
select is((select team_name from public.sent_to_me()), null, 'as the send to Noor by name');
reset role;

-- A stop takes it away; deleting the team takes its sends.
select public.stop_sharing('fake-team-send');
select pg_temp.as_user('00000000-0000-4000-8000-000000000d02');
set local role authenticated;
select is((select count(*)::int from public.sent_to_me()), 0, 'a stop takes it off the home page');
select is((select count(*)::int from public.team_sends_for((current_setting('test.team')::json ->> 'team_id')::uuid)), 0,
  'and off the team''s page');
reset role;
select is(public.send_to_team('00000000-0000-4000-8000-000000000d01', (current_setting('test.team')::json ->> 'team_id')::uuid,
  current_setting('test.s')::json ->> 'token'), null, 'a revoked link cannot be sent');
select pg_temp.as_user('00000000-0000-4000-8000-000000000d01');
set local role authenticated;
select public.delete_team((current_setting('test.team')::json ->> 'team_id')::uuid);
reset role;
select is((select count(*)::int from public.team_sends where team_id = (current_setting('test.team')::json ->> 'team_id')::uuid), 0,
  'deleting the team takes its sends');

select * from finish();
rollback;
