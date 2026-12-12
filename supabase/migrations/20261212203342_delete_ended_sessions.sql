-- Delete ended sessions after 7 days (#101; plan:
-- docs/plans/2026-12-12-101-delete-ended-sessions.md).
--
-- stop_sharing only revokes a session's links: until now its rows stayed on
-- the server with no end date (#98's finding). A daily pg_cron job now
-- deletes every session that stopped sharing more than 7 days ago (Ali,
-- Dec 12), and everything in it.
--
-- - Everything goes by cascade: steps, decisions, steers, links, viewers,
--   files and file_texts hang off sessions, and sends and team_sends off
--   links, all `on delete cascade`. One statement is one transaction.
-- - The clock is the last stop: start_sharing sets ended_at = null when a
--   session is shared again (#79), so a re-shared session is live and never
--   matches. If start_sharing revives a row while the delete runs, the delete
--   waits on its lock, checks the row again, and skips it.
-- - Sharing a deleted session again makes a new row (start_sharing's insert).
-- - Realtime sends the deletes to every subscriber, ids only (docs/data-model.md,
--   "Delete events skip RLS"); pages ignore ids they don't hold.

-- Deletes every ended session that stopped sharing more than `p_after` ago,
-- with everything in it. Returns how many sessions it deleted. Refuses less
-- than a day (22023), so a typo in the schedule can't delete every ended
-- session at once.
create function public.delete_ended_sessions(p_after interval)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if p_after is null or p_after < interval '1 day' then
    raise exception 'a wait of at least a day is required' using errcode = '22023';
  end if;

  delete from public.sessions s
   where s.status = 'ended'
     and s.ended_at < now() - p_after;
  get diagnostics v_deleted = row_count;

  return v_deleted;
end;
$$;

-- Server only (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.delete_ended_sessions(interval) from public, anon, authenticated;
grant execute on function public.delete_ended_sessions(interval) to service_role;

-- Indexes for the cascade: without them each deleted session would scan the
-- whole table. steers had only a partial index (undelivered notes), and
-- sends' and team_sends' unique keys lead with another column.
create index steers_session_id_idx on public.steers (session_id);
create index sends_link_token_idx on public.sends (link_token);
create index team_sends_link_token_idx on public.team_sends (link_token);

-- Daily at 04:00 UTC. The 7 days are set here only (docs/data-model.md).
select cron.schedule(
  'delete-ended-sessions',
  '0 4 * * *',
  $$select public.delete_ended_sessions(interval '7 days')$$
);
