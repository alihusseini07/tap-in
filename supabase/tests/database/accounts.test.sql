-- Accounts (#59, Stage 1): profiles, moving an anonymous browser's joins to
-- an account with a one-time ticket, and join_session's account name. Run
-- with `supabase test db`.
--
-- Browsers are simulated as in access.test.sql: request.jwt.claims carries
-- the user id and whether it's anonymous. All data is fake.
--
-- Fake ids:
--   Claude sessions  fake-acct-one, fake-acct-two (both shared)
--   users            f01 an anonymous browser (Noor before signing in)
--                    f02 Noor's account
--                    f03 another anonymous browser (Sam)
--                    f04 another account (Kai, no name yet)

begin;
create extension if not exists pgtap with schema extensions;

select plan(42);

select has_table('public', 'profiles', 'profiles exists');
select has_table('public', 'account_moves', 'account_moves exists');
select has_function('public', 'begin_account_move', array[]::text[], 'begin_account_move exists');
select has_function('public', 'finish_account_move', array['text'], 'finish_account_move exists');
select has_function('public', 'set_profile_name', array['text'], 'set_profile_name exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000f01', true),   -- Noor's browser
  ('00000000-0000-4000-8000-000000000f02', false),  -- Noor's account
  ('00000000-0000-4000-8000-000000000f03', true),   -- Sam's browser
  ('00000000-0000-4000-8000-000000000f04', false);  -- Kai's account
-- Accounts have confirmed emails (#59: is_account() checks it).
update auth.users set email = coalesce(email, 'fake-' || right(id::text, 4) || '@example.com'), email_confirmed_at = now()
 where not is_anonymous and email_confirmed_at is null;

-- Two shared sessions; Noor's browser joins both (session one through both
-- its links), Sam joins session one.
set local role service_role;
select set_config('test.s1', (select row_to_json(r)::text from public.start_sharing('fake-acct-one', 'demo-app') r), true);
select set_config('test.s2', (select row_to_json(r)::text from public.start_sharing('fake-acct-two', 'other-app') r), true);
insert into public.links (session_id) values ((current_setting('test.s1')::json->>'session_id')::uuid)
returning set_config('test.s1b', token, true);
reset role;

create function pg_temp.as_user(p_id text, p_anonymous boolean) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

select pg_temp.as_user('00000000-0000-4000-8000-000000000f01', true);
set local role authenticated;
select public.join_session(current_setting('test.s1')::json->>'token', 'Noor');
select public.join_session(current_setting('test.s1b'), null);
select public.join_session(current_setting('test.s2')::json->>'token', null);
select public.send_steer((current_setting('test.s1')::json->>'session_id')::uuid, 'Check the mobile layout');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000f03', true);
set local role authenticated;
select public.join_session(current_setting('test.s1')::json->>'token', 'Sam');
reset role;

select is((select array_agg(display_name) from public.viewers
            where user_id = '00000000-0000-4000-8000-000000000f01'
              and session_id = (current_setting('test.s1')::json->>'session_id')::uuid),
  array['Noor', 'Noor'], 'an anonymous browser keeps its earlier name in a session when it joins with none');

-- ---------------------------------------------------------------------------
-- Nobody reads or writes the tables directly
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.profiles$$, '42501', null, 'anon cannot read profiles');
select throws_ok($$select public.begin_account_move()$$, '42501', null, 'anon cannot call begin_account_move');
select throws_ok($$select * from public.finish_account_move('x')$$, '42501', null, 'anon cannot call finish_account_move');
select throws_ok($$select public.set_profile_name('Noor')$$, '42501', null, 'anon cannot call set_profile_name');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000f02', false);
set local role authenticated;
select throws_ok($$select * from public.account_moves$$, '42501', null, 'an account cannot read account_moves');
select throws_ok($$insert into public.profiles (user_id, display_name) values ('00000000-0000-4000-8000-000000000f02', 'Noor')$$,
  '42501', null, 'an account cannot write profiles directly');
reset role;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000f02', false);
set local role authenticated;
select throws_ok($$select public.begin_account_move()$$, '28000', null,
  'an account cannot begin a move (it has no anonymous joins)');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000f03', true);
set local role authenticated;
select throws_ok($$select * from public.finish_account_move('x')$$, '28000', null,
  'an anonymous browser cannot finish a move');
select throws_ok($$select public.set_profile_name('Sam')$$, '28000', null,
  'an anonymous browser cannot set an account name');
reset role;

-- ---------------------------------------------------------------------------
-- Moving Noor's browser to her account
-- ---------------------------------------------------------------------------

-- An earlier ticket is replaced by a new one.
select pg_temp.as_user('00000000-0000-4000-8000-000000000f01', true);
set local role authenticated;
select set_config('test.old_ticket', public.begin_account_move(), true);
select set_config('test.ticket', public.begin_account_move(), true);
reset role;

select is((select count(*)::int from public.account_moves where anon_user = '00000000-0000-4000-8000-000000000f01'), 1,
  'a browser has one ticket at a time');
select ok(char_length(current_setting('test.ticket')) = 22, 'the ticket is 22 characters (128 bits)');

select pg_temp.as_user('00000000-0000-4000-8000-000000000f02', false);
set local role authenticated;
select throws_ok(format($$select * from public.finish_account_move(%L)$$, current_setting('test.old_ticket')), 'P0002', null,
  'a replaced ticket does not work');
select throws_ok($$select * from public.finish_account_move('not-a-ticket')$$, 'P0002', null,
  'an unknown ticket does not work');
select is((select row(moved, display_name)::text from public.finish_account_move(current_setting('test.ticket'))),
  row(3, 'Noor')::text, 'the move takes all three joins, and the browser''s name for the account');
select ok(public.can_view_session((current_setting('test.s1')::json->>'session_id')::uuid),
  'the account can see session one');
select ok(public.can_view_session((current_setting('test.s2')::json->>'session_id')::uuid),
  'the account can see session two');
select is((select display_name from public.profiles), 'Noor', 'the account reads its own name');
select throws_ok(format($$select * from public.finish_account_move(%L)$$, current_setting('test.ticket')), 'P0002', null,
  'a ticket works once');
reset role;

select is((select count(*)::int from public.viewers where user_id = '00000000-0000-4000-8000-000000000f01'), 0,
  'the browser has no joins left');
select is((select count(*)::int from public.steers where author_user = '00000000-0000-4000-8000-000000000f02'), 1,
  'the browser''s steer is now the account''s');
select is((select count(*)::int from public.viewers where user_id = '00000000-0000-4000-8000-000000000f03'), 1,
  'Sam''s join is untouched');

select pg_temp.as_user('00000000-0000-4000-8000-000000000f01', true);
set local role authenticated;
select ok(not public.can_view_session((current_setting('test.s1')::json->>'session_id')::uuid),
  'the anonymous browser can no longer see session one');
reset role;

-- An expired ticket doesn't work.
select pg_temp.as_user('00000000-0000-4000-8000-000000000f03', true);
set local role authenticated;
select set_config('test.sam_ticket', public.begin_account_move(), true);
reset role;
update public.account_moves set expires_at = now() - interval '1 second'
 where ticket = current_setting('test.sam_ticket');

select pg_temp.as_user('00000000-0000-4000-8000-000000000f04', false);
set local role authenticated;
select throws_ok(format($$select * from public.finish_account_move(%L)$$, current_setting('test.sam_ticket')), 'P0002', null,
  'an expired ticket does not work');
reset role;

select is((select count(*)::int from public.viewers where user_id = '00000000-0000-4000-8000-000000000f03'), 1,
  'an expired ticket moves nothing');

-- A browser named only "Guest" gives the account no name: the page asks.
select pg_temp.as_user('00000000-0000-4000-8000-000000000f03', true);
set local role authenticated;
select public.join_session(current_setting('test.s2')::json->>'token', 'Guest');
select public.join_session(current_setting('test.s1')::json->>'token', 'Guest');
select set_config('test.sam_ticket', public.begin_account_move(), true);
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000f04', false);
set local role authenticated;
select is((select row(moved, display_name)::text from public.finish_account_move(current_setting('test.sam_ticket'))),
  row(2, null::text)::text, 'a browser named Guest gives the account no name');
select is((select count(*)::int from public.profiles), 0, 'an account reads no other account''s profile');
reset role;

-- ---------------------------------------------------------------------------
-- Names
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000f04', false);
set local role authenticated;
select throws_ok($$select public.set_profile_name('   ')$$, '23514', null, 'a blank name is refused');
select throws_ok(format($$select public.set_profile_name(%L)$$, repeat('k', 61)), '23514', null,
  'a name over 60 characters is refused');
select is((select display_name from public.set_profile_name('  Kai  ')), 'Kai', 'a name is trimmed');
reset role;

select is((select array_agg(distinct display_name) from public.viewers where user_id = '00000000-0000-4000-8000-000000000f04'),
  array['Kai'], 'the account''s name is its name in every session it joined');

-- A signed-in account joins under its name when the page gives none.
set local role service_role;
select set_config('test.s3', (select row_to_json(r)::text from public.start_sharing('fake-acct-three', 'third-app') r), true);
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000f02', false);
set local role authenticated;
select public.join_session(current_setting('test.s3')::json->>'token', null);
reset role;
select is((select display_name from public.viewers
            where user_id = '00000000-0000-4000-8000-000000000f02'
              and session_id = (current_setting('test.s3')::json->>'session_id')::uuid),
  'Noor', 'an account with no name given joins under its account name');

-- A new anonymous browser with no name is still "Guest".
insert into auth.users (id, is_anonymous) values ('00000000-0000-4000-8000-000000000f05', true);
select pg_temp.as_user('00000000-0000-4000-8000-000000000f05', true);
set local role authenticated;
select public.join_session(current_setting('test.s3')::json->>'token', null);
reset role;
select is((select display_name from public.viewers where user_id = '00000000-0000-4000-8000-000000000f05'),
  'Guest', 'a new anonymous browser with no name is still Guest');

-- A browser name cut at 60 characters can end in a space (join_session trims,
-- then cuts): the account's name is trimmed again, so the move still works.
insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000f06', true),
  ('00000000-0000-4000-8000-000000000f07', false);
-- Accounts have confirmed emails (#59: is_account() checks it).
update auth.users set email = coalesce(email, 'fake-' || right(id::text, 4) || '@example.com'), email_confirmed_at = now()
 where not is_anonymous and email_confirmed_at is null;
select pg_temp.as_user('00000000-0000-4000-8000-000000000f06', true);
set local role authenticated;
select public.join_session(current_setting('test.s3')::json->>'token', repeat('a', 59) || ' b');
select set_config('test.long_ticket', public.begin_account_move(), true);
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-000000000f07', false);
set local role authenticated;
select is((select display_name from public.finish_account_move(current_setting('test.long_ticket'))), repeat('a', 59),
  'a browser name ending in a space after the cut still moves, trimmed');
reset role;

-- A user that isn't anonymous but never confirmed an email (an anonymous user
-- that attached someone's email without proving it) is not an account.
insert into auth.users (id, is_anonymous, email) values
  ('00000000-0000-4000-8000-000000000f08', false, 'fake-unproven@example.com');
select pg_temp.as_user('00000000-0000-4000-8000-000000000f08', false);
set local role authenticated;
select throws_ok($$select public.set_profile_name('Not me')$$, '28000', null,
  'an unconfirmed email is not an account');
select throws_ok($$select * from public.finish_account_move('x')$$, '28000', null,
  'nor can it take a browser''s joins');
reset role;

-- Every join Noor's account holds: both links of session one, two and three.
select is((select count(*)::int from public.viewers where user_id = '00000000-0000-4000-8000-000000000f02'), 4,
  'Noor''s account holds its four joins');

select * from finish();
rollback;
