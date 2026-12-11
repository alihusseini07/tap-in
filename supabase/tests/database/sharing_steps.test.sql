-- Every start and stop of sharing is a `sharing` step (#79). Run with
-- `supabase test db`.
--
-- start_sharing adds "The host started sharing" when it creates a session or
-- revives an ended one; stop_sharing adds "The host stopped sharing" when it
-- ends a live one, and end_idle_sessions' stop says why. The text is the
-- server's own, never the laptop's. All data is fake.
--
-- Fake Claude sessions:
--   fake-sharing-session  shared, shared again (reused), stopped, stopped
--                         again, shared again
--   fake-quiet-session    shared, then ended for being idle

begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

select has_function('public', 'stop_sharing', array['text', 'boolean'], 'stop_sharing takes whether the stop is an idle end');
select hasnt_function('public', 'stop_sharing', array['text'], 'the one-argument stop_sharing is gone, so calls stay unambiguous');
select is(
  (select count(*)::int from pg_proc where proname = 'start_sharing' and pronamespace = 'public'::regnamespace),
  1,
  'one start_sharing only: #79''s start step is on #59''s four-argument version, not an overload'
);
select ok(not has_function_privilege('anon', 'public.stop_sharing(text, boolean)', 'execute'),
  'anon cannot call stop_sharing');
select ok(not has_function_privilege('authenticated', 'public.stop_sharing(text, boolean)', 'execute'),
  'a signed-in browser cannot call stop_sharing');

-- Sharing steps of the fake session, oldest first, as "summary|status".
create function pg_temp.sharing_steps(p_claude_session_id text) returns text[]
language sql as $$
  select coalesce(array_agg(st.summary || '|' || coalesce(st.status, 'null') order by st.id), '{}')
    from public.steps st join public.sessions s on s.id = st.session_id
   where s.claude_session_id = p_claude_session_id and st.kind = 'sharing'
$$;

set local role service_role;

-- ---------------------------------------------------------------------------
-- Starting
-- ---------------------------------------------------------------------------

select set_config('test.sid', (select session_id::text from public.start_sharing('fake-sharing-session', 'demo-app')), true);

select is(pg_temp.sharing_steps('fake-sharing-session'), array['The host started sharing|null'],
  'first start: one start step');
select is(
  (select row(st.started_at = s.created_at, st.tool_use_id, st.tool_name, st.content, st.prompt_id)::text
     from public.steps st join public.sessions s on s.id = st.session_id
    where s.id = current_setting('test.sid')::uuid and st.kind = 'sharing'),
  row(true, null::text, null::text, null::text, null::text)::text,
  'first start: the step is at the session''s start time, with nothing else set'
);

select public.start_sharing('fake-sharing-session', 'demo-app');
select is(pg_temp.sharing_steps('fake-sharing-session'), array['The host started sharing|null'],
  'a start that reuses the live link adds no step');

-- A real step between, so the order shows.
select public.record_step('fake-sharing-session', 'PreToolUse', null, 'Reading `src/fake.ts`', null, 'toolu_fake_sharing', 'Read');

-- ---------------------------------------------------------------------------
-- Stopping
-- ---------------------------------------------------------------------------

select is(public.stop_sharing('fake-sharing-session'), 1, 'stop: revokes the one link');
select is(pg_temp.sharing_steps('fake-sharing-session'),
  array['The host started sharing|null', 'The host stopped sharing|null'],
  'stop: adds a stop step');
select is(
  (select kind from public.steps where session_id = current_setting('test.sid')::uuid order by id desc limit 1),
  'sharing',
  'stop: the stop step is the session''s last'
);

select public.stop_sharing('fake-sharing-session');
select is(pg_temp.sharing_steps('fake-sharing-session'),
  array['The host started sharing|null', 'The host stopped sharing|null'],
  'stopping an ended session adds no step');

select is(public.stop_sharing('fake-unknown-sharing-session'), 0, 'stopping an unknown session changes nothing');

-- ---------------------------------------------------------------------------
-- Sharing again
-- ---------------------------------------------------------------------------

select public.start_sharing('fake-sharing-session', 'demo-app');
select is(pg_temp.sharing_steps('fake-sharing-session'),
  array['The host started sharing|null', 'The host stopped sharing|null', 'The host started sharing|null'],
  'shared again: a second start step, after the stop');
select is(
  (select count(*)::int from public.steps where session_id = current_setting('test.sid')::uuid),
  4,
  'shared again: the earlier steps are kept'
);

-- ---------------------------------------------------------------------------
-- An idle end says why
-- ---------------------------------------------------------------------------

-- Other live sessions on a dev database would be ended too: end them in this
-- transaction (rolled back at the end).
reset role;
update public.sessions set status = 'ended', ended_at = now()
 where status = 'live' and claude_session_id <> 'fake-quiet-session';
set local role service_role;

select public.start_sharing('fake-quiet-session', 'demo-app');
reset role;
update public.sessions set created_at = now() - interval '2 hours' where claude_session_id = 'fake-quiet-session';
update public.links set created_at = now() - interval '2 hours'
 where session_id = (select id from public.sessions where claude_session_id = 'fake-quiet-session');
update public.steps set started_at = now() - interval '2 hours'
 where session_id = (select id from public.sessions where claude_session_id = 'fake-quiet-session');
set local role service_role;

select is(public.end_idle_sessions(interval '60 minutes'), 1, 'idle: the quiet session is ended');
select is(pg_temp.sharing_steps('fake-quiet-session'),
  array['The host started sharing|null', 'Sharing ended: no activity for an hour|null'],
  'idle: its stop step says why');

-- ---------------------------------------------------------------------------
-- Only the server writes them
-- ---------------------------------------------------------------------------

reset role;
insert into auth.users (id, is_anonymous) values ('00000000-0000-4000-8000-0000000079a1', true);
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-0000000079a1", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok(
  format($$insert into public.steps (session_id, kind, summary) values (%L, 'sharing', 'The host started sharing')$$,
    current_setting('test.sid')),
  '42501', null, 'a browser cannot add a sharing step');
reset role;

-- ---------------------------------------------------------------------------
-- The kind
-- ---------------------------------------------------------------------------

select lives_ok(
  format($$insert into public.steps (session_id, kind, summary) values (%L, 'sharing', 'fake')$$, current_setting('test.sid')),
  'steps accept the sharing kind');

select * from finish();
rollback;
