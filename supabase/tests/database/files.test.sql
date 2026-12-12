-- A shared session's file changes (#100): `files` (what changed, pushed by
-- Realtime) and `file_texts` (the redacted diff and whole file, fetched when
-- a viewer opens it). Written only by the Edge Function through
-- record_file; read by viewers with a live link; the text is deleted when
-- sharing stops. Run with `supabase test db`. All data is fake.
-- Plan: docs/plans/2026-12-11-100-file-panel.md.
--
-- Fake ids: sessions A = …f0a1 (live), B = …f0b1 (live), C = …f0c1 (ended);
-- users maya (live link to A), eve (no link), rita (only a revoked link to A).

begin;
create extension if not exists pgtap with schema extensions;

select plan(39);

select has_table('public', 'files', 'files exists');
select has_table('public', 'file_texts', 'file_texts exists');
select ok(
  exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'files'),
  'files is pushed by Realtime'
);
select ok(
  not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'file_texts'),
  'file_texts is not: its text is fetched when a viewer opens the file'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-00000000fa01', true),  -- maya
  ('00000000-0000-4000-8000-00000000fa02', true),  -- eve
  ('00000000-0000-4000-8000-00000000fa03', true);  -- rita

insert into public.sessions (id, claude_session_id, status) values
  ('00000000-0000-4000-8000-00000000f0a1', 'fake-files-session-a', 'live'),
  ('00000000-0000-4000-8000-00000000f0b1', 'fake-files-session-b', 'live'),
  ('00000000-0000-4000-8000-00000000f0c1', 'fake-files-session-c', 'ended');

insert into public.links (token, session_id, revoked_at) values
  ('fake-files-token-a', '00000000-0000-4000-8000-00000000f0a1', null),
  ('fake-files-revoked-a', '00000000-0000-4000-8000-00000000f0a1', now()),
  ('fake-files-token-b', '00000000-0000-4000-8000-00000000f0b1', null);

insert into public.viewers (session_id, user_id, link_token, display_name) values
  ('00000000-0000-4000-8000-00000000f0a1', '00000000-0000-4000-8000-00000000fa01', 'fake-files-token-a', 'Maya'),
  ('00000000-0000-4000-8000-00000000f0a1', '00000000-0000-4000-8000-00000000fa03', 'fake-files-revoked-a', 'Rita');

insert into public.steps (session_id, kind, tool_use_id, tool_name, summary, status) values
  ('00000000-0000-4000-8000-00000000f0a1', 'tool', 'toolu_fake_edit', 'Edit', 'Editing `src/app.ts`', 'done'),
  ('00000000-0000-4000-8000-00000000f0a1', 'tool', 'toolu_fake_write', 'Write', 'Writing `src/new.ts`', 'done'),
  ('00000000-0000-4000-8000-00000000f0a1', 'tool', 'toolu_fake_read', 'Read', 'Reading `src/app.ts`', 'done'),
  ('00000000-0000-4000-8000-00000000f0b1', 'tool', 'toolu_fake_b_edit', 'Edit', 'Editing `b.ts`', 'done'),
  ('00000000-0000-4000-8000-00000000f0c1', 'tool', 'toolu_fake_c_edit', 'Edit', 'Editing `c.ts`', 'done');

create function pg_temp.hunks() returns jsonb language sql as $$
  select '[{"oldStart": 1, "oldLines": 2, "newStart": 1, "newLines": 2, "lines": [" one", "-two", "+TWO"]}]'::jsonb
$$;

-- ---------------------------------------------------------------------------
-- record_file (as the server)
-- ---------------------------------------------------------------------------

select isnt(
  public.record_file('fake-files-session-a', 'toolu_fake_edit', 'src/app.ts', false, false, pg_temp.hunks(), E'one\nTWO\n'),
  null,
  'an Edit''s file change is stored for its step'
);
select results_eq(
  $$select f.path, f.created, f.too_big, t.text, t.hunks from public.files f join public.file_texts t on t.file_id = f.id
     where f.step_id = (select id from public.steps where tool_use_id = 'toolu_fake_edit')$$,
  $$values ('src/app.ts'::text, false, false, E'one\nTWO\n'::text, pg_temp.hunks())$$,
  'with its path, flags, text and hunks'
);
select is(
  public.record_file('fake-files-session-a', 'toolu_fake_edit', 'src/app.ts', false, false, pg_temp.hunks(), E'one\nTWO\nagain\n'),
  (select id from public.files where step_id = (select id from public.steps where tool_use_id = 'toolu_fake_edit')),
  'sent again (a retry), it updates the same row'
);
select is((select text from public.file_texts t join public.files f on f.id = t.file_id where f.path = 'src/app.ts'), E'one\nTWO\nagain\n', 'with the new text');
select isnt(
  public.record_file('fake-files-session-a', 'toolu_fake_write', 'src/new.ts', true, false, null, E'n1\nn2\n'),
  null,
  'a new file is stored with its text and no hunks'
);
select isnt(
  public.record_file('fake-files-session-b', 'toolu_fake_b_edit', 'b.ts', false, true, pg_temp.hunks(), null),
  null,
  'a file too big to show whole is stored with its hunks only'
);
select is(public.record_file('fake-files-session-a', 'toolu_no_such_step', 'x.ts', false, false, null, 'x'), null, 'no step for the call: nothing stored');
select is(public.record_file('fake-files-session-a', 'toolu_fake_read', 'src/app.ts', false, false, null, 'x'), null, 'a step that isn''t a Write or Edit: nothing stored');
select is(public.record_file('fake-files-session-c', 'toolu_fake_c_edit', 'c.ts', false, false, null, 'x'), null, 'an ended session: nothing stored');
select is(public.record_file('fake-files-unknown', 'toolu_fake_edit', 'x.ts', false, false, null, 'x'), null, 'an unknown session: nothing stored');

-- Limits (docs/data-model.md).
select throws_ok(
  $$select public.record_file('fake-files-session-a', 'toolu_fake_write', 'src/new.ts', true, false, null, repeat('x', 200001))$$,
  '23514', null, 'a text over 200,000 characters is refused'
);
select throws_ok(
  $$select public.record_file('fake-files-session-a', 'toolu_fake_write', repeat('p', 501), true, false, null, 'x')$$,
  '23514', null, 'a path over 500 characters is refused'
);
select throws_ok(
  $$select public.record_file('fake-files-session-a', 'toolu_fake_write', 'src/new.ts', true, false, null, null)$$,
  '22023', null, 'neither text nor hunks is refused'
);
select throws_ok(
  $$select public.record_file('fake-files-session-a', 'toolu_fake_write', 'src/new.ts', false, false, '{"lines": []}'::jsonb, null)$$,
  '22023', null, 'hunks that aren''t a list of hunks are refused'
);
select throws_ok(
  $$select public.record_file('fake-files-session-a', 'toolu_fake_write', 'src/new.ts', false, false, '[{"oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["x"]}]'::jsonb, null)$$,
  '22023', null, 'a hunk line that doesn''t start with " ", "+", "-" or "\" is refused'
);
select throws_ok(
  $$select public.record_file('fake-files-session-a', 'toolu_fake_write', 'src/new.ts', true, true, null, 'x')$$,
  '22023', null, 'too big but with the whole text is refused'
);

-- ---------------------------------------------------------------------------
-- A brief's files (Stage 4): rows of the decision, text only
-- ---------------------------------------------------------------------------

insert into public.decisions (id, session_id, source, question) values
  ('00000000-0000-4000-8000-00000000fd01', '00000000-0000-4000-8000-00000000f0a1', 'claude', 'Which table?'),
  ('00000000-0000-4000-8000-00000000fd02', '00000000-0000-4000-8000-00000000f0b1', 'claude', 'Session B''s question'),
  ('00000000-0000-4000-8000-00000000fd03', '00000000-0000-4000-8000-00000000f0c1', 'claude', 'Session C''s question');

select is(
  public.record_brief_files('fake-files-session-a', '00000000-0000-4000-8000-00000000fd01',
    '[{"path": "api/users.ts", "text": "export const users = [];\n"}, {"path": "README.md", "text": "# Demo\n"}]'::jsonb),
  2, 'a brief''s files are stored for its decision'
);
select results_eq(
  $$select f.path, f.step_id is null, t.hunks is null from public.files f join public.file_texts t on t.file_id = f.id
     where f.decision_id = '00000000-0000-4000-8000-00000000fd01' order by f.path collate "C"$$,
  $$values ('README.md'::text, true, true), ('api/users.ts'::text, true, true)$$,
  'as rows of the decision, with text and no hunks'
);
select is(
  public.record_brief_files('fake-files-session-a', '00000000-0000-4000-8000-00000000fd01', '[{"path": "README.md", "text": "# Demo, again\n"}]'::jsonb)
  + (select count(*)::int from public.files where decision_id = '00000000-0000-4000-8000-00000000fd01'),
  3, 'sent again (the same call), a file is updated, not added'
);
select throws_ok(
  $$select public.record_brief_files('fake-files-session-a', '00000000-0000-4000-8000-00000000fd02', '[]'::jsonb)$$,
  '22023', null, 'another session''s decision is refused'
);
select is(public.record_brief_files('fake-files-session-c', '00000000-0000-4000-8000-00000000fd03', '[{"path": "c.ts", "text": "c"}]'::jsonb), 0, 'an ended session: nothing stored');
select throws_ok(
  $$select public.record_brief_files('fake-files-session-a', '00000000-0000-4000-8000-00000000fd01', '[{"path": "x"}]'::jsonb)$$,
  '22023', null, 'a file without its text is refused'
);
select throws_ok(
  $$select public.record_brief_files('fake-files-session-a', '00000000-0000-4000-8000-00000000fd01',
    (select jsonb_agg(jsonb_build_object('path', 'f' || n, 'text', 'x')) from generate_series(1, 6) n))$$,
  '22023', null, 'more than 5 files are refused'
);
select throws_ok(
  $$insert into public.files (session_id, path) values ('00000000-0000-4000-8000-00000000f0a1', 'orphan.ts')$$,
  '23514', null, 'a files row belongs to a step or a decision'
);

-- ---------------------------------------------------------------------------
-- Browsers
-- ---------------------------------------------------------------------------

create function pg_temp.browser(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'is_anonymous', true)::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- Maya: a live link to A.
select pg_temp.browser('00000000-0000-4000-8000-00000000fa01');
set local role authenticated;
select is((select count(*)::int from public.files), 4, 'a viewer with a live link sees her session''s files (its edits and its brief''s), not others''');
select is((select count(*)::int from public.file_texts), 4, 'and their texts');
select throws_ok(
  $$insert into public.files (session_id, step_id, path) values ('00000000-0000-4000-8000-00000000f0a1', null, 'x')$$,
  '42501', null, 'a browser can''t write files'
);
select throws_ok(
  $$update public.file_texts set text = 'changed'$$,
  '42501', null, 'or change a text'
);
select throws_ok(
  $$select public.record_file('fake-files-session-a', 'toolu_fake_edit', 'x.ts', false, false, null, 'x')$$,
  '42501', null, 'or call record_file'
);
reset role;

-- Eve: no link. Rita: only a revoked link.
select pg_temp.browser('00000000-0000-4000-8000-00000000fa02');
set local role authenticated;
select is((select count(*)::int from public.files) + (select count(*)::int from public.file_texts), 0, 'a browser with no link sees no files or texts');
reset role;
select pg_temp.browser('00000000-0000-4000-8000-00000000fa03');
set local role authenticated;
select is((select count(*)::int from public.files) + (select count(*)::int from public.file_texts), 0, 'nor one whose only link was revoked');
reset role;

-- ---------------------------------------------------------------------------
-- Stopping sharing deletes the text (Ali, Dec 11); the files rows stay
-- ---------------------------------------------------------------------------

select public.stop_sharing('fake-files-session-a');
select is((select count(*)::int from public.file_texts t join public.files f on f.id = t.file_id where f.session_id = '00000000-0000-4000-8000-00000000f0a1'), 0, 'a stop deletes the session''s file texts');
select is((select count(*)::int from public.files where session_id = '00000000-0000-4000-8000-00000000f0a1'), 4, 'and keeps its files rows');
select is((select count(*)::int from public.file_texts t join public.files f on f.id = t.file_id where f.session_id = '00000000-0000-4000-8000-00000000f0b1'), 1, 'other sessions'' texts stay');
select public.stop_sharing('fake-files-session-b', true);
select is((select count(*)::int from public.file_texts where session_id in ('00000000-0000-4000-8000-00000000f0a1', '00000000-0000-4000-8000-00000000f0b1')), 0, 'the idle end deletes them too');

select * from finish();
rollback;
