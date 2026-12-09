-- Ending sessions whose host vanished (#43). Run with `supabase test db`.
--
-- A crash runs no SessionEnd hook, so end_idle_sessions ends a live session
-- whose host's plugin has written nothing for the given time; pg_cron runs
-- it every 5 minutes with 60 minutes. Times are moved back by hand (as the
-- test's superuser) to fake idleness. All data is fake.
--
-- Fake Claude sessions:
--   fake-idle-session    shared 2 h ago, last step 2 h ago: ended
--   fake-busy-session    shared 2 h ago, a step finished 5 min ago: kept
--   fake-asked-session   shared 2 h ago, a decision created 5 min ago: kept
--   fake-stopped-session stopped 2 h ago: left alone

begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

select has_function('public', 'end_idle_sessions', array['interval'], 'end_idle_sessions exists');
select has_function('public', 'session_last_seen', array['uuid'], 'session_last_seen exists');

-- ---------------------------------------------------------------------------
-- Browsers can't call either function
-- ---------------------------------------------------------------------------

select ok(not has_function_privilege('anon', 'public.end_idle_sessions(interval)', 'execute'),
  'anon cannot call end_idle_sessions');
select ok(not has_function_privilege('authenticated', 'public.end_idle_sessions(interval)', 'execute'),
  'a signed-in browser cannot call end_idle_sessions');
select ok(not has_function_privilege('anon', 'public.session_last_seen(uuid)', 'execute'),
  'anon cannot call session_last_seen');
select ok(not has_function_privilege('authenticated', 'public.session_last_seen(uuid)', 'execute'),
  'a signed-in browser cannot call session_last_seen');

-- ---------------------------------------------------------------------------
-- The schedule
-- ---------------------------------------------------------------------------

select is((select schedule from cron.job where jobname = 'end-idle-sessions'), '*/5 * * * *',
  'pg_cron runs it every 5 minutes');
select matches((select command from cron.job where jobname = 'end-idle-sessions'),
  'end_idle_sessions\(interval ''60 minutes''\)', 'with 60 minutes (Ali, Dec 9)');

-- ---------------------------------------------------------------------------
-- Fake sessions, then their times moved back
-- ---------------------------------------------------------------------------

-- Other live sessions on a dev database would be counted too: end them in
-- this transaction (rolled back at the end).
update public.sessions set status = 'ended', ended_at = now() where status = 'live';

set local role service_role;
select set_config('test.idle', (select session_id::text from public.start_sharing('fake-idle-session', 'demo-app')), true);
select set_config('test.busy', (select session_id::text from public.start_sharing('fake-busy-session', 'demo-app')), true);
select set_config('test.asked', (select session_id::text from public.start_sharing('fake-asked-session', 'demo-app')), true);
select set_config('test.stopped', (select session_id::text from public.start_sharing('fake-stopped-session', 'demo-app')), true);
select public.stop_sharing('fake-stopped-session');
select public.record_step('fake-idle-session', 'PreToolUse', null, 'Reading `src/fake.ts`', null, 'toolu_fake_idle', 'Read');
select public.record_step('fake-busy-session', 'PreToolUse', null, 'Running `npm test`', null, 'toolu_fake_busy', 'Bash');
select public.create_decision('fake-asked-session', 'One-step or two-step sign-up?');
reset role;

create temporary table fake_sessions on commit drop as
  select id from public.sessions where claude_session_id like 'fake-%-session';
update public.sessions set created_at = now() - interval '2 hours' where id in (select id from fake_sessions);
update public.links set created_at = now() - interval '2 hours' where session_id in (select id from fake_sessions);
update public.steps set started_at = now() - interval '2 hours' where session_id in (select id from fake_sessions);
update public.steps set finished_at = now() - interval '5 minutes'
 where session_id = current_setting('test.busy')::uuid;
update public.decisions set created_at = now() - interval '5 minutes' where session_id in (select id from fake_sessions);
update public.sessions set ended_at = now() - interval '2 hours' where id = current_setting('test.stopped')::uuid;
select set_config('test.stopped_at',
  (select ended_at::text from public.sessions where id = current_setting('test.stopped')::uuid), true);

set local role service_role;

select ok(public.session_last_seen(current_setting('test.idle')::uuid) < now() - interval '119 minutes',
  'last seen: the oldest session, link and step are all 2 h old');
select ok(public.session_last_seen(current_setting('test.busy')::uuid) > now() - interval '6 minutes',
  'last seen: a step that finished 5 min ago counts');
select ok(public.session_last_seen(current_setting('test.asked')::uuid) > now() - interval '6 minutes',
  'last seen: a decision created 5 min ago counts');

-- ---------------------------------------------------------------------------
-- Ending idle sessions
-- ---------------------------------------------------------------------------

select throws_ok($$select public.end_idle_sessions(interval '0 minutes')$$, '22023', null,
  'an idle time under a minute is refused');

select is(public.end_idle_sessions(interval '60 minutes'), 1, 'one session is ended');
select is((select status from public.sessions where id = current_setting('test.idle')::uuid), 'ended',
  'the idle session is ended');
select is((select count(*)::integer from public.links
            where session_id = current_setting('test.idle')::uuid and revoked_at is null), 0,
  'and its links are revoked');
select is((select array_agg(status order by claude_session_id) from public.sessions
            where claude_session_id in ('fake-busy-session', 'fake-asked-session')),
  array['live', 'live'], 'sessions with recent steps or decisions stay live');
select is((select ended_at::text from public.sessions where id = current_setting('test.stopped')::uuid),
  current_setting('test.stopped_at'), 'an already-ended session is left as it was');

select is(public.end_idle_sessions(interval '60 minutes'), 0, 'running it again ends nothing more');

-- Shared again after being ended: a new link, so it's seen now.
select ok((select not reused from public.start_sharing('fake-idle-session', 'demo-app')),
  'the host can share the session again');
select is(public.end_idle_sessions(interval '60 minutes'), 0, 'a session shared again just now stays live');

select * from finish();
rollback;
