-- Desktop notifications (#121, Stage 1). Plan: docs/plans/2026-12-13-121-notifications.md.
--
-- Ali (Dec 13): a desktop notification, as Gmail and Uber do, when a live
-- session or a brief is sent to you or your team, when a brief needs you,
-- and when you're invited to a team. The first version works while a Tap In
-- tab is open: the page already listens on the account's private
-- `inbox:<user id>` topic (#60), where triggers hint that something was sent
-- (`hint_send`, `hint_team_send`). The page reloads its lists on a hint and
-- notifies about what it hasn't seen before; nothing new leaves the browser.
--
-- This migration adds:
--   - notification_settings: the account's switches, one row per account,
--     written only by set_notification_settings (no row: the defaults);
--   - two more hints: a team invite to the account's confirmed email, and a
--     new brief in a session the account joined.
--
-- Hints are only "something changed": empty Broadcasts on the account's own
-- private topic. A failed hint never breaks the invite or the brief.

-- ---------------------------------------------------------------------------
-- The account's switches
-- ---------------------------------------------------------------------------

-- Defaults (Ali, Dec 13): sent to you by name on, sent to your team off,
-- team invites on. Briefs in sessions you joined count as "for you".
create table public.notification_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  sessions_to_me boolean not null default true,
  sessions_to_team boolean not null default false,
  briefs_to_me boolean not null default true,
  briefs_to_team boolean not null default false,
  invites boolean not null default true,
  updated_at timestamptz not null default now()
);

revoke all on public.notification_settings from anon, authenticated;
grant select on public.notification_settings to authenticated;
alter table public.notification_settings enable row level security;

create policy "accounts read their own notification settings" on public.notification_settings
  for select to authenticated using (user_id = (select auth.uid()));

-- The account page's one write: all five switches at once.
create function public.set_notification_settings(
  p_sessions_to_me boolean,
  p_sessions_to_team boolean,
  p_briefs_to_me boolean,
  p_briefs_to_team boolean,
  p_invites boolean
)
returns public.notification_settings
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_row public.notification_settings;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if p_sessions_to_me is null or p_sessions_to_team is null or p_briefs_to_me is null
     or p_briefs_to_team is null or p_invites is null then
    raise exception 'set every switch' using errcode = '22023';
  end if;

  insert into public.notification_settings as ns
    (user_id, sessions_to_me, sessions_to_team, briefs_to_me, briefs_to_team, invites)
  values ((select auth.uid()), p_sessions_to_me, p_sessions_to_team, p_briefs_to_me, p_briefs_to_team, p_invites)
  on conflict (user_id) do update
     set sessions_to_me = excluded.sessions_to_me,
         sessions_to_team = excluded.sessions_to_team,
         briefs_to_me = excluded.briefs_to_me,
         briefs_to_team = excluded.briefs_to_team,
         invites = excluded.invites,
         updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;
revoke execute on function public.set_notification_settings(boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_notification_settings(boolean, boolean, boolean, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Two more inbox hints
-- ---------------------------------------------------------------------------

-- A new team invite: the account whose confirmed email it's for, if there is
-- one (my_invitations shows it only to that account). An address with no
-- account has nobody to hint; #84's invite email reaches it. Inserts only:
-- inviting the same address again updates the pending invite, and the page
-- has already seen it.
create function public.hint_invitation() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    perform public.notify_inbox(u.id)
       from auth.users u
      where lower(u.email) = new.email
        and u.email_confirmed_at is not null
        and coalesce(u.is_anonymous, false) = false;
  exception
    when others then null; -- a hint must never break the invite
  end;
  return null;
end;
$$;
revoke execute on function public.hint_invitation() from public, anon, authenticated;

create trigger hint_invitation after insert on public.team_invitations
for each row execute function public.hint_invitation();

-- A new decision brief: every account that joined its session through a live
-- link, except the host's own (needs_me lists it for them, #60). Approvals
-- and Claude's questions don't notify (Ali, Dec 13), and anonymous browsers
-- can't listen on an inbox. A brief sent by name or to a team also hints
-- through hint_send / hint_team_send; the page notifies once either way.
create function public.hint_new_brief() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    perform public.notify_inbox(v.user_id)
       from (
         select distinct w.user_id
           from public.viewers w
           join public.links l on l.token = w.link_token and l.revoked_at is null
           join public.sessions s on s.id = w.session_id
           join auth.users u on u.id = w.user_id
          where w.session_id = new.session_id
            and s.status = 'live'
            and w.user_id is distinct from s.host_user
            and coalesce(u.is_anonymous, false) = false
            -- #71: not someone a sent link no longer opens for.
            and public.link_open_to(w.link_token, w.user_id)
       ) v;
  exception
    when others then null; -- a hint must never break the brief
  end;
  return null;
end;
$$;
revoke execute on function public.hint_new_brief() from public, anon, authenticated;

create trigger hint_new_brief after insert on public.decisions
for each row when (new.kind = 'choice' and new.status = 'open')
execute function public.hint_new_brief();
