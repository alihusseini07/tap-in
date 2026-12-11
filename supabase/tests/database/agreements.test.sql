-- Agreeing to "What Tap In does" (#98, Stage 2): an account records which
-- version of the Agree page it agreed to, and when. Run with
-- `supabase test db`.
--
-- Browsers are simulated as in access.test.sql: request.jwt.claims carries
-- the user id and whether it's anonymous. All data is fake.
--
-- Fake ids:
--   users  a01 an anonymous browser
--          a02 Noor's account
--          a03 Kai's account
--          a04 a user who isn't anonymous but never confirmed an email

begin;
create extension if not exists pgtap with schema extensions;

select plan(21);

select has_table('public', 'agreements', 'agreements exists');
select has_function('public', 'agree_to_terms', array['integer'], 'agree_to_terms exists');

insert into auth.users (id, is_anonymous) values
  ('00000000-0000-4000-8000-000000000a01', true),
  ('00000000-0000-4000-8000-000000000a02', false),
  ('00000000-0000-4000-8000-000000000a03', false),
  ('00000000-0000-4000-8000-000000000a04', false);
-- Accounts have confirmed emails (#59: is_account() checks it); a04 doesn't.
update auth.users set email = 'fake-' || right(id::text, 4) || '@example.com', email_confirmed_at = now()
 where id in ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-000000000a03');

create function pg_temp.as_user(p_id text, p_anonymous boolean) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated', 'is_anonymous', p_anonymous)::text, true);
$$;

-- ---------------------------------------------------------------------------
-- Nobody without an account reads, writes or agrees
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok($$select * from public.agreements$$, '42501', null, 'anon cannot read agreements');
select throws_ok($$select public.agree_to_terms(1)$$, '42501', null, 'anon cannot call agree_to_terms');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000a01', true);
set local role authenticated;
select throws_ok($$select public.agree_to_terms(1)$$, '28000', null, 'an anonymous browser (anyone with a link) cannot agree');
select throws_ok(
  $$insert into public.agreements (user_id, terms_version) values ('00000000-0000-4000-8000-000000000a01', 1)$$,
  '42501', null, 'a browser cannot write agreements directly');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000a04', false);
set local role authenticated;
select throws_ok($$select public.agree_to_terms(1)$$, '28000', null, 'a user with no confirmed email cannot agree');
reset role;

-- ---------------------------------------------------------------------------
-- An account agrees, and reads only its own row
-- ---------------------------------------------------------------------------

select pg_temp.as_user('00000000-0000-4000-8000-000000000a02', false);
set local role authenticated;
select is((select count(*) from public.agreements)::int, 0, 'an account that never agreed has no row');
select throws_ok($$select public.agree_to_terms(0)$$, '22023', null, 'version 0 is refused');
select throws_ok($$select public.agree_to_terms(null)$$, '22023', null, 'no version is refused');
select is((select terms_version from public.agree_to_terms(1)), 1, 'Noor agrees to version 1');
select is((select terms_version from public.agreements), 1, 'Noor reads her agreement');
select isnt((select agreed_at from public.agreements), null, 'it records when');
reset role;

-- Backdate it, so a later agreement's time can be told apart.
update public.agreements set agreed_at = now() - interval '1 day'
 where user_id = '00000000-0000-4000-8000-000000000a02';

select pg_temp.as_user('00000000-0000-4000-8000-000000000a02', false);
set local role authenticated;
select is((select terms_version from public.agree_to_terms(3)), 3, 'agreeing to a newer version raises it');
select ok((select agreed_at > now() - interval '1 hour' from public.agreements), 'a newer version sets a new time');
reset role;

update public.agreements set agreed_at = now() - interval '1 day'
 where user_id = '00000000-0000-4000-8000-000000000a02';

select pg_temp.as_user('00000000-0000-4000-8000-000000000a02', false);
set local role authenticated;
select is((select terms_version from public.agree_to_terms(2)), 3, 'an older version (a stale tab) does not lower it');
select ok((select agreed_at < now() - interval '1 hour' from public.agreements), 'an older version leaves the time alone');
select is((select terms_version from public.agree_to_terms(3)), 3, 'agreeing to the same version again changes nothing');
select ok((select agreed_at < now() - interval '1 hour' from public.agreements), 'nor its time');
reset role;

select pg_temp.as_user('00000000-0000-4000-8000-000000000a03', false);
set local role authenticated;
select is((select count(*) from public.agreements)::int, 0, 'Kai cannot see Noor''s agreement');
select throws_ok(
  $$update public.agreements set terms_version = 99$$,
  '42501', null, 'an account cannot change agreements directly');
reset role;

select * from finish();
rollback;
