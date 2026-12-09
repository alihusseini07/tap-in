-- create_decision (#8): ask_teammate's brief becomes a decision row plus a
-- /d/ link, for a live session only. Run with `supabase test db`.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-ask-session (shared), fake-ask-other (shared),
--                    fake-ask-stopped (shared, then stopped),
--                    fake-ask-unknown (never shared)
--   tool calls       toolu_fake_ask_1 … toolu_fake_ask_5
--   users            mira (joins with the /d/ link)

begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

select has_function('public', 'create_decision',
  array['text', 'text', 'text', 'text', 'text', 'text', 'jsonb', 'text', 'text', 'jsonb', 'boolean'],
  'create_decision exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000dd01', true);  -- mira

-- ---------------------------------------------------------------------------
-- Browsers can't call it
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.create_decision('fake-ask-session', 'Q?', 'toolu_x', 'claude',
  'designer', null, '[]', null, null, '{}', false)$$,
  '42501', null, 'anon cannot call create_decision');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000dd01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select * from public.create_decision('fake-ask-session', 'Q?', 'toolu_x', 'claude',
  'designer', null, '[]', null, null, '{}', false)$$,
  '42501', null, 'a signed-in browser cannot call create_decision');
reset role;

-- ---------------------------------------------------------------------------
-- A live session: the row holds every brief field, plus a /d/ link
-- ---------------------------------------------------------------------------

set local role service_role;

select set_config('test.s', (select row_to_json(r)::text
  from public.start_sharing('fake-ask-session', 'demo-app') r), true);
select start_sharing('fake-ask-other', 'other-app');
select start_sharing('fake-ask-stopped', 'old-app');
select stop_sharing('fake-ask-stopped');

select throws_ok($$select * from public.create_decision('  ', 'Q?', 'toolu_x', 'claude',
  'designer', null, '[]', null, null, '{}', false)$$,
  '22023', null, 'refuses a blank session id');

select set_config('test.d1', (select row_to_json(r)::text from public.create_decision(
  'fake-ask-session', 'One-step or two-step sign-up?', 'toolu_fake_ask_1', 'claude', 'designer', 'Maya',
  '[{"label": "One-step", "tradeoff": "Faster, longer form"},
    {"label": "Two-step", "tradeoff": "Shorter screens, one more tap"}]',
  'One-step', 'Fewer drop-offs in the fake test data.',
  '{"why_you": "You own the sign-up flow.", "affects": ["src/signup.tsx"], "undo": "easy",
    "context": {"goal": "Add sign-up", "decisions_so_far": [{"what": "Email and password", "by": "Ali"}],
                "constraints": ["Ship by Friday"]},
    "evidence": [{"title": "Fake mockup", "body": "fake body"}]}',
  true) r), true);

select is((current_setting('test.d1')::json->>'reused')::boolean, false, 'a new decision');
select matches(current_setting('test.d1')::json->>'token', '^[A-Za-z0-9_-]{22}$',
  'returns a 22-character URL-safe token');

select is(
  (select row(d.session_id, d.source, d.role, d.assignee, d.question, d.recommendation,
              d.recommendation_reason, d.blocking, d.status, d.delivered_at is null)::text
     from public.decisions d where d.id = (current_setting('test.d1')::json->>'decision_id')::uuid),
  row((current_setting('test.s')::json->>'session_id')::uuid, 'claude', 'designer', 'Maya',
      'One-step or two-step sign-up?', 'One-step', 'Fewer drop-offs in the fake test data.',
      true, 'open', true)::text,
  'the row holds the session, source, people, question, recommendation and blocking; open'
);
select is(
  (select d.options->1->>'label' from public.decisions d where d.tool_use_id = 'toolu_fake_ask_1'),
  'Two-step', 'the row holds the options');
select is(
  (select d.brief->'context'->'decisions_so_far'->0->>'by' from public.decisions d
    where d.tool_use_id = 'toolu_fake_ask_1'),
  'Ali', 'the row holds the brief');
select is(
  (select row(l.session_id, l.decision_id, l.revoked_at is null)::text from public.links l
    where l.token = current_setting('test.d1')::json->>'token'),
  row((current_setting('test.s')::json->>'session_id')::uuid,
      (current_setting('test.d1')::json->>'decision_id')::uuid, true)::text,
  'the link is a live /d/ link for this decision'
);

-- ---------------------------------------------------------------------------
-- Idempotent on the tool call's id
-- ---------------------------------------------------------------------------

select set_config('test.d1b', (select row_to_json(r)::text from public.create_decision(
  'fake-ask-session', 'One-step or two-step sign-up?', 'toolu_fake_ask_1', 'claude', 'designer', 'Maya',
  '[]', null, null, '{}', false) r), true);

select is((current_setting('test.d1b')::json->>'reused')::boolean, true, 'a repeat is reused');
select is(current_setting('test.d1b')::json->>'decision_id', current_setting('test.d1')::json->>'decision_id',
  'a repeat returns the same decision');
select is(current_setting('test.d1b')::json->>'token', current_setting('test.d1')::json->>'token',
  'a repeat returns the same link');
select is((select count(*)::int from public.decisions where tool_use_id = 'toolu_fake_ask_1'), 1,
  'a repeat adds no row');
select is((select count(*)::int from public.links
            where decision_id = (current_setting('test.d1')::json->>'decision_id')::uuid), 1,
  'a repeat adds no link');

select throws_ok($$select * from public.create_decision('fake-ask-other', 'Q?', 'toolu_fake_ask_1', 'claude',
  'designer', null, '[]', null, null, '{}', false)$$,
  '22023', null, 'a call id from another session is refused');

-- No tool call id (the host's /ask-teammate, #11): a new decision. The other
-- parameters' defaults: no options, an empty brief, not blocking.
select set_config('test.d2', (select row_to_json(r)::text from public.create_decision(
  'fake-ask-session', 'Ship it?', p_source => 'host') r), true);
select is((select row(source, role, tool_use_id, options, brief)::text from public.decisions
            where id = (current_setting('test.d2')::json->>'decision_id')::uuid),
  row('host', null::text, null::text, '[]'::jsonb, '{}'::jsonb)::text,
  'with only the question: empty options and brief');

-- ---------------------------------------------------------------------------
-- Only for a live session
-- ---------------------------------------------------------------------------

select is((select count(*)::int from public.create_decision('fake-ask-stopped', 'Q?', 'toolu_fake_ask_2',
  'claude', 'designer', null, '[]', null, null, '{}', false)), 0,
  'an ended session gets no decision');
select is((select count(*)::int from public.create_decision('fake-ask-unknown', 'Q?', 'toolu_fake_ask_3',
  'claude', 'designer', null, '[]', null, null, '{}', false)), 0,
  'an unknown session gets no decision');
select is((select count(*)::int from public.decisions where tool_use_id in ('toolu_fake_ask_2', 'toolu_fake_ask_3')), 0,
  'and nothing is written for them');
select is((select count(*)::int from public.sessions where claude_session_id = 'fake-ask-unknown'), 0,
  'an unknown session is not created');

-- ---------------------------------------------------------------------------
-- Bad input
-- ---------------------------------------------------------------------------

select throws_ok($$select * from public.create_decision('fake-ask-session', 'Q?', 'toolu_fake_ask_4', 'claude',
  'designer', null, '[{"label": "A"}, {"label": "B"}]', 'C', null, '{}', false)$$,
  '22023', null, 'a recommendation that is not an option''s label is refused');
select throws_ok($$select * from public.create_decision('fake-ask-session', 'Q?', 'toolu_fake_ask_4', 'claude',
  'designer', null, '[{"label": ""}]', null, null, '{}', false)$$,
  '23514', null, 'a blank option label is refused');
select throws_ok($$select * from public.create_decision('fake-ask-session', '', 'toolu_fake_ask_4', 'claude',
  'designer', null, '[]', null, null, '{}', false)$$,
  '23514', null, 'an empty question is refused');
select throws_ok($$select * from public.create_decision('fake-ask-session', 'Q?', 'toolu_fake_ask_4', 'claude',
  'designer', null, '[]', null, null, '[]', false)$$,
  '23514', null, 'a brief that is not an object is refused');
select throws_ok($$select * from public.create_decision('fake-ask-session', 'Q?', 'toolu_fake_ask_4', 'robot',
  'designer', null, '[]', null, null, '{}', false)$$,
  '23514', null, 'an unknown source is refused');
select is((select count(*)::int from public.decisions where tool_use_id = 'toolu_fake_ask_4'), 0,
  'bad input writes nothing');

-- ---------------------------------------------------------------------------
-- The /d/ link opens the session, and stopping revokes it
-- ---------------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000dd01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select is((select decision_id from public.join_session(current_setting('test.d1')::json->>'token', 'Mira')),
  (current_setting('test.d1')::json->>'decision_id')::uuid,
  'joining with the /d/ link returns the decision');
select is((select question from public.decisions
            where id = (current_setting('test.d1')::json->>'decision_id')::uuid),
  'One-step or two-step sign-up?', 'and the browser can read it');
reset role;

set local role service_role;
select stop_sharing('fake-ask-session');
select isnt((select revoked_at from public.links where token = current_setting('test.d1')::json->>'token'),
  null, 'stopping sharing revokes the /d/ link');
reset role;

select * from finish();
rollback;
