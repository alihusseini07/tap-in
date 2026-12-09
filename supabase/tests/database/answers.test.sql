-- Delivering answers to Claude (#10): claim_answers leases a session's
-- answered, undelivered decisions; ack_answers marks a claim delivered; a
-- lease that runs out without an ack is claimed again, marked repeat.
-- Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-ans-session (shared), fake-ans-other (shared),
--                    fake-ans-stopped (shared, answered, then stopped),
--                    fake-ans-unknown (never shared)
--   tool calls       toolu_fake_ans_1 … toolu_fake_ans_6
--   users            priya (answers through the /d/ links)

begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

select has_function('public', 'claim_answers', array['text'], 'claim_answers exists');
select has_function('public', 'ack_answers', array['text', 'uuid'], 'ack_answers exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000ee01', true);  -- priya

-- ---------------------------------------------------------------------------
-- Browsers can't call either
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.claim_answers('fake-ans-session')$$, '42501', null,
  'anon cannot call claim_answers');
select throws_ok($$select public.ack_answers('fake-ans-session', gen_random_uuid())$$, '42501', null,
  'anon cannot call ack_answers');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ee01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select * from public.claim_answers('fake-ans-session')$$, '42501', null,
  'a signed-in browser cannot call claim_answers');
select throws_ok($$select public.ack_answers('fake-ans-session', gen_random_uuid())$$, '42501', null,
  'a signed-in browser cannot call ack_answers');
reset role;

-- ---------------------------------------------------------------------------
-- Fake sessions and decisions, made as the server
-- ---------------------------------------------------------------------------

set local role service_role;
select start_sharing('fake-ans-session', 'demo-app');
select start_sharing('fake-ans-other', 'other-app');
select start_sharing('fake-ans-stopped', 'old-app');

-- d1: options, answered. d2: approve/reject, answered. d3: stays open.
-- d4: another session, answered. d5: answered, then its session stops.
-- d6: answered, then cancelled by the server (not claimable).
select set_config('test.d1', (select row_to_json(r)::text from public.create_decision(
  'fake-ans-session', 'One-step or two-step sign-up?', 'toolu_fake_ans_1', 'claude', 'designer', 'Maya',
  '[{"label": "One-step"}, {"label": "Two-step"}]', 'One-step') r), true);
select set_config('test.d2', (select row_to_json(r)::text from public.create_decision(
  'fake-ans-session', 'Drop the legacy table?', 'toolu_fake_ans_2') r), true);
select set_config('test.d3', (select row_to_json(r)::text from public.create_decision(
  'fake-ans-session', 'Which colour?', 'toolu_fake_ans_3') r), true);
select set_config('test.d4', (select row_to_json(r)::text from public.create_decision(
  'fake-ans-other', 'Other question?', 'toolu_fake_ans_4') r), true);
select set_config('test.d5', (select row_to_json(r)::text from public.create_decision(
  'fake-ans-stopped', 'Old question?', 'toolu_fake_ans_5') r), true);
select set_config('test.d6', (select row_to_json(r)::text from public.create_decision(
  'fake-ans-session', 'Cancelled question?', 'toolu_fake_ans_6') r), true);
reset role;

-- Priya joins each decision's link and answers all but d3.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ee01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.join_session(current_setting('test.d1')::json->>'token', 'Priya');
select public.join_session(current_setting('test.d4')::json->>'token', 'Priya');
select public.join_session(current_setting('test.d5')::json->>'token', 'Priya');
select public.answer_decision((current_setting('test.d1')::json->>'decision_id')::uuid, 'Two-step', 'Fewer fields per screen.');
select public.answer_decision((current_setting('test.d2')::json->>'decision_id')::uuid, 'approve');
select public.answer_decision((current_setting('test.d4')::json->>'decision_id')::uuid, 'reject');
select public.answer_decision((current_setting('test.d5')::json->>'decision_id')::uuid, 'approve');
select public.answer_decision((current_setting('test.d6')::json->>'decision_id')::uuid, 'approve');
reset role;

set local role service_role;
update public.decisions set status = 'cancelled'
 where id = (current_setting('test.d6')::json->>'decision_id')::uuid;
select stop_sharing('fake-ans-stopped');

-- ---------------------------------------------------------------------------
-- Claiming
-- ---------------------------------------------------------------------------

create temporary table claim1 on commit drop as
  select * from public.claim_answers('fake-ans-session');

select is((select count(*)::int from claim1), 2,
  'claims this session''s two answered decisions, not the open, cancelled or other-session ones');
select is((select count(distinct claim_id)::int from claim1), 1, 'one claim id for the whole claim');
select is(
  (select array_agg(decision_id order by question) from claim1),
  array[(current_setting('test.d2')::json->>'decision_id')::uuid,
        (current_setting('test.d1')::json->>'decision_id')::uuid],
  'the claimed decisions are d1 and d2');
select is(
  (select row(question, answer, note, answered_by, recommendation, option_labels, repeat)::text
     from claim1 where decision_id = (current_setting('test.d1')::json->>'decision_id')::uuid),
  row('One-step or two-step sign-up?', 'Two-step', 'Fewer fields per screen.', 'Priya', 'One-step',
      array['One-step', 'Two-step'], false)::text,
  'a claimed answer carries what the hook words it with');
select is(
  (select option_labels from claim1 where decision_id = (current_setting('test.d2')::json->>'decision_id')::uuid),
  '{}'::text[], 'no options: an empty label list');
select ok(
  (select bool_and(d.claimed_at is not null and d.delivered_at is null)
     from public.decisions d join claim1 c on c.decision_id = d.id),
  'claimed, not yet delivered');

select is((select count(*)::int from public.claim_answers('fake-ans-session')), 0,
  'a second claim inside the lease gets nothing');
select is((select count(*)::int from public.claim_answers('fake-ans-unknown')), 0,
  'an unknown session claims nothing');
select is((select count(*)::int from public.claim_answers('fake-ans-stopped')), 0,
  'an ended session claims nothing');
select ok(
  (select claimed_at is null from public.decisions
    where id = (current_setting('test.d5')::json->>'decision_id')::uuid),
  'the ended session''s answer was left alone');

-- ---------------------------------------------------------------------------
-- Acknowledging
-- ---------------------------------------------------------------------------

select is(public.ack_answers('fake-ans-session', gen_random_uuid()), 0, 'a wrong claim id acks nothing');
select is(public.ack_answers('fake-ans-other', (select claim_id from claim1 limit 1)), 0,
  'another session''s id acks nothing');
select is((select count(*)::int from public.decisions where tool_use_id like 'toolu_fake_ans_%' and delivered_at is not null), 0,
  'nothing delivered yet');

-- Let d2's lease run out before the ack: it can be claimed again.
update public.decisions set claimed_at = now() - interval '61 seconds'
 where id = (current_setting('test.d2')::json->>'decision_id')::uuid;
create temporary table claim2 on commit drop as
  select * from public.claim_answers('fake-ans-session');
select is((select array_agg(decision_id) from claim2),
  array[(current_setting('test.d2')::json->>'decision_id')::uuid],
  'after its lease runs out, an unacknowledged answer is claimed again');
select is((select repeat from claim2), true, 'marked as a repeat');

select is(public.ack_answers('fake-ans-session', (select claim_id from claim1 limit 1)), 1,
  'the first claim''s ack delivers only the answer it still holds (d1)');
select is(public.ack_answers('fake-ans-session', (select claim_id from claim1 limit 1)), 0,
  'acking the same claim again delivers nothing more');
select is(public.ack_answers('fake-ans-session', (select claim_id from claim2 limit 1)), 1,
  'the second claim''s ack delivers d2');
select is((select count(*)::int from public.decisions
            where session_id = (select session_id from public.decisions
                                 where id = (current_setting('test.d1')::json->>'decision_id')::uuid)
              and delivered_at is not null), 2,
  'both answers are now delivered');

-- A delivered answer is never claimed again, even after its lease.
update public.decisions set claimed_at = now() - interval '1 hour'
 where id = (current_setting('test.d1')::json->>'decision_id')::uuid;
select is((select count(*)::int from public.claim_answers('fake-ans-session')), 0,
  'a delivered answer is never claimed again');

-- An ack still lands after the session stops (Claude already has the answer).
create temporary table claim3 on commit drop as
  select * from public.claim_answers('fake-ans-other');
select stop_sharing('fake-ans-other');
select is(public.ack_answers('fake-ans-other', (select claim_id from claim3)), 1,
  'an ack after the session stopped still marks it delivered');
reset role;

-- ---------------------------------------------------------------------------
-- A new answer clears the claim (#19's overturn of a provisional decision)
-- ---------------------------------------------------------------------------

set local role service_role;
update public.decisions set status = 'provisional', answer = 'One-step'
 where id = (current_setting('test.d1')::json->>'decision_id')::uuid;
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ee01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.answer_decision((current_setting('test.d1')::json->>'decision_id')::uuid, 'Two-step');
reset role;

set local role service_role;
select is(
  (select row(claim_id, claimed_at, delivered_at)::text from public.decisions
    where id = (current_setting('test.d1')::json->>'decision_id')::uuid),
  row(null::uuid, null::timestamptz, null::timestamptz)::text,
  'answer_decision clears the claim and delivered_at');
select is((select count(*)::int from public.claim_answers('fake-ans-session')), 1,
  'the new answer is claimable at once, as a first delivery');
reset role;

-- ---------------------------------------------------------------------------
-- At most 5 answers per claim, oldest first, so the hook's text always fits
-- under Claude Code's 10,000 characters (#10, audit)
-- ---------------------------------------------------------------------------

set local role service_role;
select start_sharing('fake-ans-many', 'many-app');
select public.create_decision('fake-ans-many', format('Fake many %s?', i), format('toolu_fake_many_%s', i))
  from generate_series(1, 7) i;
update public.decisions d
   set status = 'answered', answer = 'approve', answered_by = 'Priya',
       answered_at = now() - make_interval(mins => 10 - (substring(d.tool_use_id from '\d+$'))::int)
 where d.tool_use_id like 'toolu_fake_many_%';
create temporary table claim4 on commit drop as
  select * from public.claim_answers('fake-ans-many');
select is((select count(*)::int from claim4), 5, 'a claim holds at most 5 answers');
select is((select array_agg(question order by question) from claim4),
  array['Fake many 1?', 'Fake many 2?', 'Fake many 3?', 'Fake many 4?', 'Fake many 5?'],
  'the oldest answers first');
select is((select count(*)::int from public.claim_answers('fake-ans-many')), 2,
  'the rest come with the next claim');
reset role;

select * from finish();
rollback;
