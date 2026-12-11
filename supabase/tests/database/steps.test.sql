-- record_step (#5, #6): the live timeline. Run with `supabase test db`.
-- #6 adds `content` (the redacted prompt, output or error) and Claude's reply
-- at Stop.
--
-- The server is `service_role` (the Edge Function's secret key). Browsers are
-- simulated as in access.test.sql. Inside one transaction now() doesn't move,
-- so times can be compared exactly. All data is fake.
--
-- Fake ids:
--   Claude session   fake-steps-session (shared, later stopped)
--   prompts          prompt-1 (plus a queued prompt with the same id), prompt-2, prompt-3
--   tools            toolu_fake_read, _lost_pre, _fail, _sub, _main, _next, _late, _before_reply
--   user             noor (a browser with no link)

begin;
create extension if not exists pgtap with schema extensions;

select plan(57);

select has_function('public', 'record_step',
  array['text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'integer', 'text'],
  'record_step exists, with p_content');
select hasnt_function('public', 'record_step',
  array['text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'integer'],
  'the #5 record_step, without p_content, is gone');
select has_column('public', 'steps', 'prompt_id', 'steps has prompt_id');
select has_column('public', 'steps', 'content', 'steps has content');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000dd01', true);  -- noor

-- ---------------------------------------------------------------------------
-- Browsers can't call it
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select public.record_step('fake-steps-session', 'Stop')$$,
  '42501', null, 'anon cannot call record_step');
reset role;

select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-4000-8000-00000000dd01", "role": "authenticated", "is_anonymous": true}', true);
set local role authenticated;
select throws_ok($$select public.record_step('fake-steps-session', 'Stop')$$,
  '42501', null, 'a signed-in browser cannot call record_step');
reset role;

-- ---------------------------------------------------------------------------
-- Not shared: nothing is recorded
-- ---------------------------------------------------------------------------

set local role service_role;

select set_config('test.before', (select count(*)::text from public.steps), true);
select is(
  public.record_step('fake-never-shared', 'UserPromptSubmit', p_kind => 'prompt', p_summary => 'Host sent a prompt'),
  null, 'unknown session: records nothing');
select is((select count(*)::text from public.steps), current_setting('test.before'), 'unknown session: no rows');

select lives_ok($$select * from public.start_sharing('fake-steps-session', 'demo-app')$$, 'start sharing');
select set_config('test.sid',
  (select id::text from public.sessions where claude_session_id = 'fake-steps-session'), true);

-- ---------------------------------------------------------------------------
-- Bad input
-- ---------------------------------------------------------------------------

select throws_ok($$select public.record_step('fake-steps-session', 'SessionStart')$$,
  '22023', null, 'an event that makes no step is refused');
select throws_ok(
  $$select public.record_step('fake-steps-session', 'UserPromptSubmit', p_kind => 'tool', p_summary => 'x')$$,
  '22023', null, 'a prompt event must be a prompt or a notice');
select throws_ok(
  $$select public.record_step('fake-steps-session', 'UserPromptSubmit', p_kind => 'reply', p_summary => 'x')$$,
  '22023', null, 'a prompt event cannot be a reply');
select throws_ok(
  $$select public.record_step('fake-steps-session', 'Stop', p_kind => 'prompt', p_summary => 'x')$$,
  '22023', null, 'Stop records a reply or nothing');
select throws_ok(
  $$select public.record_step('fake-steps-session', 'Stop', p_kind => 'reply')$$,
  '22023', null, 'a reply needs a summary');
select throws_ok(
  $$select public.record_step('fake-steps-session', 'PreToolUse', p_kind => 'reply', p_summary => 'x', p_tool_use_id => 'toolu_x')$$,
  '22023', null, 'a tool event has no kind');
select throws_ok(
  $$select public.record_step('fake-steps-session', 'PreToolUse', p_summary => 'Reading x')$$,
  '22023', null, 'a tool step needs a tool_use_id');
select throws_ok(
  $$select public.record_step('fake-steps-session', 'PreToolUse', p_tool_use_id => 'toolu_x')$$,
  '22023', null, 'a tool step needs a summary');

-- ---------------------------------------------------------------------------
-- A prompt, then a tool that starts and finishes
-- ---------------------------------------------------------------------------

select isnt(
  public.record_step('fake-steps-session', 'UserPromptSubmit', p_kind => 'prompt',
    p_summary => 'Add a sign-up form (fake)', p_prompt_id => 'prompt-1',
    p_content => E'Add a sign-up form (fake)\nwith a [REDACTED] key'),
  null, 'prompt: returns the step id');
select is(
  (select row(kind, summary, prompt_id, status, agent_id, content)::text from public.steps
    where kind = 'prompt' and session_id = current_setting('test.sid')::uuid),
  row('prompt', 'Add a sign-up form (fake)', 'prompt-1', null::text, null::text,
      E'Add a sign-up form (fake)\nwith a [REDACTED] key')::text,
  'prompt: recorded with its prompt_id, its text in content, and no status');

select set_config('test.read', public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Reading `src/signup.tsx`', p_tool_use_id => 'toolu_fake_read', p_tool_name => 'Read',
  p_prompt_id => 'prompt-1')::text, true);
select is(
  (select row(kind, status, tool_name, finished_at is null)::text from public.steps
    where tool_use_id = 'toolu_fake_read'),
  row('tool', 'running', 'Read', true)::text,
  'PreToolUse: a running tool step');

select is(
  public.record_step('fake-steps-session', 'PreToolUse', p_summary => 'Reading again',
    p_tool_use_id => 'toolu_fake_read', p_tool_name => 'Read', p_prompt_id => 'prompt-1')::text,
  current_setting('test.read'),
  'a repeated PreToolUse returns the same step');
select is((select count(*)::int from public.steps where tool_use_id = 'toolu_fake_read'), 1,
  'a repeated PreToolUse adds no row');

select lives_ok($$select public.record_step('fake-steps-session', 'PostToolUse',
  p_summary => 'Reading `src/signup.tsx`', p_detail => '3 lines', p_tool_use_id => 'toolu_fake_read',
  p_tool_name => 'Read', p_prompt_id => 'prompt-1', p_duration_ms => 4)$$, 'PostToolUse');
select is(
  (select row(status, detail, duration_ms, finished_at = now(), summary)::text from public.steps
    where tool_use_id = 'toolu_fake_read'),
  row('done', '3 lines', 4, true, 'Reading `src/signup.tsx`')::text,
  'PostToolUse: done, with its result and duration; the summary is kept');
select is((select content from public.steps where tool_use_id = 'toolu_fake_read'), null,
  'PostToolUse without content: none stored');

select lives_ok($$select public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Reading `src/signup.tsx`', p_tool_use_id => 'toolu_fake_read', p_tool_name => 'Read')$$,
  'a late PreToolUse after the step finished');
select is((select status from public.steps where tool_use_id = 'toolu_fake_read'), 'done',
  'a late PreToolUse never resets a finished step');

-- The PreToolUse request was lost: PostToolUse still records the step.
select lives_ok($$select public.record_step('fake-steps-session', 'PostToolUse',
  p_summary => 'Running `sleep 2 && echo done`', p_tool_use_id => 'toolu_fake_lost_pre', p_tool_name => 'Bash',
  p_prompt_id => 'prompt-1', p_duration_ms => 2000, p_content => E'done\n')$$, 'PostToolUse with no PreToolUse');
select is(
  (select row(status, finished_at - started_at, content)::text from public.steps where tool_use_id = 'toolu_fake_lost_pre'),
  row('done', interval '2 seconds', E'done\n')::text,
  'PostToolUse with no PreToolUse: inserted with its output, started its duration before now');

-- A failed tool.
select lives_ok($$select public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Running: List a folder', p_tool_use_id => 'toolu_fake_fail', p_tool_name => 'Bash',
  p_prompt_id => 'prompt-1')$$, 'PreToolUse before a failure');
select lives_ok($$select public.record_step('fake-steps-session', 'PostToolUseFailure',
  p_summary => 'Running: List a folder', p_detail => 'Failed (exit 1)', p_tool_use_id => 'toolu_fake_fail',
  p_tool_name => 'Bash', p_prompt_id => 'prompt-1', p_duration_ms => 11,
  p_content => E'Exit code 1\nls: fake-folder: No such file or directory')$$, 'PostToolUseFailure');
select is(
  (select row(status, detail, duration_ms, content)::text from public.steps where tool_use_id = 'toolu_fake_fail'),
  row('failed', 'Failed (exit 1)', 11, E'Exit code 1\nls: fake-folder: No such file or directory')::text,
  'PostToolUseFailure: failed, with its result and the error text');

-- ---------------------------------------------------------------------------
-- Steps that never finish: the next prompt and Stop
-- ---------------------------------------------------------------------------

-- A subagent's step and a main-agent step, both running.
select lives_ok($$select public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Reading `src/api.ts`', p_tool_use_id => 'toolu_fake_sub', p_tool_name => 'Read',
  p_agent_id => 'agent-fake-1', p_prompt_id => 'prompt-1')$$, 'a subagent step starts');
select lives_ok($$select public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Running: Wait thirty seconds', p_tool_use_id => 'toolu_fake_main', p_tool_name => 'Bash',
  p_prompt_id => 'prompt-1')$$, 'a main-agent step starts');

-- A prompt queued while the tool runs keeps the same prompt_id: nothing closes.
select lives_ok($$select public.record_step('fake-steps-session', 'UserPromptSubmit', p_kind => 'prompt',
  p_summary => 'Host sent a prompt', p_prompt_id => 'prompt-1')$$, 'a queued prompt');
select is((select status from public.steps where tool_use_id = 'toolu_fake_main'), 'running',
  'a queued prompt (same prompt_id) does not close the running step');

-- A new prompt (after Esc or a denial) closes earlier prompts' main-agent steps.
select lives_ok($$select public.record_step('fake-steps-session', 'UserPromptSubmit', p_kind => 'prompt',
  p_summary => 'Host sent a prompt', p_prompt_id => 'prompt-2')$$, 'a new prompt');
select is(
  (select row(status, detail, finished_at = now())::text from public.steps where tool_use_id = 'toolu_fake_main'),
  row('failed', 'Didn''t finish', true)::text,
  'a new prompt closes the earlier running step as "Didn''t finish"');
select is((select status from public.steps where tool_use_id = 'toolu_fake_sub'), 'running',
  'a new prompt leaves subagent steps alone');

-- If the closed step's PostToolUse arrives after all, it sets the final state.
select lives_ok($$select public.record_step('fake-steps-session', 'PostToolUse',
  p_summary => 'Running: Wait thirty seconds', p_tool_use_id => 'toolu_fake_main', p_tool_name => 'Bash',
  p_prompt_id => 'prompt-1', p_duration_ms => 30000, p_content => 'fake late output')$$,
  'a late PostToolUse for a closed step');
select is(
  (select row(status, detail, duration_ms, content)::text from public.steps where tool_use_id = 'toolu_fake_main'),
  row('done', null::text, 30000, 'fake late output')::text,
  'a late PostToolUse sets the final state and output on a closed step');

-- Stop closes every main-agent step still running.
select lives_ok($$select public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Writing `notes.txt`', p_tool_use_id => 'toolu_fake_next', p_tool_name => 'Write',
  p_prompt_id => 'prompt-2')$$, 'a step that will be denied');
select is(public.record_step('fake-steps-session', 'Stop'), null, 'Stop returns no step');
select is((select row(status, detail)::text from public.steps where tool_use_id = 'toolu_fake_next'),
  row('failed', 'Didn''t finish')::text, 'Stop closes the main agent''s running step');
select is((select status from public.steps where tool_use_id = 'toolu_fake_sub'), 'running',
  'Stop leaves subagent steps alone');
select is((select count(*)::int from public.steps
            where kind = 'reply' and session_id = current_setting('test.sid')::uuid), 0,
  'Stop without a reply adds no row');

-- A task notification is a notice, and closes nothing.
select lives_ok($$select public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Running: Wait', p_tool_use_id => 'toolu_fake_late', p_tool_name => 'Bash',
  p_prompt_id => 'prompt-2')$$, 'another running step');
select lives_ok($$select public.record_step('fake-steps-session', 'UserPromptSubmit', p_kind => 'notice',
  p_summary => 'A background task finished', p_prompt_id => 'prompt-3')$$, 'a task notification');
select is((select status from public.steps where tool_use_id = 'toolu_fake_late'), 'running',
  'a notice does not close running steps');

-- Stop with Claude's reply: closes running steps first, then adds the reply.
select lives_ok($$select public.record_step('fake-steps-session', 'PreToolUse',
  p_summary => 'Editing `src/signup.tsx`', p_tool_use_id => 'toolu_fake_before_reply', p_tool_name => 'Edit',
  p_prompt_id => 'prompt-3')$$, 'a step running when the turn ends');
select isnt(
  public.record_step('fake-steps-session', 'Stop', p_kind => 'reply', p_summary => 'Added the sign-up form.',
    p_prompt_id => 'prompt-3', p_content => E'Added the sign-up form.\n\n- `src/signup.tsx`'),
  null, 'Stop with a reply returns its step id');
select is(
  (select row(kind, summary, content, prompt_id, status, agent_id, tool_use_id)::text from public.steps
    where kind = 'reply' and session_id = current_setting('test.sid')::uuid),
  row('reply', 'Added the sign-up form.', E'Added the sign-up form.\n\n- `src/signup.tsx`', 'prompt-3',
      null::text, null::text, null::text)::text,
  'the reply is recorded with its text and prompt_id, and no status');
select is((select row(status, detail)::text from public.steps where tool_use_id = 'toolu_fake_before_reply'),
  row('failed', 'Didn''t finish')::text, 'Stop with a reply still closes running steps');

-- Everything is in the order it happened.
select is(
  (select array_agg(coalesce(tool_use_id, kind) order by id) from public.steps
    where session_id = current_setting('test.sid')::uuid),
  array['sharing', 'prompt', 'toolu_fake_read', 'toolu_fake_lost_pre', 'toolu_fake_fail', 'toolu_fake_sub',
        'toolu_fake_main', 'prompt', 'prompt', 'toolu_fake_next', 'toolu_fake_late', 'notice',
        'toolu_fake_before_reply', 'reply'],
  'steps are in the order they happened, from the start of sharing (#79), the reply after the turn''s steps');

-- ---------------------------------------------------------------------------
-- Stopped: nothing more is recorded
-- ---------------------------------------------------------------------------

select lives_ok($$select public.stop_sharing('fake-steps-session')$$, 'stop sharing');
select is(
  public.record_step('fake-steps-session', 'UserPromptSubmit', p_kind => 'prompt',
    p_summary => 'Host sent a prompt', p_prompt_id => 'prompt-4'),
  null, 'after stopping: records nothing');
select is(
  public.record_step('fake-steps-session', 'Stop', p_kind => 'reply', p_summary => 'Done.', p_prompt_id => 'prompt-4'),
  null, 'after stopping: records no reply');

reset role;

select * from finish();
rollback;
