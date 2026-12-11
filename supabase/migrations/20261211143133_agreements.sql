-- Agreeing to "What Tap In does" (#98, Stage 2): each account records which
-- version of the Agree page it agreed to, and when. Plan:
-- docs/plans/2026-12-11-98-onboarding.md.
--
-- The page's text and its version number live in the web app
-- (web/src/lib/whatTapInDoes.ts). The page compares the version stored here
-- with its own and asks again when its own is newer. The server doesn't know
-- the page's version: an account stores its own claim that it agreed, which
-- is what this consent is. It's informed consent, not a lock: the plugin is
-- public, and nothing here stops anyone installing it.
--
-- A table of its own, not columns on profiles (Ali, Dec 11): an account can
-- skip naming itself, so it may have no profiles row, and display_name is
-- not null.

create table public.agreements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  terms_version integer not null check (terms_version > 0),
  agreed_at timestamptz not null default now()
);

revoke all on public.agreements from anon, authenticated;
grant select on public.agreements to authenticated;

alter table public.agreements enable row level security;

create policy "accounts read their own agreement" on public.agreements
  for select to authenticated using (user_id = (select auth.uid()));

-- Agree to version p_version of the page. Keeps the highest version agreed:
-- a stale tab agreeing to an older page doesn't lower it. agreed_at is the
-- time the stored version was first agreed to.
-- Errors: 28000 = not an account (anyone with a link is `authenticated`, so
-- is_account() is the check); 22023 = not a version.
create function public.agree_to_terms(p_version integer) returns public.agreements
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_row public.agreements;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if p_version is null or p_version < 1 then
    raise exception 'not a version of the page' using errcode = '22023';
  end if;

  insert into public.agreements (user_id, terms_version) values (auth.uid(), p_version)
  on conflict (user_id) do update
    set terms_version = excluded.terms_version, agreed_at = now()
    where public.agreements.terms_version < excluded.terms_version;

  select * into v_row from public.agreements a where a.user_id = auth.uid();
  return v_row;
end;
$$;

revoke execute on function public.agree_to_terms(integer) from public, anon;
grant execute on function public.agree_to_terms(integer) to authenticated;
