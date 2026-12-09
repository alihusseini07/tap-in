-- Push "sharing stopped" to open live pages (#13).
--
-- stop_sharing revokes every link in the same transaction that ends the
-- session. Realtime checks row-level security after the commit, so a viewer
-- never receives the session's update to `ended`: their access is already
-- gone. This trigger sends a Broadcast message instead, on the topic
-- `session:<id>`, whenever a session's status turns `ended`, by any path.
--
-- The topic is public (private = false), so no Realtime policies are needed.
-- (A private topic's access check against a viewer whose link was just
-- revoked was not tried.) Anyone who knows a session's random id can hear
-- that it ended, and nothing else: the payload carries no data (realtime.send
-- adds only a message id). Anyone can also send `ended` on the topic, so the
-- page treats it as a hint: it reloads the session row, and only a missing
-- row (links revoked) or `ended` status means sharing stopped.

create function public.broadcast_session_ended() returns trigger
language plpgsql set search_path = ''
as $$
begin
  begin
    perform realtime.send('{}'::jsonb, 'ended', 'session:' || new.id, false);
  exception
    -- realtime.send() is created by the Realtime service. Without it (CI's
    -- database-only stack) stopping must still work.
    when undefined_function then null;
  end;
  return null;
end;
$$;

create trigger broadcast_session_ended
after update of status on public.sessions
for each row
when (new.status = 'ended' and old.status is distinct from 'ended')
execute function public.broadcast_session_ended();

-- Server only (docs/data-model.md, "Rules for later migrations"). Postgres
-- runs triggers whatever the caller's execute rights.
revoke execute on function public.broadcast_session_ended() from public, anon, authenticated;
