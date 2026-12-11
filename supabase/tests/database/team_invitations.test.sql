-- Roles and invitations by email (#84, Stage 6). Run with `supabase test db`.
--
-- Browsers are simulated as in access.test.sql: request.jwt.claims carries
-- the user id and whether it's anonymous. All data is fake.
--
-- Fake ids:
--   users  c01 an anonymous browser
--          c02 Ali's account (owns the team)
--          c03 Noor's account (invited by email)
--          c04 Kai's account (on the team, not the owner)
--          c05 Sam's account (not on the team)

begin;
create extension if not exists pgtap with schema extensions;

select plan(50);

select has_table('public', 'team_invitations', 'team_invitations exists');
select has_column('public', 'team_members', 'role', 'team_members has a role');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000c01', true),
  ('00000000-0000-4000-8000-000000000c02', false),
  ('00000000-0000-4000-8000-000000000c03', false),
  ('00000000-0000-4000-8000-000000000c04', false),
  ('00000000-0000-4000-8000-000000000c05', false);
update auth.users set email = 'fake-' || right(id::text, 4) || '@example.com', email_confirmed_at = now()
 where id <> '00000000-0000-4000-8000-000000000c01';
insert into public.profiles (user_id, display_name) values
  ('00000000-0000-4000-8000-000000000c02', 'Ali (fake)'),
  ('00000000-0000-4000-8000-000000000c03', 'Noor (fake)'),
  ('00000000-0000-4000-8000-000000000c04', 'Kai (fake)');

create function pg_temp.as_user(p_id text, p_anonymous boolean) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- Ali makes a team; Kai joins with the link.
select pg_temp.as_user('00000000-0000-4000-8000-000000000c02', false);
set local role authenticated;
select set_config('test.team', (select row_to_json(r)::text from public.create_team('Subkonshis (fake)') r), true);
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000c04', false);
set local role authenticated;
select public.join_team(current_setting('test.team')::json ->> 'token');
reset role;

-- ---------------------------------------------------------------------------
-- Roles: the member or the owner
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000c04', false);
set local role authenticated;
select lives_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c04', '  Lead dev '), 'Kai sets their own role');
select is((select role from public.my_teams() where is_me), 'Lead dev', 'trimmed');
select throws_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c02', 'Intern'), '42501', null, 'a member cannot set someone else''s role');
select throws_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c04', repeat('x', 41)), '23514', null, 'a role over 40 characters is refused');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c02', false);
set local role authenticated;
select lives_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c04', 'Developer'), 'the owner sets Kai''s role');
select lives_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c02', 'Product'), 'and their own');
select results_eq($$select display_name, role from public.my_teams() order by joined_at, user_id$$,
  $$values ('Ali (fake)'::text, 'Product'::text), ('Kai (fake)'::text, 'Developer'::text)$$, 'my_teams has the roles');
select lives_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c02', '  '), 'a blank role clears it');
select is((select role from public.my_teams() where is_me), null, 'cleared');
select lives_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c02', 'Product'), 'set again');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c05', false);
set local role authenticated;
select throws_ok(format('select public.set_member_role(%L, %L, %L)', current_setting('test.team')::json ->> 'team_id',
  '00000000-0000-4000-8000-000000000c05', 'Spy'), 'P0002', null, 'someone not on the team cannot set a role');
reset role;

select results_eq($$select display_name, role from public.account_teammates('00000000-0000-4000-8000-000000000c02')$$,
  $$values ('Kai (fake)'::text, 'Developer'::text)$$, 'account_teammates has the role');

-- ---------------------------------------------------------------------------
-- Inviting by email
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000c01', true);
set local role authenticated;
select throws_ok($$select public.my_invitations()$$, '28000', null, 'an anonymous browser has no invitations');
select throws_ok(format('select public.invite_to_team(%L, %L)', current_setting('test.team')::json ->> 'team_id', 'x@example.com'),
  '28000', null, 'and cannot invite');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c05', false);
set local role authenticated;
select throws_ok(format('select public.invite_to_team(%L, %L)', current_setting('test.team')::json ->> 'team_id', 'x@example.com'),
  'P0002', null, 'someone not on the team cannot invite');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c04', false);
set local role authenticated;
select throws_ok(format('select public.invite_to_team(%L, %L)', current_setting('test.team')::json ->> 'team_id', 'not an email'),
  '22023', null, 'not an email address');
select throws_ok(format('select public.invite_to_team(%L, %L)', current_setting('test.team')::json ->> 'team_id', 'FAKE-0c04@example.com'),
  '22023', null, 'not your own address');
select throws_ok(format('select public.invite_to_team(%L, %L)', current_setting('test.team')::json ->> 'team_id', 'fake-0c02@example.com'),
  '23505', null, 'not someone already on the team');
select set_config('test.inv', public.invite_to_team((current_setting('test.team')::json ->> 'team_id')::uuid,
  '  Fake-0C03@Example.com ', ' Designer ')::text, true);
select isnt(current_setting('test.inv'), '', 'Kai, a member, invites Noor''s address as Designer');
select is(public.invite_to_team((current_setting('test.team')::json ->> 'team_id')::uuid, 'fake-0c03@example.com', 'Designer')::text,
  current_setting('test.inv'), 'inviting again renews the same invite');
select results_eq(format('select email, role, invited_by_name from public.team_invitations_for(%L)', current_setting('test.team')::json ->> 'team_id'),
  $$values ('fake-0c03@example.com'::text, 'Designer'::text, 'Kai (fake)'::text)$$, 'members see the pending invite, lowercased');
select throws_ok($$select * from public.team_invitations$$, '42501', null, 'the table itself is server-only');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c05', false);
set local role authenticated;
select throws_ok(format('select * from public.team_invitations_for(%L)', current_setting('test.team')::json ->> 'team_id'),
  'P0002', null, 'someone not on the team cannot list its invites');
select is((select count(*)::int from public.my_invitations()), 0, 'Sam sees no invite for Noor''s address');
select throws_ok(format('select public.accept_invitation(%L)', current_setting('test.inv')), 'P0002', null,
  'Sam cannot accept Noor''s invite');
reset role;

-- An unconfirmed user with Noor's address doesn't see it.
insert into auth.users (id, is_anonymous, email) values ('00000000-0000-4000-8000-000000000c06', false, 'fake-0c03@example.org');
select pg_temp.as_user('00000000-0000-4000-8000-000000000c06', false);
set local role authenticated;
select throws_ok($$select public.my_invitations()$$, '28000', null, 'an unconfirmed email is not an account');
reset role;

-- Noor sees it, declines a second team's, accepts this one.
select pg_temp.as_user('00000000-0000-4000-8000-000000000c03', false);
set local role authenticated;
select results_eq($$select team_name, role, invited_by_name, member_count from public.my_invitations()$$,
  $$values ('Subkonshis (fake)'::text, 'Designer'::text, 'Kai (fake)'::text, 2)$$, 'Noor sees the invite on her home page');
select is(public.accept_invitation(current_setting('test.inv')::uuid), (current_setting('test.team')::json ->> 'team_id')::uuid,
  'Noor accepts');
select is((select role from public.my_teams() where is_me), 'Designer', 'and joins as Designer');
select is((select count(*)::int from public.my_invitations()), 0, 'the invite is gone from her list');
select throws_ok(format('select public.accept_invitation(%L)', current_setting('test.inv')), 'P0002', null, 'it works once');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c02', false);
set local role authenticated;
select is((select count(*)::int from public.team_invitations_for((current_setting('test.team')::json ->> 'team_id')::uuid)), 0,
  'an accepted invite is no longer pending');
-- A second team, to decline, cancel and expire.
select set_config('test.team2', (select row_to_json(r)::text from public.create_team('Other (fake)') r), true);
select set_config('test.inv2', public.invite_to_team((current_setting('test.team2')::json ->> 'team_id')::uuid, 'fake-0c03@example.com')::text, true);
select set_config('test.inv3', public.invite_to_team((current_setting('test.team2')::json ->> 'team_id')::uuid, 'fake-0c05@example.com')::text, true);
select lives_ok(format('select public.cancel_invitation(%L)', current_setting('test.inv3')), 'a member cancels Sam''s invite');
select throws_ok(format('select public.cancel_invitation(%L)', current_setting('test.inv3')), 'P0002', null, 'once');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c05', false);
set local role authenticated;
select is((select count(*)::int from public.my_invitations()), 0, 'a cancelled invite doesn''t show');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000c03', false);
set local role authenticated;
select is((select team_name from public.my_invitations()), 'Other (fake)', 'Noor sees the second invite');
select lives_ok(format('select public.decline_invitation(%L)', current_setting('test.inv2')), 'and declines it');
select is((select count(*)::int from public.my_invitations()), 0, 'a declined invite doesn''t show');
select is((select count(*)::int from public.my_teams() where team_name = 'Other (fake)'), 0, 'declining doesn''t join');
reset role;

-- An expired invite doesn't show and can't be accepted.
select pg_temp.as_user('00000000-0000-4000-8000-000000000c02', false);
set local role authenticated;
select set_config('test.inv4', public.invite_to_team((current_setting('test.team2')::json ->> 'team_id')::uuid, 'fake-0c05@example.com')::text, true);
reset role;
update public.team_invitations set expires_at = now() - interval '1 minute' where id = current_setting('test.inv4')::uuid;
select pg_temp.as_user('00000000-0000-4000-8000-000000000c05', false);
set local role authenticated;
select is((select count(*)::int from public.my_invitations()), 0, 'an expired invite doesn''t show');
select throws_ok(format('select public.accept_invitation(%L)', current_setting('test.inv4')), 'P0002', null, 'or work');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000c02', false);
set local role authenticated;
select is((select count(*)::int from public.team_invitations_for((current_setting('test.team2')::json ->> 'team_id')::uuid)), 0,
  'nor in the team''s pending list');
reset role;

-- ---------------------------------------------------------------------------
-- Deleting a team: the owner only
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000c05', false);
set local role authenticated;
select throws_ok(format('select public.delete_team(%L)', current_setting('test.team')::json ->> 'team_id'), 'P0002', null,
  'someone not on the team cannot delete it');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000c04', false);
set local role authenticated;
select throws_ok(format('select public.delete_team(%L)', current_setting('test.team')::json ->> 'team_id'), '42501', null,
  'a member who isn''t the owner cannot delete it');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000c02', false);
set local role authenticated;
select lives_ok(format('select public.delete_team(%L)', current_setting('test.team')::json ->> 'team_id'), 'the owner deletes it');
select is((select count(*)::int from public.my_teams() where team_name = 'Subkonshis (fake)'), 0, 'it''s gone from the owner''s teams');
reset role;
select is((select count(*)::int from public.team_members where team_id = (current_setting('test.team')::json ->> 'team_id')::uuid), 0,
  'its members go with it');
select is((select count(*)::int from public.team_invitations where team_id = (current_setting('test.team')::json ->> 'team_id')::uuid), 0,
  'and its invites');

select * from finish();
rollback;
