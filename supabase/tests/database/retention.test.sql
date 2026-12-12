-- Deleting ended sessions after 7 days (#101). Run with `supabase test db`.
--
-- delete_ended_sessions deletes every session that stopped sharing more than
-- the given time ago, and everything in it, by cascade; pg_cron runs it daily
-- with 7 days. Times are moved back by hand (as the test's superuser) to fake
-- age. All data is fake.
--
-- Fake Claude sessions:
--   fake-old-stop      stopped 8 days ago, with a row in every table: deleted
--   fake-recent-stop   stopped 6 days ago: kept
--   fake-old-live      shared 60 days ago, still live: kept
--   fake-restopped     first shared 60 days ago, stopped yesterday: kept
--   fake-reshared      stopped 8 days ago, then shared again: kept
--
-- Fake ids:
--   users  e01 the host's account, e02 a teammate's account

begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

select has_function('public', 'delete_ended_sessions', array['interval'], 'delete_ended_sessions exists');

-- ---------------------------------------------------------------------------
-- Browsers can't call it
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('anon', 'public.delete_ended_sessions(interval)', 'execute'),
  'anon cannot call delete_ended_sessions');
select ok(not has_function_privilege('authenticated', 'public.delete_ended_sessions(interval)', 'execute'),
  'a signed-in browser cannot call delete_ended_sessions');

-- ---------------------------------------------------------------------------
-- The schedule: daily, with the 7 days (Ali, Dec 12)
-- ---------------------------------------------------------------------------

select is((select schedule from cron.job where jobname = 'delete-ended-sessions'), '0 4 * * *',
  'pg_cron runs it daily at 04:00 UTC');
select matches((select command from cron.job where jobname = 'delete-ended-sessions'),
  'delete_ended_sessions\(interval ''7 days''\)', 'with 7 days (Ali, Dec 12)');

-- ---------------------------------------------------------------------------
-- The guard: a typo can't delete every ended session
-- ---------------------------------------------------------------------------

set local role service_role;
select throws_ok($$select public.delete_ended_sessions(null)$$, '22023', null, 'no time is refused');
select throws_ok($$select public.delete_ended_sessions(interval '0')$$, '22023', null, 'no wait is refused');
select throws_ok($$select public.delete_ended_sessions(interval '23 hours')$$, '22023', null, 'under a day is refused');
reset role;

-- ---------------------------------------------------------------------------
-- Fake sessions
-- ---------------------------------------------------------------------------

-- Other ended sessions on a dev database would be counted too: move them
-- out of reach in this transaction (rolled back at the end).
update public.sessions set ended_at = now() where status = 'ended';

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000e01', false),
  ('00000000-0000-4000-8000-000000000e02', false);
insert into public.teams (id, name, owner_id) values
  ('00000000-0000-4000-8000-000000000e11', 'Design (fake)', '00000000-0000-4000-8000-000000000e01');

set local role service_role;
select set_config('test.old', (select row_to_json(r)::text from public.start_sharing('fake-old-stop', 'demo-app') r), true);
select set_config('test.recent', (select session_id::text from public.start_sharing('fake-recent-stop', 'demo-app')), true);
select set_config('test.live', (select session_id::text from public.start_sharing('fake-old-live', 'demo-app')), true);
select set_config('test.restopped', (select session_id::text from public.start_sharing('fake-restopped', 'demo-app')), true);
select set_config('test.reshared', (select session_id::text from public.start_sharing('fake-reshared', 'demo-app')), true);
select public.record_step('fake-old-stop', 'PreToolUse', null, 'Editing `src/fake.ts`', null, 'toolu_fake_old', 'Edit');
select set_config('test.decision', (select decision_id::text from public.create_decision('fake-old-stop', 'One-step or two-step sign-up?')), true);
reset role;

-- A row in every table that hangs off the old session.
insert into public.steers (session_id, body, author_name)
values ((current_setting('test.old')::json ->> 'session_id')::uuid, 'Fake note', 'Noor (fake)');
insert into public.viewers (session_id, user_id, link_token, display_name)
values ((current_setting('test.old')::json ->> 'session_id')::uuid, '00000000-0000-4000-8000-000000000e02',
        current_setting('test.old')::json ->> 'token', 'Noor (fake)');
insert into public.files (session_id, step_id, path)
values ((current_setting('test.old')::json ->> 'session_id')::uuid,
        (select id from public.steps where tool_use_id = 'toolu_fake_old'), 'src/fake.ts');
insert into public.file_texts (file_id, session_id, text)
values ((select id from public.files where path = 'src/fake.ts'
          and session_id = (current_setting('test.old')::json ->> 'session_id')::uuid),
        (current_setting('test.old')::json ->> 'session_id')::uuid, 'export const fake = 1;');
insert into public.sends (recipient, sender, link_token)
values ('00000000-0000-4000-8000-000000000e02', '00000000-0000-4000-8000-000000000e01',
        current_setting('test.old')::json ->> 'token');
insert into public.team_sends (team_id, sender, link_token)
values ('00000000-0000-4000-8000-000000000e11', '00000000-0000-4000-8000-000000000e01',
        current_setting('test.old')::json ->> 'token');

-- Stop them (the old session's file text goes at the stop, #100: put one
-- back afterwards, as if a stop had missed it), then move the times back.
set local role service_role;
select public.stop_sharing('fake-old-stop');
select public.stop_sharing('fake-recent-stop');
select public.stop_sharing('fake-restopped');
select public.stop_sharing('fake-reshared');
reset role;
insert into public.file_texts (file_id, session_id, text)
values ((select id from public.files where path = 'src/fake.ts'
          and session_id = (current_setting('test.old')::json ->> 'session_id')::uuid),
        (current_setting('test.old')::json ->> 'session_id')::uuid, 'export const fake = 1;');

update public.sessions set created_at = now() - interval '9 days', ended_at = now() - interval '8 days'
 where claude_session_id = 'fake-old-stop';
update public.sessions set created_at = now() - interval '7 days', ended_at = now() - interval '6 days'
 where claude_session_id = 'fake-recent-stop';
update public.sessions set created_at = now() - interval '60 days'
 where claude_session_id = 'fake-old-live';
update public.sessions set created_at = now() - interval '60 days', ended_at = now() - interval '1 day'
 where claude_session_id = 'fake-restopped';
update public.sessions set created_at = now() - interval '9 days', ended_at = now() - interval '8 days'
 where claude_session_id = 'fake-reshared';

-- fake-reshared: shared again before the job runs.
set local role service_role;
select public.start_sharing('fake-reshared', 'demo-app');
reset role;

-- Every table has the old session's rows before the job.
select is((select count(*)::int from public.steps where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid) > 0,
  true, 'before: the old session has steps');
select is((select count(*)::int from public.file_texts where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 1,
  'before: and a file text');

-- ---------------------------------------------------------------------------
-- The job
-- ---------------------------------------------------------------------------

set local role service_role;
select is(public.delete_ended_sessions(interval '7 days'), 1, 'it deletes one session, and says so');
select is(public.delete_ended_sessions(interval '7 days'), 0, 'running it again deletes nothing');
reset role;

-- The old session and everything in it are gone.
select is((select count(*)::int from public.sessions where claude_session_id = 'fake-old-stop'), 0,
  'the session stopped 8 days ago is gone');
select is((select count(*)::int from public.steps where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 0,
  'with its steps');
select is((select count(*)::int from public.decisions where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 0,
  'its decisions');
select is((select count(*)::int from public.steers where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 0,
  'its notes');
select is((select count(*)::int from public.links where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 0,
  'its links (the /d/ link too)');
select is((select count(*)::int from public.viewers where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 0,
  'its viewers');
select is((select count(*)::int from public.files where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 0,
  'its files');
select is((select count(*)::int from public.file_texts where session_id = (current_setting('test.old')::json ->> 'session_id')::uuid), 0,
  'its file texts');
select is((select count(*)::int from public.sends where link_token = current_setting('test.old')::json ->> 'token'), 0,
  'what was sent to a teammate');
select is((select count(*)::int from public.team_sends where link_token = current_setting('test.old')::json ->> 'token'), 0,
  'and to a team');
select is((select count(*)::int from public.teams where id = '00000000-0000-4000-8000-000000000e11'), 1,
  'the team itself stays');

-- The others stay.
select is((select count(*)::int from public.sessions where id = current_setting('test.recent')::uuid), 1,
  'a session stopped 6 days ago stays');
select is((select count(*)::int from public.steps where session_id = current_setting('test.recent')::uuid) > 0, true,
  'with its steps');
select is((select status from public.sessions where id = current_setting('test.live')::uuid), 'live',
  'a live session shared 60 days ago stays');
select is((select count(*)::int from public.sessions where id = current_setting('test.restopped')::uuid), 1,
  'a session first shared 60 days ago but stopped yesterday stays (the clock is the last stop)');
select is((select status from public.sessions where id = current_setting('test.reshared')::uuid), 'live',
  'a session stopped 8 days ago and shared again is live and stays');
select is((select count(*)::int from public.links where session_id = current_setting('test.reshared')::uuid and revoked_at is null), 1,
  'with its new link');

-- ---------------------------------------------------------------------------
-- Sharing the deleted session again starts fresh
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.fresh', (select row_to_json(r)::text from public.start_sharing('fake-old-stop', 'demo-app') r), true);
reset role;

select isnt((current_setting('test.fresh')::json ->> 'session_id')::uuid, (current_setting('test.old')::json ->> 'session_id')::uuid,
  'sharing the same Claude session again makes a new session');
select results_eq(
  format('select kind, summary from public.steps where session_id = %L order by id', current_setting('test.fresh')::json ->> 'session_id'),
  $$values ('sharing'::text, 'The host started sharing'::text)$$,
  'with only its start step, none of the old ones');
select is((select count(*)::int from public.decisions where session_id = (current_setting('test.fresh')::json ->> 'session_id')::uuid), 0,
  'and no old decisions');

select * from finish();
rollback;
