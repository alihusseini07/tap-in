-- Synced permission prompts (#16): while a session is shared, every
-- permission prompt the host gets also shows on the live page, where a viewer
-- can answer it. Plan: docs/plans/2026-12-09-16-approval-gate.md.
--
-- A prompt is a decision of kind `approval`, so the page's card, panel,
-- Approve/Reject and Realtime all apply unchanged. The plugin's
-- PermissionRequest hook creates it (create_approval), polls it and closes it
-- (approval_result); a viewer answers it with answer_decision, as any
-- decision. Its answer goes back only through that waiting hook, never
-- through claim_answers.
--
-- The new functions are called only by the Edge Function (service_role);
-- browsers can't (grants at the end). They run with the caller's rights:
-- service_role bypasses RLS.

alter table public.decisions
  -- `choice`: a decision brief (#8). `approval`: a permission prompt (#16).
  add column kind text not null default 'choice' check (kind in ('choice', 'approval')),
  -- How an approval closed without a viewer's answer: `timeout` (nobody on
  -- the page answered in time; the prompt is the host's) or `terminal` (the
  -- host answered it in their terminal). Null otherwise.
  add column closed_reason text check (closed_reason in ('timeout', 'terminal'));

-- Put a permission prompt on the page for the live session
-- `p_claude_session_id`, and return it.
-- - Only for a live session: an unknown or ended session returns no row, and
--   nothing is written.
-- - Open, blocking, no options (so only approve and reject answer it), with
--   `deadline = now() + p_wait`: past it, answer_decision refuses it, even if
--   the hook that waits on it died.
-- - Idempotent on `p_tool_use_id`, the prompted call's id (required): a repeat
--   returns the same approval (reused = true); a call id from another session
--   is refused (22023).
-- - No /d/ link: viewers see it through the session they joined.
create function public.create_approval(
  p_claude_session_id text,
  p_tool_use_id text,
  p_question text,
  p_brief jsonb default '{}',
  p_wait interval default interval '3 minutes'
)
returns table (decision_id uuid, reused boolean)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session_id uuid;
  v_decision public.decisions;
begin
  if nullif(btrim(p_claude_session_id), '') is null or nullif(btrim(p_tool_use_id), '') is null then
    raise exception 'a Claude session id and a call id are required' using errcode = '22023';
  end if;
  if p_wait is null or p_wait < interval '10 seconds' or p_wait > interval '10 minutes' then
    raise exception 'the wait must be between 10 seconds and 10 minutes' using errcode = '22023';
  end if;

  -- Lock the session row so a concurrent stop_sharing can't end it between
  -- this check and the insert.
  select s.id into v_session_id from public.sessions s
   where s.claude_session_id = p_claude_session_id and s.status = 'live'
     for share;
  if v_session_id is null then
    return;
  end if;

  insert into public.decisions (session_id, tool_use_id, kind, source, question, brief, blocking, deadline)
  values (v_session_id, p_tool_use_id, 'approval', 'claude', p_question, coalesce(p_brief, '{}'::jsonb),
          true, now() + p_wait)
  on conflict (tool_use_id) do nothing
  returning * into v_decision;

  if v_decision.id is null then
    select d.* into v_decision from public.decisions d where d.tool_use_id = p_tool_use_id;
    if v_decision.session_id <> v_session_id or v_decision.kind <> 'approval' then
      raise exception 'this call id belongs to another session or decision' using errcode = '22023';
    end if;
    return query select v_decision.id, true;
    return;
  end if;

  return query select v_decision.id, false;
end;
$$;

-- Read the live session's approval for the call `p_tool_use_id`, closing it
-- first when `p_close` says so. Returns its state; no row for an unknown
-- call or a session that isn't live.
-- - `timeout`: still open, so close it (`cancelled`, `timeout`): nobody on the
--   page answered in time, and the prompt is the host's.
-- - `ran`: the call ran, so the host approved it in their terminal
--   (`answered`, `approve`, `terminal`). Also after a time-out. Also over a
--   viewer's deny, whenever it came: a call that ran wasn't denied. And over
--   a viewer's approve given after the call started (`p_duration_ms` before
--   now): the host's Yes came first (#16, audit).
-- - `stopped`: the host said no or pressed Esc (`cancelled`, `terminal`). Also
--   after a time-out.
-- A close never overrides a viewer's answer. Each is one UPDATE whose WHERE
-- Postgres re-checks after any row lock, so a viewer's answer that commits
-- first wins and is returned, and one that comes later is refused (closed).
-- Returning a viewer's answer marks it delivered: the hook hands it to
-- Claude Code itself.
create function public.approval_result(
  p_claude_session_id text,
  p_tool_use_id text,
  p_close text default null,
  p_duration_ms integer default null
)
returns table (status text, answer text, note text, answered_by text, closed_reason text)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_id uuid;
begin
  if p_close is not null and p_close not in ('timeout', 'ran', 'stopped') then
    raise exception 'close with timeout, ran or stopped' using errcode = '22023';
  end if;

  select d.id into v_id
    from public.decisions d
    join public.sessions s on s.id = d.session_id
   where s.claude_session_id = p_claude_session_id
     and s.status = 'live'
     and d.tool_use_id = p_tool_use_id
     and d.kind = 'approval';
  if v_id is null then
    return;
  end if;

  if p_close = 'timeout' then
    update public.decisions d
       set status = 'cancelled', closed_reason = 'timeout'
     where d.id = v_id and d.status = 'open';
  elsif p_close = 'ran' then
    update public.decisions d
       set status = 'answered', answer = 'approve', closed_reason = 'terminal', answered_at = now(),
           note = null, answered_by = null, answered_by_user = null
     where d.id = v_id
       and (d.status = 'open'
            or (d.status = 'cancelled' and d.closed_reason = 'timeout')
            or (d.status = 'answered' and d.closed_reason is null
                and (d.answer = 'reject'
                     or (p_duration_ms is not null
                         and d.answered_at > now() - make_interval(secs => p_duration_ms / 1000.0)))));
  elsif p_close = 'stopped' then
    update public.decisions d
       set status = 'cancelled', closed_reason = 'terminal'
     where d.id = v_id
       and (d.status = 'open' or (d.status = 'cancelled' and d.closed_reason = 'timeout'));
  end if;

  update public.decisions d
     set delivered_at = now()
   where d.id = v_id and d.status = 'answered' and d.closed_reason is null and d.delivered_at is null;

  return query
  select d.status, d.answer, d.note, d.answered_by, d.closed_reason
    from public.decisions d
   where d.id = v_id;
end;
$$;

-- claim_answers, as in #10, now skipping approvals: their answers go back
-- through the hook that waits on them. `create or replace` keeps its grants.
create or replace function public.claim_answers(p_claude_session_id text)
returns table (
  claim_id uuid,
  decision_id uuid,
  question text,
  answer text,
  note text,
  answered_by text,
  recommendation text,
  options text[],  -- the option labels, for wording approve and reject
  repeat boolean
)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_claim uuid := gen_random_uuid();
begin
  return query
  with picked as (
    select d.id, d.claimed_at is not null as was_claimed
      from public.decisions d
      join public.sessions s on s.id = d.session_id
     where s.claude_session_id = p_claude_session_id
       and s.status = 'live'
       and d.kind = 'choice'
       and d.status = 'answered'
       and d.delivered_at is null
       and (d.claimed_at is null or d.claimed_at < now() - interval '60 seconds')
     order by d.answered_at, d.id
     limit 5
       for update of d skip locked
  )
  update public.decisions d
     set claim_id = v_claim, claimed_at = now()
    from picked p
   where d.id = p.id
  returning v_claim, d.id, d.question, d.answer, d.note, d.answered_by, d.recommendation,
            array(select o->>'label' from jsonb_array_elements(d.options) o),
            p.was_claimed;
end;
$$;

-- answer_decision, as in #10, now refusing an approval past its deadline
-- (P0001, closed): its hook has given up, or died, and the prompt is the
-- host's. `create or replace` keeps its grants.
create or replace function public.answer_decision(p_decision_id uuid, p_answer text, p_note text default null)
returns public.decisions
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_decision public.decisions;
  v_name text;
  v_answer text := btrim(p_answer);
begin
  select d.* into v_decision from public.decisions d where d.id = p_decision_id for update;
  if found then
    v_name := public.viewer_name(v_decision.session_id);
  end if;
  if v_name is null then
    raise exception 'no such decision' using errcode = 'P0002';
  end if;

  if v_decision.status not in ('open', 'provisional', 'escalated') then
    raise exception 'this decision is already %', v_decision.status using errcode = 'P0001';
  end if;

  if v_decision.kind = 'approval' and v_decision.deadline <= now() then
    raise exception 'this approval has timed out' using errcode = 'P0001';
  end if;

  if v_answer is null
     or not (v_answer in ('approve', 'reject')
             or exists (select 1 from jsonb_array_elements(v_decision.options) o
                         where o->>'label' = v_answer)) then
    raise exception 'answer with one of the options, approve or reject' using errcode = '22023';
  end if;

  update public.decisions
     set status = 'answered',
         answer = v_answer,
         note = nullif(btrim(p_note), ''),
         answered_by = v_name,
         answered_by_user = v_uid,
         answered_at = now(),
         delivered_at = null,
         claim_id = null,
         claimed_at = null
   where id = p_decision_id
  returning * into v_decision;

  return v_decision;
end;
$$;

-- Server only. Supabase grants new functions to anon and authenticated by
-- default, so take that back (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.create_approval(text, text, text, jsonb, interval) from public, anon, authenticated;
grant execute on function public.create_approval(text, text, text, jsonb, interval) to service_role;
revoke execute on function public.approval_result(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.approval_result(text, text, text, integer) to service_role;
