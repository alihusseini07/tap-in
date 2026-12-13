-- Tap In's plugin settings on the Settings page (#117): an account's own row,
-- read only by that account, written only through set_plugin_settings, and
-- never on a session. Run with `supabase test db`.
-- Plan: docs/plans/2026-12-13-117-settings-page.md.
--
-- Fake ids:
--   users  host 117a1 (account), other 117a2 (account),
--          noor 117a3 (anonymous), unconfirmed 117a4 (email not confirmed)

begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

select has_table('public', 'plugin_settings', 'plugin_settings exists');
select has_function('public', 'set_plugin_settings', array['boolean', 'boolean', 'boolean', 'boolean', 'text[]'],
  'set_plugin_settings exists');
select ok(not has_function_privilege('anon', 'public.set_plugin_settings(boolean, boolean, boolean, boolean, text[])', 'execute'),
  'anon cannot call set_plugin_settings');
select ok(not has_table_privilege('anon', 'public.plugin_settings', 'select'), 'anon cannot read plugin_settings');
select ok(not has_table_privilege('authenticated', 'public.plugin_settings', 'insert'), 'browsers cannot insert directly');
select ok(not has_table_privilege('authenticated', 'public.plugin_settings', 'update'), 'browsers cannot update directly');
select ok(not exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'sessions' and column_name like '%files_off%'),
  'the settings are never copied onto sessions');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-0000000117a1', false),
  ('00000000-0000-4000-8000-0000000117a2', false),
  ('00000000-0000-4000-8000-0000000117a3', true),
  ('00000000-0000-4000-8000-0000000117a4', false);
update auth.users set email = 'fake-' || right(id::text, 5) || '@example.com', email_confirmed_at = now()
 where id::text in ('00000000-0000-4000-8000-0000000117a1', '00000000-0000-4000-8000-0000000117a2');
update auth.users set email = 'fake-117a4@example.com' where id = '00000000-0000-4000-8000-0000000117a4';

create function pg_temp.as_user(p_id text, p_anonymous boolean default false) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- ---------------------------------------------------------------------------
-- Who may write
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-0000000117a3', true);
set local role authenticated;
select throws_ok($$select public.set_plugin_settings(true, false, false, false, '{}')$$, '28000', null,
  'an anonymous browser cannot set plugin settings');
select throws_ok($$insert into public.plugin_settings (user_id) values ('00000000-0000-4000-8000-0000000117a3')$$,
  '42501', null, 'a browser cannot write the table directly');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-0000000117a4');
set local role authenticated;
select throws_ok($$select public.set_plugin_settings(true, false, false, false, '{}')$$, '28000', null,
  'an account without a confirmed email cannot set plugin settings');
reset role;

-- ---------------------------------------------------------------------------
-- The host's own row
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-0000000117a1');
set local role authenticated;
select is((select count(*)::int from public.plugin_settings), 0, 'no row until the host changes something');
select lives_ok($$select public.set_plugin_settings(true, false, true, true, array['  terraform apply ', 'kubectl delete'])$$,
  'the host sets their settings');
select is((select row(files_off, wake_off, ask_every_brief, gated_default)::text from public.plugin_settings),
  '(t,f,t,t)', 'the switches are stored');
select is((select gated_extra from public.plugin_settings), array['terraform apply', 'kubectl delete'],
  'extra commands are stored trimmed, in order');
select lives_ok($$select public.set_plugin_settings(false, true, false, false, '{}')$$, 'a second save replaces the first');
select is((select row(files_off, wake_off, ask_every_brief, gated_default, cardinality(gated_extra))::text
             from public.plugin_settings), '(f,t,f,f,0)', 'the row holds the latest save');

-- The checks
select throws_ok($$select public.set_plugin_settings(null, false, false, false, '{}')$$, '22023', null,
  'every switch is required');
select throws_ok($$select public.set_plugin_settings(false, false, false, false, null)$$, '22023', null,
  'the extra commands are required (empty for none)');
select throws_ok($$select public.set_plugin_settings(false, false, false, false, array['git push, rm -rf'])$$, '22023', null,
  'an extra command cannot hold a comma');
select throws_ok($$select public.set_plugin_settings(false, false, false, false, array['   '])$$, '22023', null,
  'an extra command cannot be blank');
select throws_ok($$select public.set_plugin_settings(false, false, false, false, array[repeat('x', 81)])$$, '22023', null,
  'an extra command is at most 80 characters');
select throws_ok($$select public.set_plugin_settings(false, false, false, false, array['Make Deploy', 'make deploy'])$$,
  '22023', null, 'no two extra commands are the same ignoring case');
select throws_ok($$select public.set_plugin_settings(false, false, false, false, array['rm' || chr(10) || '-rf'])$$,
  '22023', null, 'an extra command has no control characters');
select throws_ok($$select public.set_plugin_settings(false, false, false, false,
    array(select 'cmd ' || n from generate_series(1, 21) n))$$, '22023', null, 'at most 20 extra commands');
reset role;

-- ---------------------------------------------------------------------------
-- Nobody else reads it
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-0000000117a2');
set local role authenticated;
select is((select count(*)::int from public.plugin_settings), 0, 'another account cannot read the host''s row');
reset role;

select * from finish();
rollback;
