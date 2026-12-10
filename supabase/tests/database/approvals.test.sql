-- Synced permission prompts (#16): create_approval puts a prompt on the page
-- as an `approval` decision; a viewer answers it with answer_decision, or the
-- hook closes it (approval_result); approvals never go through claim_answers.
-- Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-apr-session (shared), fake-apr-other (shared),
--                    fake-apr-stopped (shared, then stopped),
--                    fake-apr-unknown (never shared)
--   tool calls       toolu_fake_apr_1 … toolu_fake_apr_8
--   users            noor (a viewer through the /s/ link)

begin;
create extension if not exists pgtap with schema extensions;

select plan(46);

select has_column('public', 'decisions', 'kind', 'decisions has a kind');
select has_column('public', 'decisions', 'closed_reason', 'decisions has a closed_reason');
select has_function('public', 'create_approval', array['text', 'text', 'text', 'jsonb', 'interval'],
  'create_approval exists');
select has_function('public', 'approval_result', array['text', 'text', 'text', 'integer'], 'approval_result exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000ff01', true);  -- noor

-- ---------------------------------------------------------------------------
-- Browsers can't call the server functions
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.create_approval('fake-apr-session', 'toolu_x', 'Run it?', '{}', interval '1 minute')$$,
  '42501', null, 'anon cannot call create_approval');
select throws_ok($$select * from public.approval_result('fake-apr-session', 'toolu_x', null)$$,
  '42501', null, 'anon cannot call approval_result');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ff01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select * from public.create_approval('fake-apr-session', 'toolu_x', 'Run it?', '{}', interval '1 minute')$$,
  '42501', null, 'a signed-in browser cannot call create_approval');
select throws_ok($$select * from public.approval_result('fake-apr-session', 'toolu_x', null)$$,
  '42501', null, 'a signed-in browser cannot call approval_result');
reset role;

-- ---------------------------------------------------------------------------
-- Creating
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.s', (select row_to_json(r)::text from public.start_sharing('fake-apr-session', 'demo-app') r), true);
select start_sharing('fake-apr-other', 'other-app');
select start_sharing('fake-apr-stopped', 'old-app');
select stop_sharing('fake-apr-stopped');

select set_config('test.a1', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_1', 'Run `git push origin main`?',
  '{"undo": "hard", "evidence": [{"title": "Command", "body": "git push origin main"}]}', interval '3 minutes') r), true);

select is(
  (select row(d.kind, d.status, d.blocking, d.options, d.source, d.question)::text
     from public.decisions d where d.id = (current_setting('test.a1')::json->>'decision_id')::uuid),
  row('approval', 'open', true, '[]'::jsonb, 'claude', 'Run `git push origin main`?')::text,
  'an approval is an open, blocking decision with no options');
select ok(
  (select deadline between now() + interval '179 seconds' and now() + interval '181 seconds'
     from public.decisions where id = (current_setting('test.a1')::json->>'decision_id')::uuid),
  'its deadline is now plus the wait');
select is((current_setting('test.a1')::json->>'reused')::boolean, false, 'a new approval is not reused');
select is((select count(*)::int from public.links where decision_id = (current_setting('test.a1')::json->>'decision_id')::uuid), 0,
  'an approval gets no link of its own');

select is(
  (select row(decision_id, reused)::text from public.create_approval(
     'fake-apr-session', 'toolu_fake_apr_1', 'Run `git push origin main`?', '{}', interval '3 minutes')),
  row((current_setting('test.a1')::json->>'decision_id')::uuid, true)::text,
  'the same call id returns the same approval');
select throws_ok($$select * from public.create_approval('fake-apr-other', 'toolu_fake_apr_1', 'Run it?', '{}', interval '3 minutes')$$,
  '22023', null, 'a call id from another session is refused');
select is((select count(*)::int from public.create_approval('fake-apr-unknown', 'toolu_fake_apr_2', 'Run it?', '{}', interval '3 minutes')), 0,
  'an unknown session gets no approval');
select is((select count(*)::int from public.create_approval('fake-apr-stopped', 'toolu_fake_apr_2', 'Run it?', '{}', interval '3 minutes')), 0,
  'an ended session gets no approval');
select throws_ok($$select * from public.create_approval('fake-apr-session', null, 'Run it?', '{}', interval '3 minutes')$$,
  '22023', null, 'a call id is required');
select throws_ok($$select * from public.create_approval('fake-apr-session', 'toolu_fake_apr_2', 'Run it?', '{}', interval '5 seconds')$$,
  '22023', null, 'a wait under 10 seconds is refused');
select throws_ok($$select * from public.create_approval('fake-apr-session', 'toolu_fake_apr_2', 'Run it?', '{}', interval '11 minutes')$$,
  '22023', null, 'a wait over 10 minutes is refused');
select throws_ok($$select * from public.create_approval('fake-apr-session', 'toolu_fake_apr_2', '', '{}', interval '3 minutes')$$,
  '23514', null, 'an empty question is refused by the table');

-- More approvals for the answers below.
select set_config('test.a2', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_2', 'Run `rm -rf build`?', '{}', interval '3 minutes') r), true);
select set_config('test.a3', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_3', 'Edit `db/schema.sql`?', '{}', interval '3 minutes') r), true);
select set_config('test.a4', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_4', 'Run `npm publish`?', '{}', interval '3 minutes') r), true);
select set_config('test.a5', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_5', 'Run `terraform apply`?', '{}', interval '3 minutes') r), true);
select set_config('test.a6', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_6', 'Run `kubectl delete pod x`?', '{}', interval '3 minutes') r), true);
-- a7 is past its deadline, as if its hook died.
select set_config('test.a7', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_7', 'Run `git reset --hard`?', '{}', interval '3 minutes') r), true);
update public.decisions set deadline = now() - interval '1 second'
 where id = (current_setting('test.a7')::json->>'decision_id')::uuid;
reset role;

-- ---------------------------------------------------------------------------
-- A viewer answers
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ff01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.join_session(current_setting('test.s')::json->>'token', 'Noor');
select throws_ok(
  format($$select public.answer_decision(%L, 'Two-step')$$, current_setting('test.a1')::json->>'decision_id'),
  '22023', null, 'an approval takes only approve or reject');
select lives_ok(
  format($$select public.answer_decision(%L, 'approve')$$, current_setting('test.a1')::json->>'decision_id'),
  'a viewer approves');
select lives_ok(
  format($$select public.answer_decision(%L, 'reject', 'Not on a Friday.')$$, current_setting('test.a2')::json->>'decision_id'),
  'a viewer denies, with a note');
select throws_ok(
  format($$select public.answer_decision(%L, 'approve')$$, current_setting('test.a7')::json->>'decision_id'),
  'P0001', null, 'an approval past its deadline can''t be answered');
reset role;

-- ---------------------------------------------------------------------------
-- The hook reads and closes
-- ---------------------------------------------------------------------------

set local role service_role;
select is(
  (select row(status, answer, note, answered_by, closed_reason)::text
     from public.approval_result('fake-apr-session', 'toolu_fake_apr_1', null)),
  row('answered', 'approve', null::text, 'Noor', null::text)::text,
  'the hook reads a viewer''s approve');
select ok(
  (select delivered_at is not null from public.decisions
    where id = (current_setting('test.a1')::json->>'decision_id')::uuid),
  'reading a viewer''s answer marks it delivered');
select is(
  (select row(status, answer, note, answered_by)::text
     from public.approval_result('fake-apr-session', 'toolu_fake_apr_2', null)),
  row('answered', 'reject', 'Not on a Friday.', 'Noor')::text,
  'the hook reads a viewer''s deny and note');
select is(
  (select status from public.approval_result('fake-apr-session', 'toolu_fake_apr_3', null)), 'open',
  'an unanswered approval reads as open');

-- Closes.
select is(
  (select row(status, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_3', 'timeout')),
  row('cancelled', 'timeout')::text, 'a time-out closes it, and the prompt is the host''s');
select is(
  (select row(status, answer, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_3', 'ran')),
  row('answered', 'approve', 'terminal')::text, 'the call ran after the time-out: the host approved it');
select is(
  (select row(status, answer, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_4', 'ran')),
  row('answered', 'approve', 'terminal')::text, 'the call ran: the host approved it in their terminal');
select is(
  (select row(status, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_5', 'stopped')),
  row('cancelled', 'terminal')::text, 'the host said no or pressed Esc');
select is(
  (select row(status, answer, answered_by, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_1', 'ran')),
  row('answered', 'approve', 'Noor', null::text)::text, 'a close never overrides a viewer''s answer');
select is(
  (select row(status, answer, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_2', 'stopped')),
  row('answered', 'reject', null::text)::text, 'nor a viewer''s deny');
select is(
  (select row(status, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_5', 'ran')),
  row('cancelled', 'terminal')::text, 'a host''s stop isn''t reopened');
select throws_ok($$select * from public.approval_result('fake-apr-session', 'toolu_fake_apr_6', 'later')$$,
  '22023', null, 'an unknown close is refused');
select is((select count(*)::int from public.approval_result('fake-apr-other', 'toolu_fake_apr_6', null)), 0,
  'another session can''t read it');
select is((select count(*)::int from public.approval_result('fake-apr-session', 'toolu_fake_apr_missing', null)), 0,
  'an unknown call reads nothing');
reset role;

-- The time-out close against a late viewer answer: whichever comes first holds.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ff01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok(
  format($$select public.answer_decision(%L, 'approve')$$, current_setting('test.a3')::json->>'decision_id'),
  'P0001', null, 'a closed approval can''t be answered');
select lives_ok(
  format($$select public.answer_decision(%L, 'approve')$$, current_setting('test.a6')::json->>'decision_id'),
  'a viewer answers just before the time-out');
reset role;
set local role service_role;
select is(
  (select row(status, answer, closed_reason)::text from public.approval_result('fake-apr-session', 'toolu_fake_apr_6', 'timeout')),
  row('answered', 'approve', null::text)::text, 'the time-out returns the viewer''s answer instead of closing it');

-- ---------------------------------------------------------------------------
-- Approvals never reach claim_answers
-- ---------------------------------------------------------------------------

select is((select count(*)::int from public.claim_answers('fake-apr-session')), 0,
  'answered approvals are never claimed as teammates'' answers');

-- The host's Yes came first, then a viewer answered while the call ran: the
-- call ran, so the host approved it (#16, audit).
select set_config('test.a8', (select row_to_json(r)::text from public.create_approval(
  'fake-apr-session', 'toolu_fake_apr_8', 'Run `terraform apply`?', '{}', interval '3 minutes') r), true);
update public.decisions set status = 'answered', answer = 'reject', note = 'No.', answered_by = 'Noor',
       answered_at = now() - interval '2 seconds'
 where id = (current_setting('test.a8')::json->>'decision_id')::uuid;
select is(
  (select row(status, answer, answered_by, note, closed_reason)::text
     from public.approval_result('fake-apr-session', 'toolu_fake_apr_8', 'ran', 60000)),
  row('answered', 'approve', null::text, null::text, 'terminal')::text,
  'a viewer''s answer after the call started gives way to the host''s Yes');
-- A viewer denied just before the host's Yes (inside a poll's gap): the call
-- still ran, so it wasn't denied.
update public.decisions set status = 'answered', answer = 'reject', note = 'Wait.', answered_by = 'Noor',
       answered_at = now() - interval '1 minute', closed_reason = null
 where id = (current_setting('test.a8')::json->>'decision_id')::uuid;
select is(
  (select row(status, answer, answered_by, closed_reason)::text
     from public.approval_result('fake-apr-session', 'toolu_fake_apr_8', 'ran', 1000)),
  row('answered', 'approve', null::text, 'terminal')::text,
  'a call that ran was not denied, even when the deny came before it started');
select is(
  (select row(status, answer, answered_by, closed_reason)::text
     from public.approval_result('fake-apr-session', 'toolu_fake_apr_1', 'ran', 0)),
  row('answered', 'approve', 'Noor', null::text)::text,
  'a viewer''s answer before the call started stands');

-- Sharing stops: reads and closes get nothing.
select stop_sharing('fake-apr-session');
select is((select count(*)::int from public.approval_result('fake-apr-session', 'toolu_fake_apr_6', null)), 0,
  'an ended session reads nothing');
reset role;

select * from finish();
rollback;
