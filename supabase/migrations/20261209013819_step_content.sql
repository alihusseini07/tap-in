-- Step content and Claude's replies (#6).
-- Plan: docs/plans/2026-12-08-6-redact-secrets.md.
--
-- Once the hook script redacts secrets on the host's laptop, it sends some
-- content with a step: the host's prompt, a Bash command's output, a failed
-- tool's error text, and Claude's final reply for each turn. It goes in its
-- own column, so `detail` stays the short result ("Failed (exit 1)").
--
-- Viewers read it like the rest of `steps`: `authenticated` has select on
-- the whole table, and row-level security shows only sessions joined through
-- a live link (#3).

alter table public.steps
  add column content text check (char_length(content) <= 10000);  -- redacted on the laptop

-- Adding a parameter would make a second record_step beside #5's, so the old
-- one goes first.
drop function public.record_step(text, text, text, text, text, text, text, text, text, integer);

-- Record one hook event as a step, for a live session only. Returns the
-- step's id, or null when nothing is recorded (not shared, or a Stop with no
-- reply).
--
-- - UserPromptSubmit (p_kind 'prompt'): closes the main agent's running steps
--   from earlier prompts as "Didn't finish" (denied or interrupted tools get
--   no PostToolUse and no Stop), then adds the prompt step, with its text in
--   content. A 'notice' (Claude Code's own <task-notification> prompt) closes
--   nothing.
-- - PreToolUse: adds a running tool step. A repeat, or a late one after the
--   step finished, changes nothing.
-- - PostToolUse / PostToolUseFailure: sets the final state ('done' or
--   'failed') and content, even on a step closed as "Didn't finish". If the
--   PreToolUse request was lost, adds the step, started p_duration_ms ago.
-- - Stop: closes the main agent's running steps as "Didn't finish", then, if
--   p_kind is 'reply', adds Claude's reply after them (#6).
--
-- This function owns which kind fits which event (the Edge Function checks
-- only that it's a short string): 'prompt' or 'notice' on UserPromptSubmit,
-- none or 'reply' on Stop, none on tool events. Anything else is 22023.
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
  p_duration_ms integer default null,
  p_content text default null
)
returns bigint
language plpgsql volatile set search_path = ''
as $$
declare
  v_session_id uuid;
  v_step_id bigint;
  v_summary text := nullif(left(btrim(p_summary), 500), '');
  v_content text := nullif(left(p_content, 10000), '');
  v_duration integer := case when p_duration_ms >= 0 then p_duration_ms end;
begin
  select s.id into v_session_id from public.sessions s
   where s.claude_session_id = p_claude_session_id and s.status = 'live';
  if v_session_id is null then
    return null;
  end if;

  if p_event = 'UserPromptSubmit' then
    if p_kind is null or p_kind not in ('prompt', 'notice') then
      raise exception 'a prompt event is a prompt or a notice' using errcode = '22023';
    end if;
    if v_summary is null then
      raise exception 'a step needs a summary' using errcode = '22023';
    end if;
  end if;

  if p_event = 'Stop' and p_kind is not null then
    if p_kind <> 'reply' then
      raise exception 'Stop records a reply or nothing' using errcode = '22023';
    end if;
    if v_summary is null then
      raise exception 'a step needs a summary' using errcode = '22023';
    end if;
  end if;

  -- Close the main agent's steps still running as "Didn't finish": at Stop,
  -- all of them; at the host's next prompt, only earlier prompts' steps (a
  -- prompt queued while a tool runs keeps that turn's prompt_id).
  if p_event = 'Stop' or (p_event = 'UserPromptSubmit' and p_kind = 'prompt' and p_prompt_id is not null) then
    update public.steps st
       set status = 'failed', detail = 'Didn''t finish', finished_at = now()
     where st.session_id = v_session_id
       and st.kind = 'tool'
       and st.status = 'running'
       and st.agent_id is null
       and (p_event = 'Stop' or st.prompt_id is distinct from p_prompt_id);
  end if;

  if p_event = 'Stop' then
    if p_kind is null then
      return null;
    end if;
    insert into public.steps (session_id, kind, summary, content, prompt_id)
    values (v_session_id, 'reply', v_summary, v_content, p_prompt_id)
    returning id into v_step_id;
    return v_step_id;
  end if;

  if p_event = 'UserPromptSubmit' then
    insert into public.steps (session_id, kind, summary, content, prompt_id)
    values (v_session_id, p_kind, v_summary, v_content, p_prompt_id)
    returning id into v_step_id;
    return v_step_id;
  end if;

  if p_event not in ('PreToolUse', 'PostToolUse', 'PostToolUseFailure') then
    raise exception 'no step for this event' using errcode = '22023';
  end if;
  if p_kind is not null then
    raise exception 'a tool event has no kind' using errcode = '22023';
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
                              content, status, started_at, finished_at, duration_ms)
    values (v_session_id, 'tool', p_tool_use_id, p_tool_name, p_agent_id, p_prompt_id, v_summary,
            left(p_detail, 10000), v_content,
            case p_event when 'PostToolUse' then 'done' else 'failed' end,
            now() - make_interval(secs => coalesce(v_duration, 0) / 1000.0), now(), v_duration)
    on conflict (session_id, tool_use_id) do update
      set status = excluded.status,
          detail = excluded.detail,
          content = excluded.content,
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

-- Server only. Supabase grants new functions to anon and authenticated by
-- default, so take that back (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.record_step(text, text, text, text, text, text, text, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.record_step(text, text, text, text, text, text, text, text, text, integer, text)
  to service_role;
