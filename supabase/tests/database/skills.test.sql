-- The project's skills, picked from the live page (#78, Stage 5):
-- start_sharing stores the list the plugin sends (checked by valid_skills),
-- viewers with a live link read it, send_steer takes a skill only from that
-- list (a skill request may have no note), and claim_steers hands the skill
-- out. Browsers can't call the server's functions. Run with
-- `supabase test db`.
--
-- Browsers are simulated as in access.test.sql. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-skills-session (shared with two skills),
--                    fake-skills-plain (shared, no list)
--   users            noor (watches both), rami (never joins)

begin;
create extension if not exists pgtap with schema extensions;

select plan(29);

select has_function('public', 'start_sharing', array['text', 'text', 'jsonb', 'uuid'], 'start_sharing takes the skill list (and, since #59, the host)');
select hasnt_function('public', 'start_sharing', array['text', 'text'], 'the old start_sharing is gone');
select has_function('public', 'send_steer', array['uuid', 'text', 'text'], 'send_steer takes a skill');
select hasnt_function('public', 'send_steer', array['uuid', 'text'], 'the old send_steer is gone');
select has_column('public', 'sessions', 'skills', 'sessions.skills exists');
select has_column('public', 'steers', 'skill', 'steers.skill exists');

-- ---------------------------------------------------------------------------
-- valid_skills
-- ---------------------------------------------------------------------------

select ok(public.valid_skills('[]'), 'an empty list is valid');
select ok(public.valid_skills('[{"name": "pre-pr-audit", "description": "Fake audit"}, {"name": "clean-ui"}]'),
  'names with descriptions, or without');
select ok(not public.valid_skills('{}'), 'not an array');
select ok(not public.valid_skills('[{"name": "Pre PR"}]'), 'a name not shaped like a skill name');
select ok(not public.valid_skills('[{"name": "tap-in:collaborate"}]'), 'a plugin skill''s name');
select ok(not public.valid_skills('[{"name": "a"}, {"name": "a"}]'), 'a name twice');
select ok(not public.valid_skills(jsonb_build_array(jsonb_build_object('name', 'a', 'description', repeat('x', 301)))),
  'a description over 300 characters');
select ok(not public.valid_skills('[{"name": "a", "path": "/x"}]'), 'a field beyond name and description');
select ok(not public.valid_skills((select jsonb_agg(jsonb_build_object('name', 's' || i)) from generate_series(1, 31) i)),
  'more than 30');

-- ---------------------------------------------------------------------------
-- Starting: the list is stored, and a share started again takes the new one
-- ---------------------------------------------------------------------------

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000f801', true),  -- noor
  ('00000000-0000-4000-8000-00000000f802', true);  -- rami

set local role service_role;
select set_config('test.s1', (select row_to_json(r)::text from public.start_sharing('fake-skills-session', 'demo-app',
  '[{"name": "old-skill", "description": "Fake old"}]') r), true);
select set_config('test.s1', (select row_to_json(r)::text from public.start_sharing('fake-skills-session', 'demo-app',
  '[{"name": "pre-pr-audit", "description": "Fake audit"}, {"name": "clean-ui", "description": "Fake UI pass"}]') r), true);
select set_config('test.s2', (select row_to_json(r)::text from public.start_sharing('fake-skills-plain', 'plain-app') r), true);
select is((current_setting('test.s1')::json->>'reused')::boolean, true, 'starting again keeps the link');
select is((select skills from public.sessions where claude_session_id = 'fake-skills-session'),
  '[{"name": "pre-pr-audit", "description": "Fake audit"}, {"name": "clean-ui", "description": "Fake UI pass"}]'::jsonb,
  'and takes the new list');
select is((select skills from public.sessions where claude_session_id = 'fake-skills-plain'), '[]'::jsonb,
  'no list: empty');
select throws_ok($$select * from public.start_sharing('fake-skills-bad', 'x', '[{"name": "Not A Skill"}]')$$, '22023', null,
  'start_sharing refuses a bad list');
reset role;

-- ---------------------------------------------------------------------------
-- Browsers
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.start_sharing('fake-skills-anon', 'x', '[]')$$, '42501', null,
  'anon cannot call start_sharing');
reset role;

-- Rami never joined: no row, so no list.
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000f802", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select is((select count(*) from public.sessions)::int, 0, 'a browser with no link reads no session, so no skills');
select throws_ok($$select public.valid_skills('[]')$$, '42501', null, 'a browser cannot call valid_skills');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000f801", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select public.join_session(current_setting('test.s1')::json->>'token', 'Noor');
select public.join_session(current_setting('test.s2')::json->>'token', 'Noor');
select is((select jsonb_array_length(skills) from public.sessions where id = (current_setting('test.s1')::json->>'session_id')::uuid),
  2, 'a viewer reads the session''s skills');

select is((select skill from public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, '', 'pre-pr-audit')),
  'pre-pr-audit', 'a skill request with no note of its own');
select is((select body from public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, '  Fake: check the form too  ', 'clean-ui')),
  'Fake: check the form too', 'a skill request with a note');
select throws_ok(format('select * from public.send_steer(%L, %L, %L)', current_setting('test.s1')::json->>'session_id', 'x', 'pr-architecture-review'),
  '22023', null, 'a skill not in the session''s list is refused');
select throws_ok(format('select * from public.send_steer(%L, %L, %L)', current_setting('test.s2')::json->>'session_id', '', 'pre-pr-audit'),
  '22023', null, 'another session''s skill is refused');
select throws_ok(format('select * from public.send_steer(%L, %L)', current_setting('test.s2')::json->>'session_id', '  '),
  '23514', null, 'a plain note still needs text');
reset role;

-- ---------------------------------------------------------------------------
-- Claiming hands the skill out
-- ---------------------------------------------------------------------------

set local role service_role;
select results_eq(
  $$select skill, body from public.claim_steers('fake-skills-session', '00000000-0000-4000-8000-00000000f8c1') order by steer_id$$,
  $$values ('pre-pr-audit'::text, ''::text), ('clean-ui'::text, 'Fake: check the form too'::text)$$,
  'claim_steers returns each steer''s skill');
reset role;

select * from finish();
rollback;
