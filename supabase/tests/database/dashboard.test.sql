-- The dashboard (#60): my_sessions(), needs_me(), the inbox hints and their
-- policy. Run with `supabase test db`. Browsers are simulated as in
-- team_sends.test.sql. All data is fake.
--
-- Fake ids (users):
--   e01 Ali's account   hosts sessions A and B
--   e02 Noor's account  joined A; was sent B's brief and (with the team) B; hosts C
--   e03 Kai's account   on no team, no link
--   e04 an anonymous browser
--   e05 Sam's account   on the team, no link
--
-- Sessions: A (Ali's: open brief A1, answered A2, an approval, a question),
-- B (Ali's: open brief B1), C (Noor's: open brief C1), D (Ali's, Noor joined,
-- then stopped).

begin;
create extension if not exists pgtap with schema extensions;

select plan(46);

select has_function('public', 'my_sessions', array[]::text[], 'my_sessions exists');
select has_function('public', 'needs_me', array[]::text[], 'needs_me exists');
select ok(not has_function_privilege('anon', 'public.my_sessions()', 'execute'), 'anon cannot call my_sessions');
select ok(not has_function_privilege('anon', 'public.needs_me()', 'execute'), 'anon cannot call needs_me');
select ok(not has_function_privilege('authenticated', 'public.notify_inbox(uuid)', 'execute'),
  'browsers cannot call notify_inbox');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000e01', false),
  ('00000000-0000-4000-8000-000000000e02', false),
  ('00000000-0000-4000-8000-000000000e03', false),
  ('00000000-0000-4000-8000-000000000e04', true),
  ('00000000-0000-4000-8000-000000000e05', false);
update auth.users set email = 'fake-' || right(id::text, 4) || '@example.com', email_confirmed_at = now()
 where id::text like '00000000-0000-4000-8000-000000000e0%' and not is_anonymous;
insert into public.profiles (user_id, display_name) values
  ('00000000-0000-4000-8000-000000000e01', 'Ali (fake)'),
  ('00000000-0000-4000-8000-000000000e02', 'Noor (fake)'),
  ('00000000-0000-4000-8000-000000000e03', 'Kai (fake)'),
  ('00000000-0000-4000-8000-000000000e05', 'Sam (fake)');

create function pg_temp.as_user(p_id text, p_anonymous boolean default false) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- `inbox:<user>` hints queued, or null without Realtime (CI's database-only stack).
create function pg_temp.hints(p_user text) returns integer
language plpgsql as $$
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is null then
    return null;
  end if;
  return (select count(*) from realtime.messages m
           where m.topic = 'inbox:' || p_user and m.event = 'sent' and m.private and m.extension = 'broadcast');
end;
$$;
create function pg_temp.hints_are(p_user text, p_expected integer, p_description text)
returns text language plpgsql as $$
declare
  v integer := pg_temp.hints(p_user);
begin
  if v is null then
    return skip('Realtime is not running (database only): ' || p_description, 1);
  end if;
  return is(v, p_expected, p_description);
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- The team: Ali, Noor and Sam.
select pg_temp.as_user('00000000-0000-4000-8000-000000000e01');
set local role authenticated;
select set_config('test.team', (select row_to_json(r)::text from public.create_team('Design (fake)') r), true);
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select public.join_team(current_setting('test.team')::json ->> 'token');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000e05');
set local role authenticated;
select public.join_team(current_setting('test.team')::json ->> 'token');
reset role;

-- The sessions, as the Edge Function makes them.
select set_config('test.a', (select row_to_json(r)::text
  from public.start_sharing('fake-dash-a', 'app-a', p_host_user => '00000000-0000-4000-8000-000000000e01') r), true);
select set_config('test.b', (select row_to_json(r)::text
  from public.start_sharing('fake-dash-b', 'app-b', p_host_user => '00000000-0000-4000-8000-000000000e01') r), true);
select set_config('test.c', (select row_to_json(r)::text
  from public.start_sharing('fake-dash-c', 'app-c', p_host_user => '00000000-0000-4000-8000-000000000e02') r), true);
select set_config('test.d', (select row_to_json(r)::text
  from public.start_sharing('fake-dash-d', 'app-d', p_host_user => '00000000-0000-4000-8000-000000000e01') r), true);

select set_config('test.a1', (select row_to_json(r)::text from public.create_decision('fake-dash-a', 'Fake: one page or a wizard?') r), true);
select set_config('test.a2', (select row_to_json(r)::text from public.create_decision('fake-dash-a', 'Fake: already answered?') r), true);
update public.decisions set status = 'answered', answer = 'approve'
 where id = (current_setting('test.a2')::json ->> 'decision_id')::uuid;
select public.create_approval('fake-dash-a', 'fake-tool-1', 'Run `npm test`?');
select public.create_questions('fake-dash-a', 'fake-call-1',
  '[{"question": "Fake: which colour?", "options": [{"label": "Blue"}, {"label": "Green"}]}]'::jsonb);
select set_config('test.b1', (select row_to_json(r)::text from public.create_decision('fake-dash-b', 'Fake: which table?') r), true);
select set_config('test.c1', (select row_to_json(r)::text from public.create_decision('fake-dash-c', 'Fake: Noor''s own?') r), true);
-- Asked in that order, a second apart, so "oldest first" is testable.
update public.decisions set created_at = now() - interval '3 minutes'
 where id = (current_setting('test.a1')::json ->> 'decision_id')::uuid;
update public.decisions set created_at = now() - interval '2 minutes'
 where id = (current_setting('test.b1')::json ->> 'decision_id')::uuid;

-- Claude's steps in A: the latest main-agent tool step is what it's doing now.
insert into public.steps (session_id, kind, tool_name, summary, status) values
  ((current_setting('test.a')::json ->> 'session_id')::uuid, 'tool', 'Read', 'Reading `src/a.ts`', 'done'),
  ((current_setting('test.a')::json ->> 'session_id')::uuid, 'tool', 'Bash', 'Running `npm test`', 'running');
insert into public.steps (session_id, kind, tool_name, summary, status, agent_id) values
  ((current_setting('test.a')::json ->> 'session_id')::uuid, 'tool', 'Read', 'Reading `src/sub.ts`', 'running', 'agent_fake');
insert into public.steps (session_id, kind, summary) values
  ((current_setting('test.a')::json ->> 'session_id')::uuid, 'reply', 'Fake reply');

-- Noor joins A and D through their /s/ links; D then stops.
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select public.join_session(current_setting('test.a')::json ->> 'token', null);
select public.join_session(current_setting('test.d')::json ->> 'token', null);
reset role;
select public.stop_sharing('fake-dash-d');

-- Ali sends Noor B's brief by name, and B's /s/ link to the whole team.
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e02', 0, 'no hints before anything is sent');
select isnt(public.send_to_teammate('00000000-0000-4000-8000-000000000e01', '00000000-0000-4000-8000-000000000e02',
  (current_setting('test.team')::json ->> 'team_id')::uuid, current_setting('test.b1')::json ->> 'token'), null,
  'Ali sends Noor B''s brief');
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e02', 1, 'a send by name hints the recipient''s inbox');
select isnt(public.send_to_team('00000000-0000-4000-8000-000000000e01', (current_setting('test.team')::json ->> 'team_id')::uuid,
  current_setting('test.b')::json ->> 'token'), null, 'Ali sends session B to the team');
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e02', 2, 'a team send hints each member''s inbox');
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e05', 1, 'Sam''s too');
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e01', 0, 'but never the sender''s');
-- And A's brief to the team, so Sam (no link to A) has it to answer.
select public.send_to_team('00000000-0000-4000-8000-000000000e01', (current_setting('test.team')::json ->> 'team_id')::uuid,
  current_setting('test.a1')::json ->> 'token');

-- ---------------------------------------------------------------------------
-- Noor
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000e02');
set local role authenticated;

select results_eq(
  $$select project, host_name, is_host, joined, link_kind, sender_name, team_name from public.my_sessions() order by project$$,
  $$values ('app-a'::text, 'Ali (fake)'::text, false, true, 'session'::text, null::text, null::text),
           ('app-b', 'Ali (fake)', false, false, 'session', 'Ali (fake)', 'Design (fake)'),
           ('app-c', 'Noor (fake)', true, true, 'session', null, null)$$,
  'Noor''s sessions: the one she joined, the one sent to her team, her own; never the stopped one');
select is((select token from public.my_sessions() where project = 'app-a'), current_setting('test.a')::json ->> 'token',
  'a joined session opens with her own link');
select is((select token from public.my_sessions() where project = 'app-b'), current_setting('test.b')::json ->> 'token',
  'a sent session opens with the sent /s/ link, before the sent /d/ one');
select ok((select bool_and(last_active_at is not null and started_at is not null) from public.my_sessions()),
  'each has when it started and when the host was last active');
select results_eq($$select last_step_tool, last_step_summary, last_step_status from public.my_sessions() where project = 'app-a'$$,
  $$values ('Bash'::text, 'Running `npm test`'::text, 'running'::text)$$,
  'a joined session says what Claude is doing: its latest main-agent tool step (not a subagent''s, not a reply)');
select is((select last_step_summary from public.my_sessions() where project = 'app-b'), null,
  'a session not opened yet says nothing of its steps');

select results_eq(
  $$select question, link_kind, own_link, sender_name, team_name from public.needs_me()$$,
  $$values ('Fake: one page or a wizard?'::text, 'session'::text, false, null::text, null::text),
           ('Fake: which table?', 'decision', true, 'Ali (fake)', null)$$,
  'Needs you: the open brief in A, then the brief sent to her, oldest first; no answered brief, approval, question or her own');
select is((select token from public.needs_me() where question like '%wizard%'), current_setting('test.a')::json ->> 'token',
  'A''s brief opens through her /s/ link (with ?decision=)');
select is((select token from public.needs_me() where question like '%table%'), current_setting('test.b1')::json ->> 'token',
  'the sent brief opens through its /d/ link');
select is((select decision_id::text from public.needs_me() where question like '%wizard%'),
  current_setting('test.a1')::json ->> 'decision_id', 'with its decision id');

-- She opens B's brief: still one row for it, and B is joined now.
select public.join_session(current_setting('test.b1')::json ->> 'token', null);
select is((select count(*)::int from public.needs_me() where question like '%table%'), 1, 'joined and sent: listed once');
select results_eq($$select joined, link_kind from public.my_sessions() where project = 'app-b'$$,
  $$values (true, 'decision'::text)$$, 'B is joined, opening with the link she joined with');
reset role;

-- B's brief is answered by someone else: gone, and the recipient is hinted.
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select public.answer_decision((current_setting('test.b1')::json ->> 'decision_id')::uuid, 'approve', null);
reset role;
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e02', 4, 'closing a sent brief hints its recipients');
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e05', 2, 'not members it wasn''t sent to');
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select is((select count(*)::int from public.needs_me() where question like '%table%'), 0, 'an answered brief leaves Needs you');
reset role;

-- ---------------------------------------------------------------------------
-- Sam: on the team, no link
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000e05');
set local role authenticated;
select results_eq($$select project, joined, team_name from public.my_sessions() order by project$$,
  $$values ('app-a'::text, false, 'Design (fake)'::text), ('app-b', false, 'Design (fake)')$$,
  'Sam has the sessions sent to his team');
select is((select count(*)::int from public.my_sessions() where last_step_summary is not null), 0,
  'and none of their steps, since he joined neither');
select results_eq($$select question, link_kind, own_link, team_name from public.needs_me()$$,
  $$values ('Fake: one page or a wizard?'::text, 'decision'::text, true, 'Design (fake)'::text)$$,
  'and A''s brief, sent to his team, through its /d/ link');
reset role;

-- A team send of a decision closes for its members too.
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select public.answer_decision((current_setting('test.a1')::json ->> 'decision_id')::uuid, 'approve', null);
select is_empty('select * from public.needs_me()', 'Noor answered A''s brief: Needs you is empty');
reset role;
select pg_temp.hints_are('00000000-0000-4000-8000-000000000e05', 3, 'and Sam, who was sent it with the team, is hinted');

-- ---------------------------------------------------------------------------
-- Ali (the host), Kai (nothing), an anonymous browser
-- ---------------------------------------------------------------------------

select public.create_decision('fake-dash-a', 'Fake: a second question in A?');
select pg_temp.as_user('00000000-0000-4000-8000-000000000e01');
set local role authenticated;
select results_eq($$select project, is_host from public.my_sessions() order by project$$,
  $$values ('app-a'::text, true), ('app-b', true)$$, 'Ali has the two sessions he hosts (not Noor''s)');
select is_empty('select * from public.needs_me()', 'his own sessions'' briefs don''t need him');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000e03');
set local role authenticated;
select is_empty('select * from public.my_sessions()', 'Kai, with no link and no sends, has no sessions');
select is_empty('select * from public.needs_me()', 'and nothing needs him');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000e04', true);
set local role authenticated;
select throws_ok('select * from public.my_sessions()', '28000', null, 'an anonymous browser cannot call my_sessions');
select throws_ok('select * from public.needs_me()', '28000', null, 'nor needs_me');
reset role;

-- A stop takes everything away.
select public.stop_sharing('fake-dash-a');
select public.stop_sharing('fake-dash-b');
select pg_temp.as_user('00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select results_eq($$select project from public.my_sessions()$$, $$values ('app-c'::text)$$,
  'after the stops Noor has only her own live session');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000e05');
set local role authenticated;
select is_empty('select * from public.my_sessions()', 'and Sam has nothing');
reset role;

-- ---------------------------------------------------------------------------
-- The inbox policy on realtime.messages
-- ---------------------------------------------------------------------------

create function pg_temp.browser(p_user text, p_topic text, p_anonymous boolean default false) returns void
language sql as $$
  select pg_temp.as_user(p_user, p_anonymous);
  select set_config('realtime.topic', p_topic, true);
$$;
create function pg_temp.received() returns bigint language sql as $$
  select count(*) from realtime.messages where topic = current_setting('realtime.topic', true)
$$;
grant execute on all functions in schema pg_temp to authenticated;

insert into realtime.messages (topic, extension, private, event) values
  ('inbox:00000000-0000-4000-8000-000000000e02', 'broadcast', true, 'sent'),
  ('inbox:00000000-0000-4000-8000-000000000e02', 'presence', true, null),
  ('inbox:00000000-0000-4000-8000-000000000e04', 'broadcast', true, 'sent');

select ok((select count(*) from pg_policies where schemaname = 'realtime' and tablename = 'messages'
            and policyname = 'accounts receive their inbox hints') = 1, 'the inbox policy exists');

select pg_temp.browser('00000000-0000-4000-8000-000000000e02', 'inbox:00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select ok(pg_temp.received() >= 1, 'Noor receives broadcasts on her own inbox');
select is((select count(*)::int from realtime.messages
            where topic = current_setting('realtime.topic', true) and extension = 'presence'), 0,
  'but no presence on it');
select throws_ok(
  $$insert into realtime.messages (topic, extension, private) values ('inbox:00000000-0000-4000-8000-000000000e02', 'broadcast', true)$$,
  '42501', null, 'and cannot send on it');
reset role;

select pg_temp.browser('00000000-0000-4000-8000-000000000e05', 'inbox:00000000-0000-4000-8000-000000000e02');
set local role authenticated;
select is(pg_temp.received(), 0::bigint, 'Sam receives nothing on Noor''s inbox');
reset role;

select pg_temp.browser('00000000-0000-4000-8000-000000000e04', 'inbox:00000000-0000-4000-8000-000000000e04', true);
set local role authenticated;
select is(pg_temp.received(), 0::bigint, 'an anonymous browser has no inbox');
reset role;

select * from finish();
rollback;
