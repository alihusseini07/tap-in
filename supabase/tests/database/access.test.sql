-- Access rules for the Tap In schema (#3). Run with `supabase test db`.
--
-- Browsers are simulated by switching to the `authenticated` role (what an
-- anonymous sign-in gets) with fake JWT claims. The server is `service_role`
-- (the secret key, used only by the Edge Function). All data is fake.
--
-- Fake ids:
--   sessions  A = …a001, B = …b001
--   decisions DA (open, session A), DC (cancelled, session A), DB (session B)
--   users     maya (session link A), priya (decision link A),
--             eve (no link), omar (session link B)

begin;
create extension if not exists pgtap with schema extensions;

select plan(81);

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------

select has_table('public', 'sessions', 'sessions exists');
select has_table('public', 'steps', 'steps exists');
select has_table('public', 'decisions', 'decisions exists');
select has_table('public', 'steers', 'steers exists');
select has_table('public', 'links', 'links exists');
select has_table('public', 'viewers', 'viewers exists');

select is(
  (select count(*)::int from pg_class
    where relnamespace = 'public'::regnamespace
      and relname in ('sessions', 'steps', 'decisions', 'steers', 'links', 'viewers')
      and relrowsecurity),
  6,
  'RLS is on for all six tables'
);

select set_eq(
  $$select tablename::text from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public'$$,
  array['sessions', 'steps', 'decisions', 'steers'],
  'exactly the four watched tables are in supabase_realtime'
);

-- ---------------------------------------------------------------------------
-- Fixtures, written by the server (service_role)
-- ---------------------------------------------------------------------------

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000aa01', true),  -- maya
  ('00000000-0000-4000-8000-00000000aa02', true),  -- priya
  ('00000000-0000-4000-8000-00000000aa03', true),  -- eve
  ('00000000-0000-4000-8000-00000000aa04', true);  -- omar

set local role service_role;

insert into public.sessions (id, claude_session_id, title, host_name, project) values
  ('00000000-0000-4000-8000-00000000a001', 'fake-claude-session-a', 'Fake sign-up feature', 'Test Host', 'demo-app'),
  ('00000000-0000-4000-8000-00000000b001', 'fake-claude-session-b', 'Another fake session', 'Other Host', 'other-app');

insert into public.decisions (id, session_id, source, role, question, options, recommendation, brief, status) values
  ('00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-00000000a001', 'claude', 'designer',
   'One-step or two-step sign-up?',
   '[{"label": "One-step", "tradeoff": "Faster, longer form"}, {"label": "Two-step", "tradeoff": "Shorter screens, one more tap"}]',
   'One-step', '{"undo": "easy"}', 'open'),
  ('00000000-0000-4000-8000-0000000dc001', '00000000-0000-4000-8000-00000000a001', 'host', 'architect',
   'A cancelled fake decision', '[]', null, '{}', 'cancelled'),
  ('00000000-0000-4000-8000-0000000db001', '00000000-0000-4000-8000-00000000b001', 'claude', 'lead',
   'A decision in the other session', '[]', null, '{}', 'open');

insert into public.links (token, session_id, decision_id, revoked_at) values
  ('fake-session-token-a', '00000000-0000-4000-8000-00000000a001', null, null),
  ('fake-decision-token-a', '00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-0000000da001', null),
  ('fake-revoked-token-a', '00000000-0000-4000-8000-00000000a001', null, now()),
  ('fake-session-token-b', '00000000-0000-4000-8000-00000000b001', null, null);

insert into public.steps (session_id, kind, tool_use_id, tool_name, summary, status) values
  ('00000000-0000-4000-8000-00000000a001', 'prompt', null, null, 'Add a sign-up page', null),
  ('00000000-0000-4000-8000-00000000a001', 'tool', 'toolu_fake_1', 'Read', 'Reading src/signup.tsx', 'running'),
  ('00000000-0000-4000-8000-00000000b001', 'tool', 'toolu_fake_2', 'Bash', 'Running npm test', 'running');

insert into public.steers (session_id, body, author_name) values
  ('00000000-0000-4000-8000-00000000a001', 'Use the existing form styles', 'Fake Viewer'),
  ('00000000-0000-4000-8000-00000000b001', 'A steer in the other session', 'Fake Viewer');

-- The issue's "done when": a fake row inserted and read back.
select is(
  (select count(*)::int from public.steps where session_id = '00000000-0000-4000-8000-00000000a001'),
  2,
  'server reads back the steps it inserted'
);

update public.steps set status = 'done', finished_at = now(), duration_ms = 12
 where session_id = '00000000-0000-4000-8000-00000000a001' and tool_use_id = 'toolu_fake_1';

select is(
  (select status from public.steps where tool_use_id = 'toolu_fake_1'),
  'done',
  'server updates a running step to done by tool_use_id'
);

reset role;

-- Data-modifying statements can't sit inside an expression, so the token
-- check runs through a helper.
create function pg_temp.new_token() returns text language sql as $$
  insert into public.links (session_id) values ('00000000-0000-4000-8000-00000000a001') returning token
$$;
select matches(pg_temp.new_token(), '^[A-Za-z0-9_-]{22}$', 'a new link gets a random 22-character URL-safe token');

select throws_ok(
  $$insert into public.links (token, session_id, decision_id)
    values ('fake-mismatched', '00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-0000000da001')$$,
  '23503', null,
  'a decision link must point at a decision in the same session'
);

select throws_ok(
  $$insert into public.steps (session_id, kind, tool_use_id, tool_name, summary, status)
    values ('00000000-0000-4000-8000-00000000a001', 'tool', 'toolu_fake_1', 'Read', 'dup', 'running')$$,
  '23505', null,
  'a tool_use_id appears once per session'
);

-- answer is capped at 200 characters, so a longer label could never be picked.
select throws_ok(
  format($$insert into public.decisions (session_id, source, question, options)
           values ('00000000-0000-4000-8000-00000000a001', 'claude', 'Long label?', %L)$$,
         jsonb_build_array(jsonb_build_object('label', repeat('x', 201)))),
  '23514', null,
  'an option label over 200 characters is rejected'
);
select throws_ok(
  $$insert into public.decisions (session_id, source, question, options)
    values ('00000000-0000-4000-8000-00000000a001', 'claude', 'No label?', '[{"tradeoff": "none"}]')$$,
  '23514', null,
  'every option needs a label'
);

-- ---------------------------------------------------------------------------
-- The publishable key alone (anon role, not signed in)
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;

select throws_ok('select id from public.sessions', '42501', null, 'anon: cannot read sessions');
select throws_ok('select id from public.steps', '42501', null, 'anon: cannot read steps');
select throws_ok('select id from public.decisions', '42501', null, 'anon: cannot read decisions');
select throws_ok('select token from public.links', '42501', null, 'anon: cannot read links');
select throws_ok($$select * from public.join_session('fake-session-token-a', 'Anon')$$, '42501', null,
  'anon: cannot call join_session without signing in');
select throws_ok(
  $$select * from public.answer_decision('00000000-0000-4000-8000-0000000da001', 'One-step', null)$$,
  '42501', null, 'anon: cannot call answer_decision without signing in');
select throws_ok(
  $$select * from public.send_steer('00000000-0000-4000-8000-00000000a001', 'Hello')$$,
  '42501', null, 'anon: cannot call send_steer without signing in');

reset role;

-- ---------------------------------------------------------------------------
-- Eve: signed in anonymously, no link
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000aa03", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;

select is_empty('select id from public.sessions', 'no link: sees no sessions');
select is_empty('select id from public.steps', 'no link: sees no steps');
select is_empty('select id from public.decisions', 'no link: sees no decisions');
select is_empty('select id from public.steers', 'no link: sees no steers');
select is_empty('select user_id from public.viewers', 'no link: sees no viewers');
select throws_ok('select token from public.links', '42501', null, 'no link: cannot read links');

select throws_ok(
  $$insert into public.sessions (claude_session_id) values ('fake-intruder')$$,
  '42501', null, 'browser cannot insert sessions');
select throws_ok(
  $$insert into public.steps (session_id, kind, summary) values ('00000000-0000-4000-8000-00000000a001', 'notice', 'fake')$$,
  '42501', null, 'browser cannot insert steps');
select throws_ok(
  $$update public.decisions set answer = 'One-step' where id = '00000000-0000-4000-8000-0000000da001'$$,
  '42501', null, 'browser cannot update decisions directly');
select throws_ok(
  $$insert into public.steers (session_id, body, author_name) values ('00000000-0000-4000-8000-00000000a001', 'fake', 'Eve')$$,
  '42501', null, 'browser cannot insert steers directly');
select throws_ok(
  $$insert into public.viewers (user_id, session_id, display_name)
    values ('00000000-0000-4000-8000-00000000aa03', '00000000-0000-4000-8000-00000000a001', 'Eve')$$,
  '42501', null, 'browser cannot grant itself access');

select throws_ok($$select * from public.join_session('no-such-token', 'Eve')$$, 'P0002', null,
  'a wrong token joins nothing');
select throws_ok($$select * from public.join_session('fake-revoked-token-a', 'Eve')$$, 'P0002', null,
  'a revoked token joins nothing');
select throws_ok($$select * from public.join_session(null, 'Eve')$$, 'P0002', null,
  'a missing token joins nothing');
select throws_ok(
  $$select * from public.answer_decision('00000000-0000-4000-8000-0000000da001', 'One-step', null)$$,
  'P0002', null, 'no link: cannot answer a decision');
select throws_ok(
  $$select * from public.send_steer('00000000-0000-4000-8000-00000000a001', 'Let me in')$$,
  'P0002', null, 'no link: cannot steer');

reset role;

-- ---------------------------------------------------------------------------
-- Maya: joins with the session link for A
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000aa01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;

select results_eq(
  $$select session_id, decision_id from public.join_session('fake-session-token-a', 'Maya')$$,
  $$values ('00000000-0000-4000-8000-00000000a001'::uuid, null::uuid)$$,
  'a session link joins its session and names no decision'
);
select lives_ok($$select * from public.join_session('fake-session-token-a', 'Maya')$$,
  'joining twice is fine');
select lives_ok($$select * from public.join_session('fake-session-token-a', '  ')$$,
  'joining again without a name is fine');
select is((select display_name from public.viewers), 'Maya',
  'joining again without a name keeps the name');

select results_eq('select id from public.sessions',
  $$values ('00000000-0000-4000-8000-00000000a001'::uuid)$$,
  'session viewer: sees only its own session');
select is((select count(*)::int from public.steps), 2, 'session viewer: sees its session''s steps only');
select is((select count(*)::int from public.decisions), 2, 'session viewer: sees its session''s decisions only');
select is((select count(*)::int from public.steers), 1, 'session viewer: sees its session''s steers only');
select is((select count(*)::int from public.viewers), 1, 'session viewer: sees only its own viewer row');
select throws_ok('select claude_session_id from public.sessions', '42501', null,
  'session viewer: cannot read claude_session_id');
select lives_ok('select id, title, host_name, project, status, created_at, ended_at from public.sessions',
  'session viewer: can read the other session columns');
select throws_ok('select token from public.links', '42501', null, 'session viewer: cannot read links');

select results_eq(
  $$select status, answer, note, answered_by, delivered_at
      from public.answer_decision('00000000-0000-4000-8000-0000000da001', 'One-step', 'Looks good')$$,
  $$values ('answered'::text, 'One-step'::text, 'Looks good'::text, 'Maya'::text, null::timestamptz)$$,
  'answer_decision: records the answer, note and who answered'
);
select throws_ok(
  $$select * from public.answer_decision('00000000-0000-4000-8000-0000000da001', 'Two-step', null)$$,
  'P0001', null, 'answer_decision: an answered decision cannot be answered again');
select throws_ok(
  $$select * from public.answer_decision('00000000-0000-4000-8000-0000000dc001', 'approve', null)$$,
  'P0001', null, 'answer_decision: a cancelled decision cannot be answered');
select throws_ok(
  $$select * from public.answer_decision('00000000-0000-4000-8000-0000000db001', 'approve', null)$$,
  'P0002', null, 'answer_decision: a decision in another session cannot be answered');

select results_eq(
  $$select author_name, body from public.send_steer('00000000-0000-4000-8000-00000000a001', '  Keep the form on one screen  ')$$,
  $$values ('Maya'::text, 'Keep the form on one screen'::text)$$,
  'send_steer: posts a trimmed steer as the viewer');

reset role;

select results_eq(
  $$select question, options->0->>'label', answered_by_user
      from public.decisions where id = '00000000-0000-4000-8000-0000000da001'$$,
  $$values ('One-step or two-step sign-up?'::text, 'One-step'::text, '00000000-0000-4000-8000-00000000aa01'::uuid)$$,
  'answer_decision: leaves the brief alone and records the browser''s user id'
);

-- ---------------------------------------------------------------------------
-- Priya: joins with the decision link for DA (Ali, Dec 8: the whole session)
-- ---------------------------------------------------------------------------

-- The server falls back to Claude's recommendation (#19) after delivering
-- Maya's answer, so Priya can overturn it.
update public.decisions
   set status = 'provisional', answer = 'One-step', delivered_at = now()
 where id = '00000000-0000-4000-8000-0000000da001';

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000aa02", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;

select results_eq(
  $$select session_id, decision_id from public.join_session('fake-decision-token-a', '')$$,
  $$values ('00000000-0000-4000-8000-00000000a001'::uuid, '00000000-0000-4000-8000-0000000da001'::uuid)$$,
  'a decision link joins its session and names its decision'
);
select is((select count(*)::int from public.steps), 2, 'decision-link viewer: sees the session''s steps');
select is((select count(*)::int from public.decisions), 2, 'decision-link viewer: sees the session''s decisions');
select is((select count(*)::int from public.steers), 2, 'decision-link viewer: sees the session''s steers');
select is(
  (select display_name from public.viewers where user_id = '00000000-0000-4000-8000-00000000aa02'),
  'Guest', 'a blank name joins as Guest');

select throws_ok(
  $$select * from public.answer_decision('00000000-0000-4000-8000-0000000da001', 'Banana', null)$$,
  '22023', null, 'answer_decision: the answer must be an option, approve or reject');
select results_eq(
  $$select status, answer, answered_by, delivered_at
      from public.answer_decision('00000000-0000-4000-8000-0000000da001', 'Two-step', null)$$,
  $$values ('answered'::text, 'Two-step'::text, 'Guest'::text, null::timestamptz)$$,
  'answer_decision: overturns a provisional answer and clears delivered_at so it is sent again'
);

select lives_ok(
  $$select * from public.send_steer('00000000-0000-4000-8000-00000000a001', 'Can you show the mobile layout?')$$,
  'send_steer: a decision-link viewer can steer');
select throws_ok(
  $$select * from public.send_steer('00000000-0000-4000-8000-00000000a001', '   ')$$,
  '23514', null, 'send_steer: an empty steer is rejected');
select throws_ok(
  $$select * from public.send_steer('00000000-0000-4000-8000-00000000a001', null)$$,
  '23514', null, 'send_steer: a missing steer is rejected the same way');
select throws_ok(
  format('select * from public.send_steer(%L, %L)', '00000000-0000-4000-8000-00000000a001', repeat('x', 2001)),
  '23514', null, 'send_steer: a 2,001-character steer is rejected');

-- Priya also opens the session link, so she now holds two links (see the
-- revocation section).
select lives_ok($$select * from public.join_session('fake-session-token-a', '')$$,
  'a viewer can join with a second link');
-- Maya's row for this session exists by now, so this really tests the rule.
select results_eq(
  $$select count(*)::int, bool_and(user_id = '00000000-0000-4000-8000-00000000aa02') from public.viewers$$,
  $$values (2, true)$$,
  'a browser sees only its own viewer rows (Priya: her two links, not Maya''s)');

reset role;

-- ---------------------------------------------------------------------------
-- Omar: joined session B only
-- ---------------------------------------------------------------------------

-- Nobody answered B's decision in time, so the server escalated it (#19).
update public.decisions set status = 'escalated' where id = '00000000-0000-4000-8000-0000000db001';

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000aa04", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;

select lives_ok($$select * from public.join_session('fake-session-token-b', 'Omar')$$, 'Omar joins session B');
select is(
  (select count(*)::int from public.steps where session_id = '00000000-0000-4000-8000-00000000a001'),
  0, 'other session''s viewer: sees none of A''s steps');
select is(
  (select count(*)::int from public.steps where session_id = '00000000-0000-4000-8000-00000000b001'),
  1, 'other session''s viewer: sees B''s steps');
select throws_ok(
  $$select * from public.send_steer('00000000-0000-4000-8000-00000000a001', 'Wrong session')$$,
  'P0002', null, 'other session''s viewer: cannot steer A');
select results_eq(
  $$select status, answered_by
      from public.answer_decision('00000000-0000-4000-8000-0000000db001', 'approve', null)$$,
  $$values ('answered'::text, 'Omar'::text)$$,
  'answer_decision: the backup can answer an escalated decision');

reset role;

-- ---------------------------------------------------------------------------
-- Revoking a link cuts off browsers that already joined with it
-- ---------------------------------------------------------------------------

update public.links set revoked_at = now() where token = 'fake-session-token-a';

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000aa01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;

select is_empty('select id from public.sessions', 'revoked link: Maya no longer sees the session');
select is_empty('select id from public.steps', 'revoked link: Maya no longer sees steps');
select throws_ok(
  $$select * from public.send_steer('00000000-0000-4000-8000-00000000a001', 'Still here?')$$,
  'P0002', null, 'revoked link: Maya cannot steer');
select throws_ok($$select * from public.join_session('fake-session-token-a', 'Maya')$$, 'P0002', null,
  'revoked link: Maya cannot rejoin with it');

reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000aa02", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;

select is((select count(*)::int from public.steps), 2,
  'revoking one link leaves a viewer''s other live link working (Priya joined with both)');

reset role;

-- ---------------------------------------------------------------------------
-- Exactly-once delivery: the Edge Function's claim is one atomic UPDATE
-- ---------------------------------------------------------------------------

create function pg_temp.claim_steers(p_session uuid) returns int language sql as $$
  with claimed as (
    update public.steers set delivered_at = now()
     where session_id = p_session and delivered_at is null
    returning 1
  )
  select count(*)::int from claimed
$$;

select is(pg_temp.claim_steers('00000000-0000-4000-8000-00000000a001'), 3,
  'claiming pending steers returns each one');
select is(pg_temp.claim_steers('00000000-0000-4000-8000-00000000a001'), 0,
  'a second claim returns nothing');

select * from finish();
rollback;
-- Throwaway (#94 Stage 3 check, not for merge).
