-- Presence: who's watching (#15).
--
-- The live page shows who else is watching through Realtime Presence on a
-- private channel, `presence:<session id>`. A private channel is checked
-- against RLS on realtime.messages (Realtime Authorization): when a channel
-- joins, Realtime checks as the signed-in browser whether it may read
-- (select) and send (insert) messages on the channel's topic. These two
-- policies allow both only for presence, only on `presence:<uuid>`, and only
-- when the browser can view that session through a live link: the same rule
-- as every table (public.can_view_session).
--
-- - A topic that isn't `presence:<uuid>` allows nothing, without an error: the
--   `case` checks the shape before the cast, which plain `and` doesn't promise.
-- - Realtime checks presence policies only when the channel joins with
--   presence on, which supabase-js does when a presence listener is set
--   before subscribing. Without one the join is refused.
-- - Policies are checked at join and cached until the browser's token changes
--   (Supabase's docs; seen in realtime-check.mjs), so a browser already in the
--   channel keeps it after its link is revoked, until its next token refresh.
--   The page leaves the channel when sharing stops.
-- - #13's public `session:<id>` Broadcast topic isn't affected: public
--   channels don't go through these policies.
--
-- realtime.messages comes from Realtime's own migrations. With the pinned CLI
-- (2.122.0) a database-only start (`supabase db start`, as in CI) has it too,
-- but #13 found a start without realtime.send(), so the policies are created
-- only if the table is there. pgTAP (presence.test.sql) checks them, and
-- supabase/tests/realtime-check.mjs checks them end to end.

do $migration$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages does not exist: presence policies skipped';
    return;
  end if;

  execute $policy$
    create policy "viewers receive presence in their sessions" on realtime.messages
      for select to authenticated
      using (
        realtime.messages.extension = 'presence'
        and realtime.messages.topic = (select realtime.topic())
        and case
          when (select realtime.topic()) ~ '^presence:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then public.can_view_session(substr((select realtime.topic()), 10)::uuid)
          else false
        end
      )
  $policy$;

  execute $policy$
    create policy "viewers track presence in their sessions" on realtime.messages
      for insert to authenticated
      with check (
        realtime.messages.extension = 'presence'
        and realtime.messages.topic = (select realtime.topic())
        and case
          when (select realtime.topic()) ~ '^presence:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then public.can_view_session(substr((select realtime.topic()), 10)::uuid)
          else false
        end
      )
  $policy$;
end;
$migration$;
