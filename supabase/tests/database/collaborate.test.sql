-- start_sharing and stop_sharing (#4). Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. Tokens from one call are kept in custom
-- settings (test.*) so later checks can compare them. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-collab-session (shared, stopped, shared again),
--                    fake-unknown-session (never shared)
--   users            kai (joins with the /s/ link), lena (joins with a /d/ link)

begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

select has_function('public', 'start_sharing', array['text', 'text', 'jsonb', 'uuid'], 'start_sharing exists (with the skills, #78, and the host, #59)');
select has_function('public', 'stop_sharing', array['text', 'boolean'], 'stop_sharing exists (#79: and whether it''s an idle end)');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000cc01', true),  -- kai
  ('00000000-0000-4000-8000-00000000cc02', true);  -- lena

-- ---------------------------------------------------------------------------
-- Browsers can't call either function
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.start_sharing('fake-collab-session', 'x')$$,
  '42501', null, 'anon cannot call start_sharing');
select throws_ok($$select public.stop_sharing('fake-collab-session')$$,
  '42501', null, 'anon cannot call stop_sharing');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000cc01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select * from public.start_sharing('fake-collab-session', 'x')$$,
  '42501', null, 'a signed-in browser cannot call start_sharing');
select throws_ok($$select public.stop_sharing('fake-collab-session')$$,
  '42501', null, 'a signed-in browser cannot call stop_sharing');
reset role;

-- ---------------------------------------------------------------------------
-- First start: a new session and one /s/ link
-- ---------------------------------------------------------------------------

set local role service_role;

select throws_ok($$select * from public.start_sharing('  ', 'demo-app')$$,
  '22023', null, 'start_sharing refuses a blank session id');

select set_config('test.first', (select row_to_json(r)::text
  from public.start_sharing('fake-collab-session', 'demo-app') r), true);

select is((current_setting('test.first')::json->>'reused')::boolean, false,
  'first start: makes a new link');
select matches(current_setting('test.first')::json->>'token', '^[A-Za-z0-9_-]{22}$',
  'first start: returns a 22-character URL-safe token');
select is(
  (select row(status, project, ended_at is null)::text from public.sessions
    where claude_session_id = 'fake-collab-session'),
  row('live', 'demo-app', true)::text,
  'first start: the session is live, with its project'
);
select is(
  (select id from public.sessions where claude_session_id = 'fake-collab-session'),
  (current_setting('test.first')::json->>'session_id')::uuid,
  'first start: returns the session''s id'
);
select is(
  (select count(*)::int from public.links l join public.sessions s on s.id = l.session_id
    where s.claude_session_id = 'fake-collab-session'),
  1,
  'first start: exactly one link'
);
select is(
  (select decision_id from public.links where token = current_setting('test.first')::json->>'token'),
  null,
  'first start: the link is session-wide (no decision)'
);

-- ---------------------------------------------------------------------------
-- Start again while live: same link, nothing new
-- ---------------------------------------------------------------------------

select set_config('test.again', (select row_to_json(r)::text
  from public.start_sharing('fake-collab-session', 'demo-app') r), true);

select is(current_setting('test.again')::json->>'token', current_setting('test.first')::json->>'token',
  'start while live: returns the same token');
select is((current_setting('test.again')::json->>'reused')::boolean, true,
  'start while live: says it reused the link');
select is(
  (select count(*)::int from public.links l join public.sessions s on s.id = l.session_id
    where s.claude_session_id = 'fake-collab-session'),
  1,
  'start while live: still exactly one link'
);
select is((select count(*)::int from public.sessions where claude_session_id = 'fake-collab-session'), 1,
  'start while live: still one session');

-- A decision with its own /d/ link, as ask_teammate (#8) will make.
insert into public.decisions (id, session_id, source, question, status)
values ('00000000-0000-4000-8000-0000000dcc01',
        (current_setting('test.first')::json->>'session_id')::uuid,
        'claude', 'A fake decision', 'open');
insert into public.links (token, session_id, decision_id)
values ('fake-collab-decision-token',
        (current_setting('test.first')::json->>'session_id')::uuid,
        '00000000-0000-4000-8000-0000000dcc01');

reset role;

-- Kai joins with the /s/ link, Lena with the /d/ link.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000cc01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select lives_ok(format('select * from public.join_session(%L, %L)',
  current_setting('test.first')::json->>'token', 'Kai'), 'kai joins with the /s/ link');
select isnt_empty('select id from public.sessions', 'kai sees the session while it is shared');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000cc02", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select lives_ok($$select * from public.join_session('fake-collab-decision-token', 'Lena')$$,
  'lena joins with the /d/ link');
reset role;

-- ---------------------------------------------------------------------------
-- Stop: every link revoked, session ended
-- ---------------------------------------------------------------------------

set local role service_role;

select is(public.stop_sharing('fake-collab-session'), 2, 'stop: revokes both the /s/ and the /d/ link');
select is(
  (select count(*)::int from public.links l join public.sessions s on s.id = l.session_id
    where s.claude_session_id = 'fake-collab-session' and l.revoked_at is null),
  0,
  'stop: no live links left'
);
select is(
  (select row(status, ended_at is not null)::text from public.sessions
    where claude_session_id = 'fake-collab-session'),
  row('ended', true)::text,
  'stop: the session is ended'
);
select is(public.stop_sharing('fake-collab-session'), 0, 'stop again: nothing left to revoke');
select is(public.stop_sharing('fake-unknown-session'), 0, 'stop on an unknown session: 0, no error');
select is((select count(*)::int from public.sessions where claude_session_id = 'fake-unknown-session'), 0,
  'stop on an unknown session: creates nothing');

reset role;

-- After stop, viewers from either link are cut off: no reads, steers or answers.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000cc01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select is_empty('select id from public.sessions', 'after stop: kai (/s/) sees no session');
select throws_ok(format('select public.send_steer(%L, %L)',
  current_setting('test.first')::json->>'session_id', 'A fake steer'),
  'P0002', null, 'after stop: kai cannot steer');
select throws_ok(format('select * from public.join_session(%L)', current_setting('test.first')::json->>'token'),
  'P0002', null, 'after stop: the old /s/ link no longer joins');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000cc02", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select is_empty('select id from public.decisions', 'after stop: lena (/d/) sees no decision');
select throws_ok($$select public.answer_decision('00000000-0000-4000-8000-0000000dcc01', 'approve')$$,
  'P0002', null, 'after stop: lena cannot answer');
reset role;

-- ---------------------------------------------------------------------------
-- Start after stop: same session, live again, with a new link
-- ---------------------------------------------------------------------------

set local role service_role;

select set_config('test.restart', (select row_to_json(r)::text
  from public.start_sharing('fake-collab-session', null) r), true);

select isnt(current_setting('test.restart')::json->>'token', current_setting('test.first')::json->>'token',
  'restart: a new token');
select is((current_setting('test.restart')::json->>'reused')::boolean, false,
  'restart: says it made a new link');
select is(current_setting('test.restart')::json->>'session_id', current_setting('test.first')::json->>'session_id',
  'restart: the same session');
select is(
  (select row(status, ended_at is null, project)::text from public.sessions
    where claude_session_id = 'fake-collab-session'),
  row('live', true, 'demo-app')::text,
  'restart: live again, ended_at cleared, project kept'
);
select is(
  (select array_agg(token order by token) from public.links l join public.sessions s on s.id = l.session_id
    where s.claude_session_id = 'fake-collab-session' and l.revoked_at is null),
  array[current_setting('test.restart')::json->>'token'],
  'restart: only the new link is live; the old ones stay revoked'
);

reset role;

select * from finish();
rollback;
