-- Delivering steers to Claude (#14), the way answers are delivered (#10):
-- claim_steers leases a session's undelivered steers (at most 3, oldest
-- first) under the claim id the Edge Function gives it; ack_steers marks a
-- claim delivered; a lease that runs out without an ack is claimed again,
-- marked repeat. Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-steer-session (shared), fake-steer-other (shared),
--                    fake-steer-stopped (shared, steered, then stopped),
--                    fake-steer-unknown (never shared)
--   users            noor (watches all three)

begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

select has_function('public', 'claim_steers', array['text', 'uuid'], 'claim_steers exists');
select has_function('public', 'ack_steers', array['text', 'uuid'], 'ack_steers exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000ef01', true);  -- noor

-- ---------------------------------------------------------------------------
-- Browsers can't call either
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.claim_steers('fake-steer-session', gen_random_uuid())$$, '42501', null,
  'anon cannot call claim_steers');
select throws_ok($$select public.ack_steers('fake-steer-session', gen_random_uuid())$$, '42501', null,
  'anon cannot call ack_steers');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ef01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select * from public.claim_steers('fake-steer-session', gen_random_uuid())$$, '42501', null,
  'a signed-in browser cannot call claim_steers');
select throws_ok($$select public.ack_steers('fake-steer-session', gen_random_uuid())$$, '42501', null,
  'a signed-in browser cannot call ack_steers');
reset role;

-- ---------------------------------------------------------------------------
-- Fake sessions and steers
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.s1', (select row_to_json(r)::text from public.start_sharing('fake-steer-session', 'demo-app') r), true);
select set_config('test.s2', (select row_to_json(r)::text from public.start_sharing('fake-steer-other', 'other-app') r), true);
select set_config('test.s3', (select row_to_json(r)::text from public.start_sharing('fake-steer-stopped', 'old-app') r), true);
reset role;

-- Noor joins all three and sends four steers to the first, one to each other.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000ef01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.join_session(current_setting('test.s1')::json->>'token', 'Noor');
select public.join_session(current_setting('test.s2')::json->>'token', 'Noor');
select public.join_session(current_setting('test.s3')::json->>'token', 'Noor');
select public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, 'Fake steer one');
select public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, '  Fake steer two  ');
select public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, 'Fake steer three');
select public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, 'Fake steer four');
select public.send_steer((current_setting('test.s2')::json->>'session_id')::uuid, 'Fake other steer');
select public.send_steer((current_setting('test.s3')::json->>'session_id')::uuid, 'Fake old steer');
select throws_ok(
  $$update public.steers set delivered_at = now()$$, '42501', null,
  'a browser still cannot mark a steer delivered itself');
reset role;

set local role service_role;
select stop_sharing('fake-steer-stopped');

-- ---------------------------------------------------------------------------
-- Claiming
-- ---------------------------------------------------------------------------

select set_config('test.c1', gen_random_uuid()::text, true);
create temporary table claim1 on commit drop as
  select * from public.claim_steers('fake-steer-session', current_setting('test.c1')::uuid);

select is((select array_agg(body order by steer_id) from claim1),
  array['Fake steer one', 'Fake steer two', 'Fake steer three'],
  'claims the three oldest steers of this session, trimmed');
select is((select array_agg(distinct author_name) from claim1), array['Noor'], 'each carries its author''s name');
select ok((select bool_and(not repeat) from claim1), 'none is a repeat');
select ok((select bool_and(created_at is not null) from claim1), 'each carries when it was sent');
select is(
  (select count(*)::int from public.steers
    where claim_id = current_setting('test.c1')::uuid and claimed_at is not null and delivered_at is null),
  3, 'claimed under the given claim id, not yet delivered');

select set_config('test.c2', gen_random_uuid()::text, true);
create temporary table claim2 on commit drop as
  select * from public.claim_steers('fake-steer-session', current_setting('test.c2')::uuid);
select is((select array_agg(body) from claim2), array['Fake steer four'],
  'a second claim inside the lease gets only the steer left');
select is((select count(*)::int from public.claim_steers('fake-steer-session', gen_random_uuid())), 0,
  'a third claim gets nothing');
select is((select count(*)::int from public.claim_steers('fake-steer-unknown', gen_random_uuid())), 0,
  'an unknown session claims nothing');
select is((select count(*)::int from public.claim_steers('fake-steer-stopped', gen_random_uuid())), 0,
  'an ended session claims nothing');
select ok(
  (select claimed_at is null from public.steers where body = 'Fake old steer'),
  'the ended session''s steer was left alone');
select throws_ok($$select * from public.claim_steers('fake-steer-session', null)$$, '22023', null,
  'a claim needs a claim id');

-- ---------------------------------------------------------------------------
-- Acknowledging
-- ---------------------------------------------------------------------------

select is(public.ack_steers('fake-steer-session', gen_random_uuid()), 0, 'a wrong claim id acks nothing');
select is(public.ack_steers('fake-steer-other', current_setting('test.c1')::uuid), 0,
  'another session''s id acks nothing');
select is(public.ack_steers('fake-steer-session', current_setting('test.c1')::uuid), 3, 'the ack marks the claim''s three delivered');
select is(
  (select count(*)::int from public.steers where claim_id = current_setting('test.c1')::uuid and delivered_at is not null),
  3, 'delivered_at is set');
select is(public.ack_steers('fake-steer-session', current_setting('test.c1')::uuid), 0, 'acking again changes nothing');
select is((select count(*)::int from public.claim_steers('fake-steer-session', gen_random_uuid())), 0,
  'a delivered steer is never claimed again');

-- Steer four's lease runs out before its ack: it's claimed again, as a repeat.
update public.steers set claimed_at = now() - interval '61 seconds' where body = 'Fake steer four';
select set_config('test.c3', gen_random_uuid()::text, true);
create temporary table claim3 on commit drop as
  select * from public.claim_steers('fake-steer-session', current_setting('test.c3')::uuid);
select is((select array_agg(body) from claim3), array['Fake steer four'], 'a lapsed lease is claimed again');
select ok((select bool_and(repeat) from claim3), 'marked repeat: an earlier claim was never acknowledged');
select is(public.ack_steers('fake-steer-session', current_setting('test.c2')::uuid), 0,
  'the old claim no longer holds it');
select is(public.ack_steers('fake-steer-session', current_setting('test.c3')::uuid), 1, 'the new claim acks it');

-- An ack after the session stopped still counts: Claude already has the steer.
select set_config('test.c4', gen_random_uuid()::text, true);
select is((select count(*)::int from public.claim_steers('fake-steer-other', current_setting('test.c4')::uuid)), 1,
  'the other session''s steer is claimed');
select stop_sharing('fake-steer-other');
select is(public.ack_steers('fake-steer-other', current_setting('test.c4')::uuid), 1, 'and acked after its session stopped');
reset role;

select * from finish();
rollback;
