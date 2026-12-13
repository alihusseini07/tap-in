-- Recording a step and claiming answers and notes in one call (#107, Stage 4;
-- plan: docs/plans/2026-12-12-107-latency-and-tokens.md). record_and_claim
-- does what the Edge Function did in three database calls for an event with
-- `deliver`: record_step, then claim_answers, then claim_steers under the
-- same claim id. claim_delivery is that lease on its own, which record_and_claim
-- and the idle listener's `listen` (#78) both use (#107, architecture review).
-- Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-rc-session (shared), fake-rc-stopped (shared, then
--                    stopped), fake-rc-unknown (never shared)
--   users            priya (answers), noor (sends a note)

begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

select has_function('public', 'record_and_claim',
  array['text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'integer', 'text'],
  'record_and_claim exists, with record_step''s parameters');
select has_function('public', 'claim_delivery', array['text'], 'claim_delivery exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-0000000107a1', true),  -- priya
  ('00000000-0000-4000-8000-0000000107a2', true);  -- noor

-- ---------------------------------------------------------------------------
-- Browsers can't call it
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select public.record_and_claim('fake-rc-session', 'Stop')$$, '42501', null,
  'anon cannot call record_and_claim');
select throws_ok($$select public.claim_delivery('fake-rc-session')$$, '42501', null,
  'anon cannot call claim_delivery');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-0000000107a1", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select public.record_and_claim('fake-rc-session', 'Stop')$$, '42501', null,
  'a signed-in browser cannot call record_and_claim');
select throws_ok($$select public.claim_delivery('fake-rc-session')$$, '42501', null,
  'a signed-in browser cannot call claim_delivery');
reset role;

-- ---------------------------------------------------------------------------
-- Fake sessions, an answered decision and a note
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.s1', (select row_to_json(r)::text from public.start_sharing('fake-rc-session', 'demo-app') r), true);
select start_sharing('fake-rc-stopped', 'old-app');
select stop_sharing('fake-rc-stopped');
select set_config('test.d1', (select row_to_json(r)::text from public.create_decision(
  'fake-rc-session', 'One-step or two-step sign-up?', 'toolu_fake_rc_d1', 'claude', 'designer', 'Maya',
  '[{"label": "One-step"}, {"label": "Two-step"}]', 'One-step') r), true);
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-0000000107a1", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.join_session(current_setting('test.d1')::json->>'token', 'Priya');
select public.answer_decision((current_setting('test.d1')::json->>'decision_id')::uuid, 'Two-step', 'Fewer fields per screen.');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-0000000107a2", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.join_session(current_setting('test.s1')::json->>'token', 'Noor');
select public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, 'Fake note from Noor');
reset role;

-- ---------------------------------------------------------------------------
-- One call: the step, then the answers and notes under one claim
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.r1', public.record_and_claim(
  'fake-rc-session', 'PostToolUse', null, 'Reading `src/fake.ts`', '3 lines', 'toolu_fake_rc_1', 'Read', null,
  'fake-prompt-1', 4, null)::text, true);
reset role;

select ok((current_setting('test.r1')::jsonb->>'step') is not null, 'the reply carries the step''s id');
select is(
  (select status from public.steps where tool_use_id = 'toolu_fake_rc_1'),
  'done',
  'the PostToolUse step is recorded as done, as record_step does');
select is((select detail from public.steps where tool_use_id = 'toolu_fake_rc_1'), '3 lines', 'with its result');
select ok((current_setting('test.r1')::jsonb ? 'live') is false, 'a live session''s reply has no "live" key');

select is(jsonb_array_length(current_setting('test.r1')::jsonb->'answers'), 1, 'the answer is claimed');
select is(current_setting('test.r1')::jsonb->'answers'->0->>'answer', 'Two-step', 'with the teammate''s answer');
select is(current_setting('test.r1')::jsonb->'answers'->0->>'note', 'Fewer fields per screen.', 'and their note');
select is(current_setting('test.r1')::jsonb->'answers'->0->>'answered_by', 'Priya', 'and who answered');
select is(current_setting('test.r1')::jsonb->'answers'->0->'options', '["One-step", "Two-step"]'::jsonb, 'and the option labels');
select ok((current_setting('test.r1')::jsonb->'answers'->0 ? 'claim_id') is false, 'the claim id is given once, not per answer');
select is((current_setting('test.r1')::jsonb->'answers'->0->>'repeat')::boolean, false, 'a first claim is no repeat');

select is(jsonb_array_length(current_setting('test.r1')::jsonb->'steers'), 1, 'the note is claimed');
select is(current_setting('test.r1')::jsonb->'steers'->0->>'body', 'Fake note from Noor', 'with its text');
select is(current_setting('test.r1')::jsonb->'steers'->0->>'author_name', 'Noor', 'and who wrote it');

select is(
  (select claim_id::text from public.decisions where id = (current_setting('test.d1')::json->>'decision_id')::uuid),
  current_setting('test.r1')::jsonb->>'claim_id',
  'the answer is leased under the reply''s claim id');
select is(
  (select claim_id::text from public.steers where body = 'Fake note from Noor'),
  current_setting('test.r1')::jsonb->>'claim_id',
  'the note under the same claim id, so one ack covers both');

-- Claimed already: the next event records its step and hands out nothing.
set local role service_role;
select set_config('test.r2', public.record_and_claim(
  'fake-rc-session', 'Stop', 'reply', 'Done (fake reply).', null, null, null, null, 'fake-prompt-1', null, 'Done (fake reply).')::text, true);
reset role;
select is(
  current_setting('test.r2')::jsonb - 'step',
  '{"answers": [], "steers": []}'::jsonb,
  'leased already: nothing more to hand out, and no claim id');
select is(
  (select count(*)::int from public.steps st join public.sessions s on s.id = st.session_id
    where s.claude_session_id = 'fake-rc-session' and st.kind = 'reply'),
  1,
  'Stop''s reply is recorded');

-- Stop with no reply records no step, and the session is still live.
set local role service_role;
select is(
  public.record_and_claim('fake-rc-session', 'Stop'),
  '{"step": null, "answers": [], "steers": []}'::jsonb,
  'a Stop with no reply: no step, nothing to claim, still live');

-- ---------------------------------------------------------------------------
-- claim_delivery alone, as the idle listener's `listen` calls it
-- ---------------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-0000000107a2", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, 'Fake second note');
reset role;

set local role service_role;
select set_config('test.c1', public.claim_delivery('fake-rc-session')::text, true);
select set_config('test.c2', public.claim_delivery('fake-rc-session')::text, true);
reset role;
select is(
  current_setting('test.c1')::jsonb->'steers'->0->>'body',
  'Fake second note',
  'claim_delivery leases a waiting note, records no step');
select is(
  (select claim_id::text from public.steers where body = 'Fake second note'),
  current_setting('test.c1')::jsonb->>'claim_id',
  'under the claim id it returns');
select is(
  current_setting('test.c2')::jsonb,
  '{"answers": [], "steers": []}'::jsonb,
  'leased already: nothing, and no claim id');

set local role service_role;

-- ---------------------------------------------------------------------------
-- Not live, and bad events
-- ---------------------------------------------------------------------------

select is(
  public.record_and_claim('fake-rc-stopped', 'PostToolUse', null, 'Reading `x`', null, 'toolu_fake_rc_2', 'Read'),
  '{"live": false}'::jsonb,
  'a stopped session: {"live": false}, as the Edge Function replied');
select is(
  public.record_and_claim('fake-rc-unknown', 'UserPromptSubmit', 'prompt', 'Fake prompt'),
  '{"live": false}'::jsonb,
  'a session never shared: {"live": false}');
select is(
  (select count(*)::int from public.steps where tool_use_id = 'toolu_fake_rc_2'),
  0,
  'and no step is recorded for it');
select throws_ok(
  $$select public.record_and_claim('fake-rc-session', 'UserPromptSubmit', 'bogus', 'Fake')$$,
  '22023', null,
  'an event record_step refuses is refused the same way (22023, a 400)');
reset role;

select * from finish();
rollback;
