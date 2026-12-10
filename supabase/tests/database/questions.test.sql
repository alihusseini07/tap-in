-- Claude's questions from the page (#17): create_questions puts an
-- AskUserQuestion call on the page as one `question` decision per question;
-- a viewer answers each with answer_question, or the hook closes them
-- (question_result); questions never go through claim_answers.
-- Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-q-session (shared), fake-q-other (shared),
--                    fake-q-stopped (shared, then stopped),
--                    fake-q-unknown (never shared)
--   tool calls       toolu_fake_q_1 … toolu_fake_q_6
--   users            noor (a viewer through the /s/ link),
--                    stranger (signed in, never joined)

begin;
create extension if not exists pgtap with schema extensions;

select plan(64);

select has_column('public', 'decisions', 'call_id', 'decisions has a call_id');
select has_column('public', 'decisions', 'part', 'decisions has a part');
select has_column('public', 'decisions', 'multi_select', 'decisions has multi_select');
select has_column('public', 'decisions', 'picks', 'decisions has picks');
select has_function('public', 'create_questions', array['text', 'text', 'jsonb', 'interval'], 'create_questions exists');
select has_function('public', 'question_result', array['text', 'text', 'text', 'jsonb'], 'question_result exists');
select has_function('public', 'answer_question', array['uuid', 'text[]', 'text'], 'answer_question exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000ff21', true),  -- noor
  ('00000000-0000-4000-8000-00000000ff22', true);  -- stranger

-- Two questions, as one AskUserQuestion call: one single-choice, one multi-select.
select set_config('test.qs', $j$[
  {"question": "One-step or two-step sign-up?", "multi_select": false, "brief": {"header": "Sign-up"},
   "options": [{"label": "One-step", "tradeoff": "Email and password on one screen"}, {"label": "Two-step"}]},
  {"question": "Which fields do we ask for?", "multi_select": true, "brief": {"header": "Fields"},
   "options": [{"label": "Name"}, {"label": "Phone"}, {"label": "Company"}]}
]$j$, true);
select set_config('test.one', $j$[
  {"question": "Which color?", "multi_select": false, "options": [{"label": "Red"}, {"label": "Blue"}]}
]$j$, true);

-- ---------------------------------------------------------------------------
-- Browsers can't call the server functions
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_x', current_setting('test.one')::jsonb, interval '5 minutes')$$,
  '42501', null, 'anon cannot call create_questions');
select throws_ok($$select * from public.question_result('fake-q-session', 'toolu_x', null, null)$$,
  '42501', null, 'anon cannot call question_result');
select throws_ok($$select public.answer_question(gen_random_uuid(), array['Red'], null)$$,
  '42501', null, 'anon cannot call answer_question');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ff21", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_x', current_setting('test.one')::jsonb, interval '5 minutes')$$,
  '42501', null, 'a signed-in browser cannot call create_questions');
select throws_ok($$select * from public.question_result('fake-q-session', 'toolu_x', null, null)$$,
  '42501', null, 'a signed-in browser cannot call question_result');
reset role;

-- ---------------------------------------------------------------------------
-- Creating
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.s', (select row_to_json(r)::text from public.start_sharing('fake-q-session', 'demo-app') r), true);
select start_sharing('fake-q-other', 'other-app');
select start_sharing('fake-q-stopped', 'old-app');
select stop_sharing('fake-q-stopped');

select set_config('test.c1', (select json_agg(r order by r.part)::text from public.create_questions(
  'fake-q-session', 'toolu_fake_q_1', current_setting('test.qs')::jsonb, interval '5 minutes') r), true);
select is(json_array_length(current_setting('test.c1')::json), 2, 'one decision per question');
select is(
  (select array_agg(row(d.kind, d.status, d.blocking, d.source, d.call_id, d.part, d.multi_select, d.tool_use_id)::text order by d.part)
     from public.decisions d where d.call_id = 'toolu_fake_q_1'),
  array[row('question', 'open', true, 'claude', 'toolu_fake_q_1', 0, false, null::text)::text,
        row('question', 'open', true, 'claude', 'toolu_fake_q_1', 1, true, null::text)::text],
  'each is an open, blocking question, with its part and whether it''s multi-select');
select is(
  (select row(d.question, d.options, d.brief)::text from public.decisions d where d.call_id = 'toolu_fake_q_1' and d.part = 0),
  row('One-step or two-step sign-up?',
      '[{"label": "One-step", "tradeoff": "Email and password on one screen"}, {"label": "Two-step"}]'::jsonb,
      '{"header": "Sign-up"}'::jsonb)::text,
  'it keeps the question, its options and its brief');
select ok(
  (select bool_and(deadline between now() + interval '299 seconds' and now() + interval '301 seconds')
     from public.decisions where call_id = 'toolu_fake_q_1'),
  'their deadline is now plus the wait');
select is((select bool_or(reused) from json_to_recordset(current_setting('test.c1')::json) as r(reused boolean)), false,
  'new questions are not reused');
select is((select count(*)::int from public.links l join public.decisions d on d.id = l.decision_id where d.call_id = 'toolu_fake_q_1'), 0,
  'questions get no link of their own');

select is(
  (select array_agg(row(decision_id, part, reused)::text order by part) from public.create_questions(
     'fake-q-session', 'toolu_fake_q_1', current_setting('test.qs')::jsonb, interval '5 minutes')),
  (select array_agg(row(r.decision_id, r.part, true)::text order by r.part)
     from json_to_recordset(current_setting('test.c1')::json) as r(decision_id uuid, part int)),
  'the same call id returns the same questions');
select throws_ok($$select * from public.create_questions('fake-q-other', 'toolu_fake_q_1', current_setting('test.one')::jsonb, interval '5 minutes')$$,
  '22023', null, 'a call id from another session is refused');
select is((select count(*)::int from public.create_questions('fake-q-unknown', 'toolu_fake_q_2', current_setting('test.one')::jsonb, interval '5 minutes')), 0,
  'an unknown session gets no questions');
select is((select count(*)::int from public.create_questions('fake-q-stopped', 'toolu_fake_q_2', current_setting('test.one')::jsonb, interval '5 minutes')), 0,
  'an ended session gets no questions');
select throws_ok($$select * from public.create_questions('fake-q-session', null, current_setting('test.one')::jsonb, interval '5 minutes')$$,
  '22023', null, 'a call id is required');
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2', '[]', interval '5 minutes')$$,
  '22023', null, 'at least one question');
select throws_ok(format($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2', %L, interval '5 minutes')$$,
    (select jsonb_agg(q) from jsonb_array_elements(current_setting('test.one')::jsonb) q, generate_series(1, 5))),
  '22023', null, 'at most four questions');
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2',
    '[{"question": "Which?", "options": [{"label": "Only"}]}]', interval '5 minutes')$$,
  '22023', null, 'a question needs at least two options');
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2',
    '[{"question": "Which?", "options": [{"label": "Same"}, {"label": "Same"}]}]', interval '5 minutes')$$,
  '22023', null, 'options must have different labels');
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2',
    '[{"question": "Which?", "multi_select": "yes", "options": [{"label": "A"}, {"label": "B"}]}]', interval '5 minutes')$$,
  '22023', null, 'multi_select must be true or false');
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2', current_setting('test.one')::jsonb, interval '5 seconds')$$,
  '22023', null, 'a wait under 10 seconds is refused');
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2', current_setting('test.one')::jsonb, interval '11 minutes')$$,
  '22023', null, 'a wait over 10 minutes is refused');
select throws_ok($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2',
    '[{"question": "", "options": [{"label": "A"}, {"label": "B"}]}]', interval '5 minutes')$$,
  '23514', null, 'an empty question is refused by the table');
select throws_ok(format($$select * from public.create_questions('fake-q-session', 'toolu_fake_q_2', %L, interval '5 minutes')$$,
    jsonb_build_array(jsonb_build_object('question', 'Which?',
      'options', jsonb_build_array(jsonb_build_object('label', repeat('a', 201)), jsonb_build_object('label', 'B'))))),
  '23514', null, 'a label over 200 characters is refused by the table');

-- More calls for the answers below.
select public.create_questions('fake-q-session', 'toolu_fake_q_2', current_setting('test.one')::jsonb, interval '5 minutes');
select public.create_questions('fake-q-session', 'toolu_fake_q_3', current_setting('test.qs')::jsonb, interval '5 minutes');
select public.create_questions('fake-q-session', 'toolu_fake_q_4', current_setting('test.qs')::jsonb, interval '5 minutes');
select public.create_questions('fake-q-session', 'toolu_fake_q_5', current_setting('test.one')::jsonb, interval '5 minutes');
-- toolu_fake_q_6 is past its deadline, as if its hook died.
select public.create_questions('fake-q-session', 'toolu_fake_q_6', current_setting('test.one')::jsonb, interval '5 minutes');
update public.decisions set deadline = now() - interval '1 second' where call_id = 'toolu_fake_q_6';
-- A plain decision brief, for the kinds check.
select set_config('test.choice', (select decision_id::text from public.create_decision(
  'fake-q-session', 'Which plan?', 'toolu_fake_q_choice', 'claude', null, null,
  '[{"label": "A"}, {"label": "B"}]') r), true);
reset role;

-- Ids, for the browser calls below.
create temp table q (call_id text, part int, id uuid);
insert into q select call_id, part, id from public.decisions where kind = 'question';
grant select on q to authenticated;

-- ---------------------------------------------------------------------------
-- A viewer answers
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ff22", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 0), array['One-step'])$$,
  'P0002', null, 'someone who hasn''t joined can''t answer');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ff21", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.join_session(current_setting('test.s')::json->>'token', 'Noor');
select throws_ok($$select public.answer_decision((select id from q where call_id = 'toolu_fake_q_1' and part = 0), 'One-step')$$,
  '22023', null, 'answer_decision refuses a question');
select throws_ok(format($$select public.answer_question(%L, array['A'])$$, current_setting('test.choice')),
  '22023', null, 'answer_question refuses a decision brief');
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 0), array['approve'])$$,
  '22023', null, 'a question takes only its options');
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 0), array['One-step', 'Two-step'])$$,
  '22023', null, 'a single-choice question takes one option');
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 1), array[]::text[])$$,
  '22023', null, 'an empty answer is refused');
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 1), array['Name', 'Name'])$$,
  '22023', null, 'the same option twice is refused');
select lives_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 0), array['Two-step'], 'Fewer drop-offs.')$$,
  'a viewer answers a single-choice question, with a note');
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 0), array['One-step'])$$,
  'P0001', null, 'an answered question can''t be answered again');
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_6' and part = 0), array['Red'])$$,
  'P0001', null, 'a question past its deadline can''t be answered');
select is(
  (select row(status, answer, picks, note, answered_by)::text from public.decisions
    where id = (select id from q where call_id = 'toolu_fake_q_1' and part = 0)),
  row('answered', 'Two-step', array['Two-step'], 'Fewer drop-offs.', 'Noor')::text,
  'the answer is stored with its pick, note and viewer');
reset role;

-- ---------------------------------------------------------------------------
-- The hook reads and closes
-- ---------------------------------------------------------------------------

set local role service_role;
select is(
  (select array_agg(row(part, status, answered_by)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_1', null, null)),
  array[row(0, 'answered', 'Noor')::text, row(1, 'open', null::text)::text],
  'the hook reads each part');
select is((select count(*)::int from public.decisions where call_id = 'toolu_fake_q_1' and delivered_at is not null), 0,
  'nothing is delivered while a part is still open');
reset role;

set local role authenticated;
select lives_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_1' and part = 1), array['Name', 'Company'])$$,
  'a viewer answers a multi-select question with two options');
reset role;

set local role service_role;
select is(
  (select array_agg(row(part, status, answer, picks)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_1', null, null)),
  array[row(0, 'answered', 'Two-step', array['Two-step'])::text,
        row(1, 'answered', 'Name, Company', array['Name', 'Company'])::text],
  'once every part is answered, the hook reads them all');
select is((select count(*)::int from public.decisions where call_id = 'toolu_fake_q_1' and delivered_at is not null), 2,
  'and they''re marked delivered');

-- Closes.
select is(
  (select array_agg(row(part, status, closed_reason)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_2', 'timeout', null)),
  array[row(0, 'cancelled', 'timeout')::text],
  'a time-out closes what''s open, and the question is the host''s');
select is(
  (select array_agg(row(part, status, answer, picks, answered_by, closed_reason)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_2', 'terminal', '[["Blue"]]')),
  array[row(0, 'answered', 'Blue', array['Blue'], null::text, 'terminal')::text],
  'the host answered in the terminal after the time-out: their pick is kept');
select is(
  (select array_agg(row(part, status, answer, picks, closed_reason)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_3', 'terminal', '[["Free text"], null]')),
  array[row(0, 'answered', null::text, null::text[], 'terminal')::text,
        row(1, 'answered', null::text, null::text[], 'terminal')::text],
  'a host''s answer that isn''t one of the options isn''t kept');
select is(
  (select array_agg(row(part, status, answer, picks, answered_by, closed_reason)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_1', 'terminal', '[["One-step"], ["Phone"]]')),
  array[row(0, 'answered', 'One-step', array['One-step'], null::text, 'terminal')::text,
        row(1, 'answered', 'Phone', array['Phone'], null::text, 'terminal')::text],
  'the host''s answer replaces viewers'' answers: it''s the one Claude got');
select is(
  (select array_agg(row(part, status, closed_reason)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_5', 'stopped', null)),
  array[row(0, 'cancelled', 'terminal')::text],
  'the host pressed Esc');
select is(
  (select array_agg(row(part, status, closed_reason)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_5', 'timeout', null)),
  array[row(0, 'cancelled', 'terminal')::text],
  'a host''s Esc isn''t reopened');
select throws_ok($$select * from public.question_result('fake-q-session', 'toolu_fake_q_4', 'later', null)$$,
  '22023', null, 'an unknown close is refused');
select is((select count(*)::int from public.question_result('fake-q-other', 'toolu_fake_q_4', null, null)), 0,
  'another session can''t read them');
select is((select count(*)::int from public.question_result('fake-q-session', 'toolu_fake_q_missing', null, null)), 0,
  'an unknown call reads nothing');
reset role;

-- Esc with a viewer's answer that Claude didn't get yet.
set local role authenticated;
select lives_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_4' and part = 0), array['One-step'])$$,
  'a viewer answers one of two parts');
reset role;
set local role service_role;
select is(
  (select array_agg(row(part, status, answer, answered_by, closed_reason)::text order by part)
     from public.question_result('fake-q-session', 'toolu_fake_q_4', 'stopped', null)),
  array[row(0, 'cancelled', null::text, null::text, 'terminal')::text,
        row(1, 'cancelled', null::text, null::text, 'terminal')::text],
  'the host''s Esc closes every part, answered or not');
reset role;

-- A late answer after a close.
set local role authenticated;
select throws_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_4' and part = 1), array['Name'])$$,
  'P0001', null, 'a closed question can''t be answered');
reset role;

-- ---------------------------------------------------------------------------
-- Questions never go through claim_answers
-- ---------------------------------------------------------------------------

set local role service_role;
select public.create_questions('fake-q-other', 'toolu_fake_q_other', current_setting('test.one')::jsonb, interval '5 minutes');
reset role;
select set_config('test.o', (select row_to_json(r)::text from public.start_sharing('fake-q-other', 'other-app') r), true);
insert into q select call_id, part, id from public.decisions where call_id = 'toolu_fake_q_other';
set local role authenticated;
select public.join_session(current_setting('test.o')::json->>'token', 'Noor');
select lives_ok($$select public.answer_question((select id from q where call_id = 'toolu_fake_q_other'), array['Red'])$$,
  'a viewer answers a question in another session');
reset role;
set local role service_role;
select is((select count(*)::int from public.claim_answers('fake-q-other')), 0,
  'claim_answers skips an answered question');
select is((select count(*)::int from public.question_result('fake-q-other', 'toolu_fake_q_other', null, null)), 1,
  'its hook reads it instead');

-- Stopping sharing hides a call's questions from the hook.
select stop_sharing('fake-q-other');
select is((select count(*)::int from public.question_result('fake-q-other', 'toolu_fake_q_other', null, null)), 0,
  'a session that isn''t live reads nothing');
reset role;

select * from finish();
rollback;
