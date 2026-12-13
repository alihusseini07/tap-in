-- #107, Stage 4 (plan: docs/plans/2026-12-12-107-latency-and-tokens.md):
-- record a step and claim answers and notes in one database call.
--
-- An `event` with `deliver` (the main agent's prompt, PostToolUse,
-- PostToolUseFailure and Stop) made three calls in a row from the Edge
-- Function: record_step, claim_answers, then claim_steers under the same
-- claim id. On the hosted project that was about 100 ms of each such hook's
-- round trip, which Claude waits for. record_and_claim runs the same three
-- functions, unchanged, in one call and one transaction.
--
-- Returns:
--   {"live": false} when the session isn't live (never shared, stopped, or
--     ended for being idle, #43), as the Edge Function's `notLive` did;
--   otherwise {"step": <id or null>, "answers": [...], "steers": [...]}, plus
--     "claim_id" when anything was claimed. Each answer has claim_answers'
--     columns without the claim id; each note, claim_steers' columns.
-- An event record_step refuses raises 22023, as record_step does. A claim
-- that fails is skipped (a warning in the database log), so the step is kept
-- and what's waiting comes at a later hook.
--
-- The lease itself is claim_delivery: answers, then notes under the same
-- claim id. The idle listener's `listen` (#78) calls it too (architecture
-- review), so "one claim for both" is defined once, here, and `listen`
-- makes one database call per look instead of two.
--
-- record_step, claim_answers and claim_steers stay, unchanged: the events
-- without `deliver` use record_step, and claim_delivery calls the two claims.

-- claim_delivery: lease the live session's waiting answers (at most 5) and
-- notes (at most 3) under one claim id: the answers' id, or a new one, so one
-- ack covers both. Returns {"answers": [...], "steers": [...]}, plus
-- "claim_id" when anything was claimed; nothing for a session that isn't
-- live (the claims need a live session). A claim that fails is skipped, with
-- a warning in the database log: what's waiting comes at a later call.
create function public.claim_delivery(p_claude_session_id text)
returns jsonb
language plpgsql volatile set search_path = ''
as $$
declare
  v_claim uuid;
  v_answers jsonb;
  v_steers jsonb;
begin
  begin
    select min(a.claim_id::text)::uuid,
           coalesce(jsonb_agg(to_jsonb(a) - 'claim_id'), '[]'::jsonb)
      into v_claim, v_answers
      from public.claim_answers(p_claude_session_id) a;
  exception when others then
    raise warning 'claim_delivery: claim_answers failed (%)', sqlstate;
    v_claim := null;
    v_answers := '[]'::jsonb;
  end;
  v_claim := coalesce(v_claim, gen_random_uuid());

  begin
    select coalesce(jsonb_agg(to_jsonb(st)), '[]'::jsonb)
      into v_steers
      from public.claim_steers(p_claude_session_id, v_claim) st;
  exception when others then
    raise warning 'claim_delivery: claim_steers failed (%)', sqlstate;
    v_steers := '[]'::jsonb;
  end;

  if jsonb_array_length(v_answers) = 0 and jsonb_array_length(v_steers) = 0 then
    return jsonb_build_object('answers', v_answers, 'steers', v_steers);
  end if;
  return jsonb_build_object('claim_id', v_claim, 'answers', v_answers, 'steers', v_steers);
end;
$$;

create function public.record_and_claim(
  p_claude_session_id text,
  p_event text,
  p_kind text default null,
  p_summary text default null,
  p_detail text default null,
  p_tool_use_id text default null,
  p_tool_name text default null,
  p_agent_id text default null,
  p_prompt_id text default null,
  p_duration_ms integer default null,
  p_content text default null
)
returns jsonb
language plpgsql volatile set search_path = ''
as $$
declare
  v_step bigint;
begin
  v_step := public.record_step(p_claude_session_id, p_event, p_kind, p_summary, p_detail, p_tool_use_id,
                               p_tool_name, p_agent_id, p_prompt_id, p_duration_ms, p_content);

  -- record_step returns null when the session isn't live, and for a Stop
  -- with no reply: tell the two apart.
  if v_step is null and not exists (
    select 1 from public.sessions s where s.claude_session_id = p_claude_session_id and s.status = 'live'
  ) then
    return jsonb_build_object('live', false);
  end if;

  -- The lease never costs the step: claim_delivery skips a claim that fails.
  return jsonb_build_object('step', v_step) || public.claim_delivery(p_claude_session_id);
end;
$$;

-- Server only. Supabase grants new functions to anon and authenticated by
-- default, so take that back (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.claim_delivery(text) from public, anon, authenticated;
grant execute on function public.claim_delivery(text) to service_role;
revoke execute on function public.record_and_claim(text, text, text, text, text, text, text, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.record_and_claim(text, text, text, text, text, text, text, text, text, integer, text)
  to service_role;
