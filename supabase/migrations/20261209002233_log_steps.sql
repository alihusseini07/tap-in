-- Log steps (#5): host prompts and tool steps, live.
-- Plan: docs/plans/2026-12-08-5-log-steps.md.
--
-- The hook script builds each step's one-line summary on the host's laptop
-- (no raw content until redaction, #6); the Edge Function passes it here.

-- Claude Code's prompt_id for the turn a step belongs to. A prompt queued
-- while a tool runs keeps the running turn's prompt_id; a new prompt (after
-- Esc or a denied permission) gets a new one (#5, Stage 1). So the next prompt
-- can tell stuck steps from ones still running. A random id, not a secret.
alter table public.steps
  add column prompt_id text check (char_length(prompt_id) <= 100);

-- Record one hook event as a step, for a live session only. Returns the
-- step's id, or null when nothing is recorded (not shared, or Stop).
--
-- - UserPromptSubmit (p_kind 'prompt'): closes the main agent's running steps
--   from earlier prompts as "Didn't finish" (denied or interrupted tools get
--   no PostToolUse and no Stop), then adds the prompt step. A 'notice' (Claude
--   Code's own <task-notification> prompt) closes nothing.
-- - PreToolUse: adds a running tool step. A repeat, or a late one after the
--   step finished, changes nothing.
-- - PostToolUse / PostToolUseFailure: sets the final state ('done' or
--   'failed'), even on a step closed as "Didn't finish". If the PreToolUse
--   request was lost, adds the step, started p_duration_ms ago.
-- - Stop: closes the main agent's running steps as "Didn't finish".
--
-- Subagent steps (agent_id set) are never closed this way: a background
-- subagent can still be working when the main agent stops.
create function public.record_step(
  p_claude_session_id text,
  p_event text,
  p_kind text default null,
  p_summary text default null,
  p_detail text default null,
  p_tool_use_id text default null,
  p_tool_name text default null,
  p_agent_id text default null,
  p_prompt_id text default null,
  p_duration_ms integer default null
)
returns bigint
language plpgsql volatile set search_path = ''
as $$
declare
  v_session_id uuid;
  v_step_id bigint;
  v_summary text := nullif(left(btrim(p_summary), 500), '');
  v_duration integer := case when p_duration_ms >= 0 then p_duration_ms end;
begin
  select s.id into v_session_id from public.sessions s
   where s.claude_session_id = p_claude_session_id and s.status = 'live';
  if v_session_id is null then
    return null;
  end if;

  if p_event = 'Stop' then
    perform public.close_running_steps(v_session_id, null);
    return null;
  end if;

  if p_event = 'UserPromptSubmit' then
    if p_kind is null or p_kind not in ('prompt', 'notice') then
      raise exception 'a prompt event is a prompt or a notice' using errcode = '22023';
    end if;
    if v_summary is null then
      raise exception 'a step needs a summary' using errcode = '22023';
    end if;
    if p_kind = 'prompt' and p_prompt_id is not null then
      perform public.close_running_steps(v_session_id, p_prompt_id);
    end if;
    insert into public.steps (session_id, kind, summary, prompt_id)
    values (v_session_id, p_kind, v_summary, p_prompt_id)
    returning id into v_step_id;
    return v_step_id;
  end if;

  if p_event not in ('PreToolUse', 'PostToolUse', 'PostToolUseFailure') then
    raise exception 'no step for this event' using errcode = '22023';
  end if;
  if nullif(p_tool_use_id, '') is null then
    raise exception 'a tool step needs a tool_use_id' using errcode = '22023';
  end if;
  if v_summary is null then
    raise exception 'a step needs a summary' using errcode = '22023';
  end if;

  if p_event = 'PreToolUse' then
    insert into public.steps (session_id, kind, tool_use_id, tool_name, agent_id, prompt_id, summary, status)
    values (v_session_id, 'tool', p_tool_use_id, p_tool_name, p_agent_id, p_prompt_id, v_summary, 'running')
    on conflict (session_id, tool_use_id) do nothing
    returning id into v_step_id;
  else
    insert into public.steps (session_id, kind, tool_use_id, tool_name, agent_id, prompt_id, summary, detail,
                              status, started_at, finished_at, duration_ms)
    values (v_session_id, 'tool', p_tool_use_id, p_tool_name, p_agent_id, p_prompt_id, v_summary,
            left(p_detail, 10000),
            case p_event when 'PostToolUse' then 'done' else 'failed' end,
            now() - make_interval(secs => coalesce(v_duration, 0) / 1000.0), now(), v_duration)
    on conflict (session_id, tool_use_id) do update
      set status = excluded.status,
          detail = excluded.detail,
          finished_at = excluded.finished_at,
          duration_ms = excluded.duration_ms
    returning id into v_step_id;
  end if;

  if v_step_id is null then
    select st.id into v_step_id from public.steps st
     where st.session_id = v_session_id and st.tool_use_id = p_tool_use_id;
  end if;
  return v_step_id;
end;
$$;

-- Close the session's main-agent steps still running, as "Didn't finish".
-- With p_keep_prompt_id, steps from that prompt are left running (a queued
-- prompt shares the running turn's prompt_id).
create function public.close_running_steps(p_session_id uuid, p_keep_prompt_id text)
returns void
language sql volatile set search_path = ''
as $$
  update public.steps st
     set status = 'failed', detail = 'Didn''t finish', finished_at = now()
   where st.session_id = p_session_id
     and st.kind = 'tool'
     and st.status = 'running'
     and st.agent_id is null
     and (p_keep_prompt_id is null or st.prompt_id is distinct from p_keep_prompt_id)
$$;

-- Server only. Supabase grants new functions to anon and authenticated by
-- default, so take that back (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.record_step(text, text, text, text, text, text, text, text, text, integer)
  from public, anon, authenticated;
revoke execute on function public.close_running_steps(uuid, text) from public, anon, authenticated;
grant execute on function public.record_step(text, text, text, text, text, text, text, text, text, integer)
  to service_role;
grant execute on function public.close_running_steps(uuid, text) to service_role;
