-- Desktop notifications (#121): an account's switches, and the two inbox
-- hints this issue adds (a team invite to the account's confirmed email, a
-- new brief in a session it joined). Run with `supabase test db`; the hint
-- checks skip where Realtime isn't running, as in CI.
-- Plan: docs/plans/2026-12-13-121-notifications.md.
--
-- Fake ids:
--   users            ali 121a1 (account, host), noor 121a2 (account),
--                    sam 121a3 (account, email not confirmed),
--                    viewer 121a4 (anonymous), omar 121a5 (account)
--   Claude sessions  fake-nt-a (Ali's)

begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

select has_table('public', 'notification_settings', 'notification_settings exists');
select has_function('public', 'set_notification_settings',
  array['boolean', 'boolean', 'boolean', 'boolean', 'boolean'], 'set_notification_settings exists');
select ok(not has_function_privilege('anon',
  'public.set_notification_settings(boolean, boolean, boolean, boolean, boolean)', 'execute'),
  'anon cannot call set_notification_settings');
select ok(not has_function_privilege('authenticated', 'public.hint_invitation()', 'execute'),
  'browsers cannot call hint_invitation');
select ok(not has_function_privilege('authenticated', 'public.hint_new_brief()', 'execute'),
  'browsers cannot call hint_new_brief');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-0000000121a1', false),
  ('00000000-0000-4000-8000-0000000121a2', false),
  ('00000000-0000-4000-8000-0000000121a3', false),
  ('00000000-0000-4000-8000-0000000121a4', true),
  ('00000000-0000-4000-8000-0000000121a5', false);
update auth.users set email = 'fake-omar-121@example.com', email_confirmed_at = now()
 where id = '00000000-0000-4000-8000-0000000121a5';
update auth.users set email = 'fake-ali-121@example.com', email_confirmed_at = now()
 where id = '00000000-0000-4000-8000-0000000121a1';
update auth.users set email = 'fake-noor-121@example.com', email_confirmed_at = now()
 where id = '00000000-0000-4000-8000-0000000121a2';
update auth.users set email = 'fake-sam-121@example.com'
 where id = '00000000-0000-4000-8000-0000000121a3';
insert into public.profiles (user_id, display_name) values
  ('00000000-0000-4000-8000-0000000121a1', 'Ali (fake)'),
  ('00000000-0000-4000-8000-0000000121a2', 'Noor (fake)');

create function pg_temp.as_user(p_id text, p_anonymous boolean default false) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- `inbox:<user>` hints queued, or null without Realtime (CI's database-only stack).
create function pg_temp.hints(p_user text) returns integer
language plpgsql as $$
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is null then
    return null;
  end if;
  return (select count(*) from realtime.messages m
           where m.topic = 'inbox:' || p_user and m.event = 'sent' and m.private and m.extension = 'broadcast');
end;
$$;
create function pg_temp.hints_are(p_user text, p_expected integer, p_description text)
returns text language plpgsql as $$
declare
  v integer := pg_temp.hints(p_user);
begin
  if v is null then
    return skip('Realtime is not running (database only): ' || p_description, 1);
  end if;
  return is(v, p_expected, p_description);
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------------------
-- The switches
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a4', true);
set local role authenticated;
select throws_ok($$select public.set_notification_settings(true, true, true, true, true)$$, '28000', null,
  'an anonymous browser cannot set notification settings');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a3');
set local role authenticated;
select throws_ok($$select public.set_notification_settings(true, true, true, true, true)$$, '28000', null,
  'an account without a confirmed email cannot set them');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a2');
set local role authenticated;
select is((select count(*)::int from public.notification_settings), 0, 'no row until the account changes something');
select throws_ok($$select public.set_notification_settings(true, null, true, true, true)$$, '22023', null,
  'every switch must be set');
select throws_ok($$insert into public.notification_settings (user_id) values ('00000000-0000-4000-8000-0000000121a2')$$,
  '42501', null, 'a browser cannot write the table directly');
select is(
  (select row(sessions_to_me, sessions_to_team, briefs_to_me, briefs_to_team, invites)::text
     from public.set_notification_settings(false, true, true, false, true)),
  '(f,t,t,f,t)', 'an account sets its switches');
select is(
  (select row(sessions_to_me, sessions_to_team, briefs_to_me, briefs_to_team, invites)::text
     from public.set_notification_settings(true, true, false, false, false)),
  '(t,t,f,f,f)', 'and changes them again (one row)');
select is((select count(*)::int from public.notification_settings), 1, 'Noor reads her own row');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a1');
set local role authenticated;
select is((select count(*)::int from public.notification_settings), 0, 'Ali cannot read Noor''s row');
reset role;

select is(
  (select row(sessions_to_me, sessions_to_team, briefs_to_me, briefs_to_team, invites)::text
     from public.notification_settings where user_id = '00000000-0000-4000-8000-0000000121a1'),
  null, 'Ali has no row: the page uses the defaults');
insert into public.notification_settings (user_id) values ('00000000-0000-4000-8000-0000000121a1');
select is(
  (select row(sessions_to_me, sessions_to_team, briefs_to_me, briefs_to_team, invites)::text
     from public.notification_settings where user_id = '00000000-0000-4000-8000-0000000121a1'),
  '(t,f,t,f,t)', 'the defaults: by name on, team off, invites on');
delete from public.notification_settings where user_id = '00000000-0000-4000-8000-0000000121a1';

-- ---------------------------------------------------------------------------
-- A team invite hints the invitee
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a1');
set local role authenticated;
select set_config('test.team', (select row_to_json(r)::text from public.create_team('Design (fake)') r), true);
reset role;

select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a2', 0, 'no hints for Noor yet');

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a1');
set local role authenticated;
select lives_ok(format($$select public.invite_to_team(%L, 'Fake-Noor-121@example.com')$$,
  current_setting('test.team')::json ->> 'team_id'), 'Ali invites Noor''s email');
reset role;
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a2', 1, 'an invite hints the account with that confirmed email');

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a1');
set local role authenticated;
select lives_ok(format($$select public.invite_to_team(%L, 'fake-noor-121@example.com', 'Designer')$$,
  current_setting('test.team')::json ->> 'team_id'), 'Ali invites her again, with a role');
select lives_ok(format($$select public.invite_to_team(%L, 'fake-nobody-121@example.com')$$,
  current_setting('test.team')::json ->> 'team_id'), 'an invite to an address with no account still works');
select lives_ok(format($$select public.invite_to_team(%L, 'fake-sam-121@example.com')$$,
  current_setting('test.team')::json ->> 'team_id'), 'and to an account whose email is unconfirmed');
reset role;
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a2', 1, 'inviting the same address again hints nobody again');
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a3', 0, 'an unconfirmed email is never hinted');
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a1', 0, 'nor the inviter');

-- ---------------------------------------------------------------------------
-- A new brief hints the accounts that joined its session
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.a', (select row_to_json(r)::text
  from public.start_sharing('fake-nt-a', 'app-a', p_host_user => '00000000-0000-4000-8000-0000000121a1') r), true);
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-0000000121a2');
set local role authenticated;
select public.join_session(current_setting('test.a')::json ->> 'token', 'Noor (fake)');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-0000000121a4', true);
set local role authenticated;
select public.join_session(current_setting('test.a')::json ->> 'token', 'Viewer (fake)');
reset role;

set local role service_role;
select public.create_approval('fake-nt-a', 'fake-nt-tool-1', 'Run `npm test`?');
select public.create_questions('fake-nt-a', 'fake-nt-call-1',
  '[{"question": "Fake: which colour?", "options": [{"label": "Blue"}, {"label": "Green"}]}]'::jsonb);
reset role;
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a2', 1, 'permission prompts and Claude''s questions hint nobody');

set local role service_role;
select lives_ok($$select public.create_decision('fake-nt-a', 'Fake: one page or a wizard?')$$, 'Claude asks a brief');
reset role;
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a2', 2, 'a new brief hints an account that joined the session');
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a1', 0, 'but not the host''s own account');
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a4', 0, 'nor an anonymous viewer');

-- #71: Omar joined too, then Ali sent the session's link to Noor alone, so it
-- no longer opens for Omar. A new brief hints Noor, never Omar.
select pg_temp.as_user('00000000-0000-4000-8000-0000000121a5');
set local role authenticated;
select public.join_session(current_setting('test.a')::json ->> 'token', 'Omar (fake)');
reset role;
insert into public.sends (recipient, sender, link_token)
values ('00000000-0000-4000-8000-0000000121a2', '00000000-0000-4000-8000-0000000121a1',
        current_setting('test.a')::json ->> 'token');
set local role service_role;
select public.create_decision('fake-nt-a', 'Fake: which font?');
reset role;
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a5', 0, 'a viewer a sent link no longer opens for is never hinted');
select pg_temp.hints_are('00000000-0000-4000-8000-0000000121a2', 4, 'the recipient still is (the send hinted her too)');

select * from finish();
rollback;
