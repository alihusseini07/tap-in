-- An account must have proved its email (#59, pre-PR audit). Plan:
-- docs/plans/2026-12-10-59-accounts.md.
--
-- is_account() trusted the token's is_anonymous claim alone. With email
-- confirmations off (the local stack's old setting), an anonymous user could
-- attach anyone's email with updateUser({ email }), stop being anonymous, and
-- pass it, without proving the email was theirs. Now the user must also be
-- non-anonymous with a confirmed email in auth.users. Signing in with an
-- emailed code confirms the email, so real accounts always pass. Email
-- confirmations are on locally too now (supabase/config.toml), as on the
-- hosted project.

create or replace function public.is_account() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and exists (
       select 1 from auth.users u
        where u.id = (select auth.uid())
          and not u.is_anonymous
          and u.email is not null
          and u.email_confirmed_at is not null
     )
$$;

revoke execute on function public.is_account() from public, anon, authenticated;
