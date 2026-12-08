-- /collaborate (#4): start and stop sharing a session.
-- Plan: docs/plans/2026-12-08-4-collaborate.md.
--
-- Called only by the Edge Function (service_role). Browsers can't call
-- either function (grants at the end). They run with the caller's rights;
-- service_role bypasses RLS, so no security definer is needed.

-- Start sharing the Claude Code session `p_claude_session_id` and return its
-- session-wide link. Idempotent:
-- - new session: create the session and a /s/ link;
-- - live session with a live /s/ link: return that link (reused = true);
-- - ended session (sharing was stopped): make it live again with a new link.
--   The old links stay revoked.
-- The session row is locked first, so two calls at once can't make two links.
create function public.start_sharing(p_claude_session_id text, p_project text default null)
returns table (session_id uuid, token text, reused boolean)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session public.sessions;
  v_token text;
begin
  if nullif(btrim(p_claude_session_id), '') is null then
    raise exception 'a Claude session id is required' using errcode = '22023';
  end if;

  insert into public.sessions (claude_session_id, project)
  values (p_claude_session_id, nullif(btrim(p_project), ''))
  on conflict (claude_session_id) do nothing;

  select s.* into v_session from public.sessions s
   where s.claude_session_id = p_claude_session_id
     for update;

  if v_session.status = 'live' then
    select l.token into v_token from public.links l
     where l.session_id = v_session.id
       and l.decision_id is null
       and l.revoked_at is null
     order by l.created_at desc
     limit 1;
    if v_token is not null then
      return query select v_session.id, v_token, true;
      return;
    end if;
  else
    update public.sessions s
       set status = 'live',
           ended_at = null,
           project = coalesce(nullif(btrim(p_project), ''), s.project)
     where s.id = v_session.id;
  end if;

  insert into public.links (session_id) values (v_session.id)
  returning token into v_token;

  return query select v_session.id, v_token, false;
end;
$$;

-- Stop sharing: revoke every live link for the session (/s/ and /d/), so
-- everyone who joined loses access at once, and mark the session ended.
-- Viewers can then no longer steer or answer either: send_steer and
-- answer_decision need a live link. Returns how many links were revoked;
-- 0 for an unknown session or one already stopped.
create function public.stop_sharing(p_claude_session_id text)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_session_id uuid;
  v_revoked integer;
begin
  select s.id into v_session_id from public.sessions s
   where s.claude_session_id = p_claude_session_id
     for update;
  if v_session_id is null then
    return 0;
  end if;

  update public.links l set revoked_at = now()
   where l.session_id = v_session_id and l.revoked_at is null;
  get diagnostics v_revoked = row_count;

  update public.sessions s set status = 'ended', ended_at = now()
   where s.id = v_session_id and s.status = 'live';

  return v_revoked;
end;
$$;

-- Server only. Supabase grants new functions to anon and authenticated by
-- default, so take that back (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.start_sharing(text, text) from public, anon, authenticated;
revoke execute on function public.stop_sharing(text) from public, anon, authenticated;
grant execute on function public.start_sharing(text, text) to service_role;
grant execute on function public.stop_sharing(text) to service_role;
