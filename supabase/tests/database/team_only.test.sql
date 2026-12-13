-- Sessions only a team can open (#71): once a session's /s/ link is sent to a
-- team or a person, only they and the host can use it, and anyone else
-- watching is cut off. A send adds; `open_link` opens it to anyone until
-- sharing stops. /d/ links keep today's rule. Run with `supabase test db`.
-- Plan: docs/plans/2026-12-13-71-viewer-permissions.md.
--
-- Fake ids:
--   users            host 71c01, noor 71c02 and sam 71c03 (on Design),
--                    mia 71c06 (on Ops), kai 71c04 (an account on neither),
--                    anon 71c05 (an anonymous browser)
--   teams            Design (fake): host, noor, sam; Ops (fake): host, mia
--   Claude sessions  fake-to-a (sent), fake-to-b (never sent)

begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

select has_function('public', 'link_open_to', array['text', 'uuid'], 'link_open_to exists');
select ok(not has_function_privilege('authenticated', 'public.link_open_to(text, uuid)', 'execute'),
  'browsers cannot call link_open_to');
select ok(not has_function_privilege('authenticated', 'public.open_link(text)', 'execute'),
  'browsers cannot open a link');
select ok(not has_function_privilege('authenticated', 'public.link_audience(text)', 'execute'),
  'browsers cannot read who a link is for');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000071c01', false),
  ('00000000-0000-4000-8000-000000071c02', false),
  ('00000000-0000-4000-8000-000000071c03', false),
  ('00000000-0000-4000-8000-000000071c04', false),
  ('00000000-0000-4000-8000-000000071c05', true),
  ('00000000-0000-4000-8000-000000071c06', false);
update auth.users set email = 'fake-' || right(id::text, 4) || '@example.com', email_confirmed_at = now()
 where id::text like '00000000-0000-4000-8000-000000071c0%' and not is_anonymous;
insert into public.profiles (user_id, display_name) values
  ('00000000-0000-4000-8000-000000071c01', 'Ali (fake)'),
  ('00000000-0000-4000-8000-000000071c02', 'Noor (fake)'),
  ('00000000-0000-4000-8000-000000071c03', 'Sam (fake)'),
  ('00000000-0000-4000-8000-000000071c04', 'Kai (fake)'),
  ('00000000-0000-4000-8000-000000071c06', 'Mia (fake)');
insert into public.teams (id, name, owner_id) values
  ('00000000-0000-4000-8000-000000071d01', 'Design (fake)', '00000000-0000-4000-8000-000000071c01'),
  ('00000000-0000-4000-8000-000000071d02', 'Ops (fake)', '00000000-0000-4000-8000-000000071c01');
insert into public.team_members (team_id, user_id) values
  ('00000000-0000-4000-8000-000000071d01', '00000000-0000-4000-8000-000000071c01'),
  ('00000000-0000-4000-8000-000000071d01', '00000000-0000-4000-8000-000000071c02'),
  ('00000000-0000-4000-8000-000000071d01', '00000000-0000-4000-8000-000000071c03'),
  ('00000000-0000-4000-8000-000000071d02', '00000000-0000-4000-8000-000000071c01'),
  ('00000000-0000-4000-8000-000000071d02', '00000000-0000-4000-8000-000000071c06');

create function pg_temp.as_user(p_id text, p_anonymous boolean default false) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-000000071c' || p_id, 'role', 'authenticated',
                      'is_anonymous', p_anonymous)::text, true);
$$;

-- Can this user see session a? (can_view_session, as RLS does.)
create function pg_temp.sees(p_id text, p_anonymous boolean default false) returns boolean
language plpgsql as $$
declare
  v boolean;
begin
  perform pg_temp.as_user(p_id, p_anonymous);
  set local role authenticated;
  v := public.can_view_session((current_setting('test.a')::json->>'session_id')::uuid);
  reset role;
  return v;
end;
$$;

-- Does join_session take this user through `p_setting`'s token? 'ok', or the error code.
create function pg_temp.joins(p_id text, p_setting text, p_anonymous boolean default false) returns text
language plpgsql as $$
begin
  perform pg_temp.as_user(p_id, p_anonymous);
  set local role authenticated;
  perform public.join_session(current_setting(p_setting), 'Fake');
  reset role;
  return 'ok';
exception when others then
  reset role;
  return sqlstate;
end;
$$;

-- `access` hints queued for session a, or null without Realtime (CI's database-only stack).
create function pg_temp.hints() returns integer
language plpgsql as $$
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is null then
    return null;
  end if;
  return (select count(*)::int from realtime.messages m
           where m.topic = 'session:' || (current_setting('test.a')::json->>'session_id')
             and m.event = 'access');
end;
$$;

-- ---------------------------------------------------------------------------
-- Before any send: anyone with the link, as today
-- ---------------------------------------------------------------------------

set local role service_role;
select set_config('test.a', (select row_to_json(r)::text from public.start_sharing(
  'fake-to-a', 'app-a', null, '00000000-0000-4000-8000-000000071c01') r), true);
select set_config('test.b', (select row_to_json(r)::text from public.start_sharing('fake-to-b', 'app-b') r), true);
select set_config('test.d', (select r.token from public.create_decision(
  'fake-to-a', 'One-step or two-step sign-up?', 'toolu_fake_to_1') r), true);
reset role;
select set_config('test.s', current_setting('test.a')::json->>'token', true);
select set_config('test.bs', current_setting('test.b')::json->>'token', true);

select is(pg_temp.joins('05', 'test.s', true), 'ok', 'before a send, an anonymous browser joins');
select is(pg_temp.joins('04', 'test.s'), 'ok', 'before a send, any account joins');
select ok(pg_temp.sees('05', true), 'and watches');

-- ---------------------------------------------------------------------------
-- Sent to Design
-- ---------------------------------------------------------------------------

select set_config('test.hints', coalesce(pg_temp.hints(), -1)::text, true);
set local role service_role;
select ok(public.send_to_team('00000000-0000-4000-8000-000000071c01', '00000000-0000-4000-8000-000000071d01',
  current_setting('test.s')) is not null, 'the host sends session a to Design');
reset role;

select is(pg_temp.hints() - current_setting('test.hints')::int, case when pg_temp.hints() is null then null else 1 end,
  'the send hints open pages to check');
select ok(not pg_temp.sees('05', true), 'the anonymous browser watching is cut off');
select ok(not pg_temp.sees('04'), 'so is an account not on Design');
select is(pg_temp.joins('05', 'test.s', true), 'TI401', 'an anonymous browser can no longer join');
select is(pg_temp.joins('04', 'test.s'), 'TI401', 'nor can an account not on Design');
-- link_status says the same before the page asks a name, and writes nothing.
select pg_temp.as_user('05', true);
set local role authenticated;
select is(public.link_status(current_setting('test.s')), 'team-only', 'link_status: an anonymous browser may not use it');
select is(public.link_status('no-such-token'), 'invalid', 'link_status: an unknown link is invalid');
reset role;
select pg_temp.as_user('02');
set local role authenticated;
select is(public.link_status(current_setting('test.s')), 'ok', 'link_status: a Design member may');
reset role;
select ok(not has_function_privilege('anon', 'public.link_status(text)', 'execute'), 'anon cannot call link_status');
select is(pg_temp.joins('02', 'test.s'), 'ok', 'a Design member joins');
select ok(pg_temp.sees('02'), 'and watches');
select is(pg_temp.joins('03', 'test.s'), 'ok', 'so does another Design member');
select is(pg_temp.joins('01', 'test.s'), 'ok', 'the host joins');
select ok(pg_temp.sees('01'), 'and watches');

-- Cut off everywhere: a browser function says there's no such session.
select pg_temp.as_user('05', true);
set local role authenticated;
select throws_ok(format($$select public.send_steer(%L, 'Fake note')$$, current_setting('test.a')::json->>'session_id'),
  'P0002', null, 'a cut-off browser cannot send a note');
select is((select count(*)::int from public.steps where session_id = (current_setting('test.a')::json->>'session_id')::uuid), 0,
  'nor read a step (RLS)');
reset role;

-- my_joined_link is server-side (the dashboard's functions call it), so as the caller's claims only.
select pg_temp.as_user('04');
select is((select count(*)::int from public.my_joined_link((current_setting('test.a')::json->>'session_id')::uuid)), 0,
  'the dashboard gives a cut-off account no link');

-- ---------------------------------------------------------------------------
-- A second send adds; leaving the team takes access away
-- ---------------------------------------------------------------------------

select is(pg_temp.joins('06', 'test.s'), 'TI401', 'Mia (on Ops) cannot join yet');
set local role service_role;
select ok(public.send_to_teammate('00000000-0000-4000-8000-000000071c01', '00000000-0000-4000-8000-000000071c06',
  '00000000-0000-4000-8000-000000071d02', current_setting('test.s')) is not null, 'the host also sends it to Mia');
reset role;
select is(pg_temp.joins('06', 'test.s'), 'ok', 'now Mia joins');
select ok(pg_temp.sees('02'), 'and Design still watches');
select is(pg_temp.joins('04', 'test.s'), 'TI401', 'but an account sent nothing still cannot');

set local role service_role;
select results_eq(
  format($$select kind, name from public.link_audience(%L)$$, current_setting('test.s')),
  $$values ('team', 'Design (fake)'), ('person', 'Mia (fake)')$$,
  'the link is limited to Design and Mia, in the order they were sent');
reset role;

delete from public.team_members
 where team_id = '00000000-0000-4000-8000-000000071d01' and user_id = '00000000-0000-4000-8000-000000071c03';
select ok(not pg_temp.sees('03'), 'Sam, removed from Design, is cut off');

-- ---------------------------------------------------------------------------
-- /d/ links and a session never sent
-- ---------------------------------------------------------------------------

select is(pg_temp.joins('05', 'test.d', true), 'ok', 'a brief''s /d/ link still opens for anyone with it');
select ok(pg_temp.sees('05', true), 'and opens the whole session (accepted: the host passes it on)');
select is(pg_temp.joins('04', 'test.bs'), 'ok', 'a session never sent opens for anyone with its link');

-- ---------------------------------------------------------------------------
-- Opened to anyone
-- ---------------------------------------------------------------------------

delete from public.viewers v
 where v.user_id = '00000000-0000-4000-8000-000000071c05' and v.link_token = current_setting('test.d');
set local role service_role;
select ok(public.open_link(current_setting('test.s')), 'the host opens session a to anyone');
select is((select count(*)::int from public.link_audience(current_setting('test.s'))), 0, 'an open link is limited to nobody');
reset role;
select ok(pg_temp.sees('05', true), 'the anonymous browser watches again');
select is(pg_temp.joins('04', 'test.s'), 'ok', 'any account joins');

set local role service_role;
select ok(public.send_to_teammate('00000000-0000-4000-8000-000000071c01', '00000000-0000-4000-8000-000000071c02',
  '00000000-0000-4000-8000-000000071d01', current_setting('test.s')) is not null, 'a later send to Noor');
reset role;
select ok(pg_temp.sees('05', true), 'leaves it open');

select ok(not (select public.open_link(current_setting('test.d')) is true),
  'a /d/ link is never "opened" (it already is)');

-- ---------------------------------------------------------------------------
-- Stopping and sharing again: a new, open link
-- ---------------------------------------------------------------------------

set local role service_role;
select stop_sharing('fake-to-a');
select set_config('test.a', (select row_to_json(r)::text from public.start_sharing(
  'fake-to-a', 'app-a', null, '00000000-0000-4000-8000-000000071c01') r), true);
reset role;
select set_config('test.s', current_setting('test.a')::json->>'token', true);
select is(pg_temp.joins('04', 'test.s'), 'ok', 'sharing again makes a new link anyone may open');

select * from finish();
rollback;
