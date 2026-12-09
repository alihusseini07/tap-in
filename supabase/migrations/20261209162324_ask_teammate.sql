-- ask_teammate (#8): a decision brief becomes a decisions row plus its /d/
-- link, in one call. Plan: docs/plans/2026-12-09-8-ask-teammate.md.
--
-- Called only by the Edge Function (service_role); browsers can't (grants at
-- the end). Runs with the caller's rights: service_role bypasses RLS.

-- Create a decision for the live session `p_claude_session_id` and return
-- it with its /d/ link.
-- - Only for a live session: an unknown or ended session returns no row, and
--   nothing is written. The plugin starts sharing first (Ali, Dec 9).
-- - Idempotent on `p_tool_use_id` (the ask_teammate call's id): a repeat
--   returns the same decision and its live /d/ link (reused = true). If that
--   link was revoked by an earlier stop, a new one is made. A call id that
--   belongs to another session is refused (22023).
-- - A null `p_tool_use_id` (the host's /ask-teammate, #11) always makes a
--   new decision.
-- - When there are options, a recommendation must be one of their labels
--   (22023): answer_decision matches answers by label. The table's checks
--   cover the rest (23514): lengths, options' shape, brief an object, source.
create function public.create_decision(
  p_claude_session_id text,
  p_question text,
  p_tool_use_id text default null,
  p_source text default 'claude',
  p_role text default null,
  p_assignee text default null,
  p_options jsonb default '[]',
  p_recommendation text default null,
  p_recommendation_reason text default null,
  p_brief jsonb default '{}',
  p_blocking boolean default false
)
returns table (decision_id uuid, token text, reused boolean)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session_id uuid;
  v_options jsonb := coalesce(p_options, '[]'::jsonb);
  v_decision public.decisions;
  v_reused boolean := false;
  v_token text;
begin
  if nullif(btrim(p_claude_session_id), '') is null then
    raise exception 'a Claude session id is required' using errcode = '22023';
  end if;

  -- Lock the session row so a concurrent stop_sharing can't end it between
  -- this check and the inserts.
  select s.id into v_session_id from public.sessions s
   where s.claude_session_id = p_claude_session_id and s.status = 'live'
     for share;
  if v_session_id is null then
    return;
  end if;

  if p_recommendation is not null
     and jsonb_typeof(v_options) = 'array' and jsonb_array_length(v_options) > 0
     and not exists (select 1 from jsonb_array_elements(v_options) o
                      where o->>'label' = p_recommendation) then
    raise exception 'the recommendation must be one of the options'' labels' using errcode = '22023';
  end if;

  if p_tool_use_id is not null then
    insert into public.decisions (session_id, tool_use_id, source, role, assignee, question,
                                  options, recommendation, recommendation_reason, brief, blocking)
    values (v_session_id, p_tool_use_id, p_source, p_role, p_assignee, p_question, v_options,
            p_recommendation, p_recommendation_reason, coalesce(p_brief, '{}'::jsonb),
            coalesce(p_blocking, false))
    on conflict (tool_use_id) do nothing
    returning * into v_decision;

    if v_decision.id is null then
      select d.* into v_decision from public.decisions d where d.tool_use_id = p_tool_use_id;
      if v_decision.session_id <> v_session_id then
        raise exception 'this call id belongs to another session' using errcode = '22023';
      end if;
      v_reused := true;
      select l.token into v_token from public.links l
       where l.decision_id = v_decision.id and l.revoked_at is null
       order by l.created_at desc
       limit 1;
    end if;
  else
    insert into public.decisions (session_id, source, role, assignee, question, options,
                                  recommendation, recommendation_reason, brief, blocking)
    values (v_session_id, p_source, p_role, p_assignee, p_question, v_options, p_recommendation,
            p_recommendation_reason, coalesce(p_brief, '{}'::jsonb), coalesce(p_blocking, false))
    returning * into v_decision;
  end if;

  if v_token is null then
    insert into public.links (session_id, decision_id) values (v_session_id, v_decision.id)
    returning token into v_token;
  end if;

  return query select v_decision.id, v_token, v_reused;
end;
$$;

-- Server only. Supabase grants new functions to anon and authenticated by
-- default, so take that back (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.create_decision(text, text, text, text, text, text, jsonb, text, text, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.create_decision(text, text, text, text, text, text, jsonb, text, text, jsonb, boolean)
  to service_role;
