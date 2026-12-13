-- What viewers can do (#71): an account's switches (answer permission
-- prompts, answer Claude's questions, send notes), copied onto the host's
-- sessions and enforced by the browser functions. The host's own account is
-- never limited. Run with `supabase test db`.
-- Plan: docs/plans/2026-12-13-71-viewer-permissions.md.
--
-- Fake ids:
--   users            host 71a01 (account), other 71a02 (account),
--                    noor 71a03 (anonymous viewer)
--   Claude sessions  fake-vp-a (host, shared before any setting),
--                    fake-vp-b (host, shared after), fake-vp-c (no host),
--                    fake-vp-d (host, stopped before the change)

begin;
create extension if not exists pgtap with schema extensions;

select plan(44);

select has_table('public', 'viewer_permissions', 'viewer_permissions exists');
select has_function('public', 'set_viewer_permissions', array['boolean', 'boolean', 'boolean'],
  'set_viewer_permissions exists');
select ok(not has_function_privilege('anon', 'public.set_viewer_permissions(boolean, boolean, boolean)', 'execute'),
  'anon cannot call set_viewer_permissions');
select ok(not has_function_privilege('authenticated', 'public.viewer_may(uuid, text)', 'execute'),
  'browsers cannot call viewer_may');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000071a01', false),
  ('00000000-0000-4000-8000-000000071a02', false),
  ('00000000-0000-4000-8000-000000071a03', true);
update auth.users set email = 'fake-' || right(id::text, 4) || '@example.com', email_confirmed_at = now()
 where id::text in ('00000000-0000-4000-8000-000000071a01', '00000000-0000-4000-8000-000000071a02');
insert into public.profiles (user_id, display_name) values
  ('00000000-0000-4000-8000-000000071a01', 'Ali (fake)'),
  ('00000000-0000-4000-8000-000000071a02', 'Sam (fake)');

create function pg_temp.as_user(p_id text, p_anonymous boolean default false) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- The three columns of a session, as text: "prompts,questions,notes".
create function pg_temp.switches(p_session text) returns text
language sql as $$
  select concat_ws(',', s.viewers_answer_prompts, s.viewers_answer_questions, s.viewers_send_notes)
    from public.sessions s where s.id = (current_setting(p_session)::json->>'session_id')::uuid
$$;

-- ---------------------------------------------------------------------------
-- Sessions shared before any setting
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.a', (select row_to_json(r)::text from public.start_sharing(
  'fake-vp-a', 'app-a', '[{"name": "review", "description": "Fake review skill"}]',
  '00000000-0000-4000-8000-000000071a01') r), true);
select set_config('test.c', (select row_to_json(r)::text from public.start_sharing('fake-vp-c', 'app-c') r), true);
select set_config('test.d', (select row_to_json(r)::text from public.start_sharing(
  'fake-vp-d', 'app-d', null, '00000000-0000-4000-8000-000000071a01') r), true);
select stop_sharing('fake-vp-d');
reset role;

select is(pg_temp.switches('test.a'), 't,t,t', 'with no setting, a host''s session allows everything');
select is(pg_temp.switches('test.c'), 't,t,t', 'a session with no host allows everything');

-- ---------------------------------------------------------------------------
-- Who may change the switches
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000071a03', true);
set local role authenticated;
select throws_ok($$select public.set_viewer_permissions(false, false, false)$$, '28000', null,
  'an anonymous browser cannot set viewer permissions');
select throws_ok($$insert into public.viewer_permissions (user_id) values ('00000000-0000-4000-8000-000000071a03')$$,
  '42501', null, 'a browser cannot write the table directly');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000071a01');
set local role authenticated;
select throws_ok($$select public.set_viewer_permissions(null, true, true)$$, '22023', null,
  'every switch must be given');
select is((select concat_ws(',', r.answer_prompts, r.answer_questions, r.send_notes)
             from public.set_viewer_permissions(false, false, false) r),
  'f,f,f', 'the host turns everything off');
select is((select count(*)::int from public.viewer_permissions), 1, 'the host reads their own row');
select throws_ok($$update public.viewer_permissions set answer_prompts = true$$, '42501', null,
  'a browser cannot update the table directly');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000071a02');
set local role authenticated;
select is((select count(*)::int from public.viewer_permissions), 0, 'another account cannot read the host''s row');
select is((select concat_ws(',', r.answer_prompts, r.answer_questions, r.send_notes)
             from public.set_viewer_permissions(true, false, true) r),
  't,f,t', 'another account sets only its own row');
reset role;

select is((select concat_ws(',', p.answer_prompts, p.answer_questions, p.send_notes)
             from public.viewer_permissions p where p.user_id = '00000000-0000-4000-8000-000000071a01'),
  'f,f,f', 'the host''s row is unchanged by another account');

-- ---------------------------------------------------------------------------
-- Copied onto sessions
-- ---------------------------------------------------------------------------

select is(pg_temp.switches('test.a'), 'f,f,f', 'a change reaches the host''s live session at once');
select is(pg_temp.switches('test.c'), 't,t,t', 'a session with no host is unchanged');
select is((select concat_ws(',', s.viewers_answer_prompts, s.viewers_answer_questions, s.viewers_send_notes)
             from public.sessions s where s.claude_session_id = 'fake-vp-d'),
  't,t,t', 'a stopped session is unchanged');

set local role service_role;
select set_config('test.b', (select row_to_json(r)::text from public.start_sharing(
  'fake-vp-b', 'app-b', null, '00000000-0000-4000-8000-000000071a01') r), true);
reset role;
select is(pg_temp.switches('test.b'), 'f,f,f', 'a session shared later starts with the host''s switches');

select ok(has_column_privilege('authenticated', 'public.sessions', 'viewers_answer_prompts', 'select')
          and has_column_privilege('authenticated', 'public.sessions', 'viewers_answer_questions', 'select')
          and has_column_privilege('authenticated', 'public.sessions', 'viewers_send_notes', 'select'),
  'browsers can read the switches on a session');

-- ---------------------------------------------------------------------------
-- Asks waiting in session a
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.approval', (select r.decision_id::text
  from public.create_approval('fake-vp-a', 'toolu_fake_vp_1', 'Run `git push`?') r), true);
select set_config('test.approval2', (select r.decision_id::text
  from public.create_approval('fake-vp-a', 'toolu_fake_vp_2', 'Run `rm -rf dist`?') r), true);
select set_config('test.question', (select r.decision_id::text
  from public.create_questions('fake-vp-a', 'toolu_fake_vp_3',
    '[{"question": "Which color?", "multi_select": false, "options": [{"label": "Red"}, {"label": "Blue"}]}]') r), true);
select set_config('test.question2', (select r.decision_id::text
  from public.create_questions('fake-vp-a', 'toolu_fake_vp_4',
    '[{"question": "Which size?", "multi_select": false, "options": [{"label": "Small"}, {"label": "Large"}]}]') r), true);
select set_config('test.choice', (select r.decision_id::text from public.create_decision(
  'fake-vp-a', 'One-step or two-step sign-up?', 'toolu_fake_vp_5', 'claude', 'designer', null,
  '[{"label": "One-step"}, {"label": "Two-step"}]', 'One-step') r), true);
reset role;

-- ---------------------------------------------------------------------------
-- A viewer, with everything off
-- ---------------------------------------------------------------------------

select set_config('test.seen', session_last_seen((current_setting('test.a')::json->>'session_id')::uuid)::text, true);

select pg_temp.as_user('00000000-0000-4000-8000-000000071a03', true);
set local role authenticated;
select is((select r.is_host from public.join_session(current_setting('test.a')::json->>'token', 'Noor') r), false,
  'a viewer joins, and is not the host');
select is((select concat_ws(',', s.viewers_answer_prompts, s.viewers_answer_questions, s.viewers_send_notes)
             from public.sessions s where s.id = (current_setting('test.a')::json->>'session_id')::uuid),
  'f,f,f', 'the viewer reads the session''s switches');
select throws_ok(format($$select public.answer_decision(%L, 'approve')$$, current_setting('test.approval')),
  'TI403', null, 'with prompts off, a viewer cannot approve a permission prompt');
select throws_ok(format($$select public.answer_decision(%L, 'reject')$$, current_setting('test.approval')),
  'TI403', null, 'with prompts off, a viewer cannot deny one either');
select throws_ok(format($$select public.answer_question(%L, array['Red'])$$, current_setting('test.question')),
  'TI403', null, 'with questions off, a viewer cannot answer Claude''s question');
select throws_ok(format($$select public.send_steer(%L, 'Fake note')$$, current_setting('test.a')::json->>'session_id'),
  'TI403', null, 'with notes off, a viewer cannot send a note');
select throws_ok(format($$select public.send_steer(%L, '', 'review')$$, current_setting('test.a')::json->>'session_id'),
  'TI403', null, 'with notes off, a viewer cannot ask for a skill');
select is((select r.status from public.answer_decision(current_setting('test.choice')::uuid, 'Two-step', 'Fake note') r),
  'answered', 'a decision brief is still answerable, with its note');
reset role;

-- The host's own account, on the page.
select pg_temp.as_user('00000000-0000-4000-8000-000000071a01');
set local role authenticated;
select is((select r.is_host from public.join_session(current_setting('test.a')::json->>'token') r), true,
  'the host''s account joins, and is the host');
select is((select r.status from public.answer_decision(current_setting('test.approval')::uuid, 'approve') r),
  'answered', 'the host''s own account still answers a permission prompt');
select is((select r.status from public.answer_question(current_setting('test.question')::uuid, array['Blue']) r),
  'answered', 'the host''s own account still answers Claude''s question');
select is((select r.body from public.send_steer((current_setting('test.a')::json->>'session_id')::uuid, 'Fake host note') r),
  'Fake host note', 'the host''s own account still sends a note');
reset role;

-- ---------------------------------------------------------------------------
-- Turning one back on leaves the others off
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000071a01');
set local role authenticated;
select public.set_viewer_permissions(false, true, false);
reset role;
select is(pg_temp.switches('test.a'), 'f,t,f', 'turning questions back on reaches the session');

select pg_temp.as_user('00000000-0000-4000-8000-000000071a03', true);
set local role authenticated;
select is((select r.status from public.answer_question(current_setting('test.question2')::uuid, array['Small']) r),
  'answered', 'with questions on, a viewer answers Claude''s question');
select throws_ok(format($$select public.answer_decision(%L, 'approve')$$, current_setting('test.approval2')),
  'TI403', null, 'prompts stay off');
select throws_ok(format($$select public.send_steer(%L, 'Fake note')$$, current_setting('test.a')::json->>'session_id'),
  'TI403', null, 'notes stay off');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000071a01');
set local role authenticated;
select public.set_viewer_permissions(true, true, true);
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000071a03', true);
set local role authenticated;
select is((select r.status from public.answer_decision(current_setting('test.approval2')::uuid, 'approve') r),
  'answered', 'with prompts on, a viewer approves a permission prompt');
select is((select r.skill from public.send_steer((current_setting('test.a')::json->>'session_id')::uuid, '', 'review') r),
  'review', 'with notes on, a viewer asks for a skill');
reset role;

select is(session_last_seen((current_setting('test.a')::json->>'session_id')::uuid) > current_setting('test.seen')::timestamptz, false,
  'changing the switches does not count as the host being there');

-- ---------------------------------------------------------------------------
-- A session with no host, and a viewer who isn't in the session
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000071a01');
set local role authenticated;
select public.set_viewer_permissions(false, false, false);
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000071a03', true);
set local role authenticated;
select public.join_session(current_setting('test.c')::json->>'token', 'Noor');
select is((select r.body from public.send_steer((current_setting('test.c')::json->>'session_id')::uuid, 'Fake note') r),
  'Fake note', 'in a session with no host, a viewer still sends a note');
select throws_ok(format($$select public.send_steer(%L, 'Fake note')$$, current_setting('test.b')::json->>'session_id'),
  'P0002', null, 'someone who never joined gets "no such session", not "turned off"');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000071a02');
set local role authenticated;
select is((select r.is_host from public.join_session(current_setting('test.b')::json->>'token') r), false,
  'another account joins as a viewer');
select throws_ok(format($$select public.send_steer(%L, 'Fake note')$$, current_setting('test.b')::json->>'session_id'),
  'TI403', null, 'another account is limited like any viewer');
reset role;

-- ---------------------------------------------------------------------------
-- Deleting an account removes its switches
-- ---------------------------------------------------------------------------

delete from auth.users where id = '00000000-0000-4000-8000-000000071a02';
select is((select count(*)::int from public.viewer_permissions where user_id = '00000000-0000-4000-8000-000000071a02'), 0,
  'an account''s switches go with it');

select * from finish();
rollback;
