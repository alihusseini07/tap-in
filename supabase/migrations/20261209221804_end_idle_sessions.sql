-- End shared sessions whose host vanished (#43; plan:
-- docs/plans/2026-12-09-43-end-session-on-quit.md).
--
-- A normal quit stops the share through the plugin's SessionEnd hook. A
-- crash, `kill -9` or a dead laptop runs no hook, so the server ends a live
-- session once the host's plugin has written nothing for 60 minutes (Ali,
-- Dec 9), checked every 5 minutes by pg_cron.
--
-- "Last seen" is worked out from timestamps the plugin's requests already
-- write, so no event has to update the sessions row: that would send every
-- viewer a Realtime update per step. Every step, decision and link comes
-- from the host's plugin; a teammate's answer or steer doesn't count, since
-- it says nothing about whether the host is still there.

-- When the host's plugin last wrote anything for the session: sharing
-- started (the session, or a new link when it was shared again), a step
-- started or finished, or a decision was created.
create function public.session_last_seen(p_session_id uuid)
returns timestamptz
language sql stable set search_path = ''
as $$
  select greatest(
    (select s.created_at from public.sessions s where s.id = p_session_id),
    (select max(l.created_at) from public.links l where l.session_id = p_session_id),
    (select max(greatest(st.started_at, st.finished_at)) from public.steps st where st.session_id = p_session_id),
    (select max(d.created_at) from public.decisions d where d.session_id = p_session_id)
  );
$$;

-- End every live session not seen for `p_idle`, exactly as stop_sharing
-- does: revoke every link and mark it ended, so the #13 trigger tells open
-- pages. Each session is locked and checked again before it's stopped, so
-- an event arriving meanwhile keeps it live, and running it twice is safe.
-- Returns how many sessions it ended.
create function public.end_idle_sessions(p_idle interval)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_session record;
  v_ended integer := 0;
begin
  if p_idle is null or p_idle < interval '1 minute' then
    raise exception 'an idle time of at least a minute is required' using errcode = '22023';
  end if;

  for v_session in
    select s.id, s.claude_session_id from public.sessions s
     where s.status = 'live'
       and public.session_last_seen(s.id) < now() - p_idle
  loop
    perform 1 from public.sessions s
     where s.id = v_session.id and s.status = 'live'
       for update skip locked;
    if found and public.session_last_seen(v_session.id) < now() - p_idle then
      perform public.stop_sharing(v_session.claude_session_id);
      v_ended := v_ended + 1;
    end if;
  end loop;

  return v_ended;
end;
$$;

-- Server only (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.session_last_seen(uuid) from public, anon, authenticated;
revoke execute on function public.end_idle_sessions(interval) from public, anon, authenticated;
grant execute on function public.session_last_seen(uuid) to service_role;
grant execute on function public.end_idle_sessions(interval) to service_role;

-- Every 5 minutes, so a vanished host's links close within about 65 minutes.
-- pg_cron ships preloaded in Supabase's database image, locally, in CI's
-- `supabase db start`, and on hosted projects.
create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'end-idle-sessions',
  '*/5 * * * *',
  $$select public.end_idle_sessions(interval '60 minutes')$$
);
