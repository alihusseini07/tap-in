-- The "sharing stopped" push (#13). Run with `supabase test db`.
--
-- Stopping sharing revokes every link in the same transaction that ends the
-- session, so a viewer gets no postgres_changes event for it. A trigger on
-- sessions sends an `ended` Broadcast on the public topic `session:<id>`
-- instead, through realtime.send().
--
-- realtime.send() and realtime.messages are created by the Realtime service,
-- not the database image. CI starts the database only (`supabase db start`),
-- so there the message checks are skipped, and the checks show that stopping
-- still works without Realtime. With the full local stack (`supabase start`)
-- every check runs. supabase/tests/realtime-check.mjs checks that a viewer
-- actually receives the broadcast. All data is fake.

begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

select has_function('public', 'broadcast_session_ended', array[]::text[],
  'broadcast_session_ended exists');
select has_trigger('public', 'sessions', 'broadcast_session_ended',
  'sessions has the broadcast_session_ended trigger');
select ok(not has_function_privilege('anon', 'public.broadcast_session_ended()', 'execute'),
  'anon cannot execute broadcast_session_ended');
select ok(not has_function_privilege('authenticated', 'public.broadcast_session_ended()', 'execute'),
  'a signed-in browser cannot execute broadcast_session_ended');

-- `ended` messages queued for a session's topic, or null without Realtime.
create function pg_temp.ended_sent(p_session_id uuid) returns integer
language plpgsql as $$
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is null then
    return null;
  end if;
  return (select count(*) from realtime.messages m
           where m.topic = 'session:' || p_session_id and m.event = 'ended'
             and m.private = false and m.extension = 'broadcast');
end;
$$;

-- is() with the full stack; skip() when Realtime isn't running (CI).
create function pg_temp.sent_is(p_session_id uuid, p_expected integer, p_description text)
returns text language plpgsql as $$
declare
  v_sent integer := pg_temp.ended_sent(p_session_id);
begin
  if v_sent is null then
    return skip('Realtime is not running (database only): ' || p_description, 1);
  end if;
  return is(v_sent, p_expected, p_description);
end;
$$;

grant execute on all functions in schema pg_temp to service_role;

-- The Edge Function's role, as in collaborate.test.sql.
set local role service_role;

select set_config('test.sid', (select session_id::text
  from public.start_sharing('fake-ended-session', 'demo-app')), true);

select pg_temp.sent_is(current_setting('test.sid')::uuid, 0,
  'starting to share sends nothing');

update public.sessions set title = 'Fake title' where id = current_setting('test.sid')::uuid;
select pg_temp.sent_is(current_setting('test.sid')::uuid, 0,
  'other updates to a live session send nothing');

select is(public.stop_sharing('fake-ended-session'), 1,
  'stopping still works (and revokes the link), with or without Realtime');
select is((select status from public.sessions where id = current_setting('test.sid')::uuid),
  'ended', 'the session is ended');
select pg_temp.sent_is(current_setting('test.sid')::uuid, 1,
  'stopping sends one ended message on session:<id>');

select is(public.stop_sharing('fake-ended-session'), 0, 'stopping again revokes nothing');
select pg_temp.sent_is(current_setting('test.sid')::uuid, 1,
  'stopping an ended session sends nothing more');

select public.start_sharing('fake-ended-session', 'demo-app');
select public.stop_sharing('fake-ended-session');
select pg_temp.sent_is(current_setting('test.sid')::uuid, 2,
  'sharing again, then stopping, sends a second message');

reset role;

select * from finish();
rollback;
