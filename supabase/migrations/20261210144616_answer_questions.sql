-- Claude's questions from the page (#17): while a session is shared, an
-- AskUserQuestion call also shows on the live page, where a viewer answers
-- it. Plan: docs/plans/2026-12-10-17-answer-questions.md.
--
-- Each of a call's 1–4 questions is a decision of kind `question` (one card
-- per question, Ali, Dec 10), so the page's card, panel, option rows and
-- Realtime all apply. The plugin's PermissionRequest hook creates them
-- (create_questions), polls them and closes them (question_result); a viewer
-- answers each with answer_question, single- or multi-select (Ali, Dec 10).
-- Their answers go back only through that waiting hook, never through
-- claim_answers (which takes only `choice` decisions since #16).
--
-- create_questions and question_result are called only by the Edge Function
-- (service_role); browsers can't (grants at the end). They run with the
-- caller's rights: service_role bypasses RLS. answer_question is the
-- browser's, like answer_decision.

alter table public.decisions
  drop constraint decisions_kind_check,
  -- `choice`: a decision brief (#8). `approval`: a permission prompt (#16).
  -- `question`: one of Claude's AskUserQuestion questions (#17).
  add constraint decisions_kind_check check (kind in ('choice', 'approval', 'question')),
  -- A question's AskUserQuestion call and its place in it (0–3). The call's
  -- id isn't the row's tool_use_id, which is unique: a call has up to four
  -- questions.
  add column call_id text,
  add column part smallint check (part between 0 and 3),
  add constraint decisions_call_part_key unique (call_id, part),
  add constraint decisions_question_call_check
    check ((kind = 'question') = (call_id is not null and part is not null)),
  -- Whether a question takes more than one option.
  add column multi_select boolean not null default false,
  -- A question's chosen labels, the viewer's or the host's, in the order
  -- picked. Null when the host typed their own answer.
  add column picks text[] check (cardinality(picks) between 1 and 5),
  -- A question's answer is its picks joined with ", " (at most five labels
  -- of 200 characters), so `answer` holds more than one label now.
  drop constraint decisions_answer_check,
  add constraint decisions_answer_check check (char_length(answer) <= 1100);

-- Put one AskUserQuestion call on the page for the live session
-- `p_claude_session_id`: a `question` decision per question, open and
-- blocking, with `deadline = now() + p_wait`. Returns each one's id and part.
-- - `p_questions`: 1–4 objects `{question, options: [{label, tradeoff?}],
--   multi_select?, brief?}`, with 2–5 options of different labels each. The
--   plugin builds and redacts them on the laptop.
-- - Only for a live session: an unknown or ended session returns no rows, and
--   nothing is written.
-- - Idempotent on `p_call_id`, the call's id (required): a repeat returns the
--   same questions (reused = true); a call id from another session is refused
--   (22023).
-- - No /d/ link: viewers see them through the session they joined.
create function public.create_questions(
  p_claude_session_id text,
  p_call_id text,
  p_questions jsonb,
  p_wait interval default interval '5 minutes'
)
returns table (decision_id uuid, part integer, reused boolean)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session_id uuid;
  v_q jsonb;
  v_options jsonb;
begin
  if nullif(btrim(p_claude_session_id), '') is null or nullif(btrim(p_call_id), '') is null then
    raise exception 'a Claude session id and a call id are required' using errcode = '22023';
  end if;
  if p_wait is null or p_wait < interval '10 seconds' or p_wait > interval '10 minutes' then
    raise exception 'the wait must be between 10 seconds and 10 minutes' using errcode = '22023';
  end if;
  if jsonb_typeof(p_questions) is distinct from 'array'
     or jsonb_array_length(p_questions) not between 1 and 4 then
    raise exception 'one to four questions' using errcode = '22023';
  end if;
  for v_q in select q from jsonb_array_elements(p_questions) q loop
    v_options := v_q->'options';
    if jsonb_typeof(v_q) <> 'object'
       or jsonb_typeof(v_options) is distinct from 'array'
       or jsonb_array_length(v_options) < 2
       or (v_q ? 'multi_select' and jsonb_typeof(v_q->'multi_select') <> 'boolean')
       or (v_q ? 'brief' and jsonb_typeof(v_q->'brief') <> 'object')
       or exists (select 1 from jsonb_array_elements(v_options) o
                   where jsonb_typeof(o) <> 'object'
                      or (o ? 'tradeoff' and (jsonb_typeof(o->'tradeoff') <> 'string'
                                              or char_length(o->>'tradeoff') > 500)))
       or (select count(distinct o->>'label') from jsonb_array_elements(v_options) o) <> jsonb_array_length(v_options) then
      raise exception 'each question needs two to five options with different labels' using errcode = '22023';
    end if;
  end loop;

  -- Lock the session row so a concurrent stop_sharing can't end it between
  -- this check and the insert.
  select s.id into v_session_id from public.sessions s
   where s.claude_session_id = p_claude_session_id and s.status = 'live'
     for share;
  if v_session_id is null then
    return;
  end if;

  if exists (select 1 from public.decisions d where d.call_id = p_call_id) then
    if exists (select 1 from public.decisions d where d.call_id = p_call_id and d.session_id <> v_session_id) then
      raise exception 'this call id belongs to another session' using errcode = '22023';
    end if;
    return query select d.id, d.part::integer, true from public.decisions d where d.call_id = p_call_id order by d.part;
    return;
  end if;

  return query
  insert into public.decisions (session_id, kind, call_id, part, source, question, options, multi_select,
                                brief, blocking, deadline)
  select v_session_id, 'question', p_call_id, (q.n - 1)::smallint, 'claude', q.v->>'question',
         (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('label', o.v->'label', 'tradeoff', o.v->'tradeoff'))
                           order by o.n)
            from jsonb_array_elements(q.v->'options') with ordinality o(v, n)),
         coalesce((q.v->>'multi_select')::boolean, false),
         coalesce(q.v->'brief', '{}'::jsonb), true, now() + p_wait
    from jsonb_array_elements(p_questions) with ordinality q(v, n)
  returning id, part::integer, false;
end;
$$;

-- Read the live session's questions for the call `p_call_id`, one row per
-- part, closing them first when `p_close` says so. No rows for an unknown
-- call or a session that isn't live.
-- - `timeout`: close the parts still open (`cancelled`, `timeout`): nobody on
--   the page answered them in time, and the question is the host's.
-- - `terminal`: the host answered in their terminal, and Claude got their
--   answer. Every part becomes `answered`, `terminal`, also over a viewer's
--   answer (the plugin sends this only when the host's answer won).
--   `p_picks` is the host's labels per part (an array of arrays); a part's
--   picks are kept only if they're all its options' labels, so text the host
--   typed is never stored.
-- - `stopped`: the host pressed Esc, so Claude got no answer: every part not
--   delivered becomes `cancelled`, `terminal`, viewers' answers included.
-- Each close is one UPDATE whose WHERE Postgres re-checks after any row lock,
-- so a viewer's answer that commits first is either kept or replaced as
-- above, and one that comes later is refused (closed).
-- Once every part has a viewer's answer, they're marked delivered: the hook
-- hands them to Claude Code itself, all at once.
create function public.question_result(
  p_claude_session_id text,
  p_call_id text,
  p_close text default null,
  p_picks jsonb default null
)
returns table (decision_id uuid, part integer, status text, answer text, picks text[], note text,
               answered_by text, closed_reason text)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session_id uuid;
begin
  if p_close is not null and p_close not in ('timeout', 'terminal', 'stopped') then
    raise exception 'close with timeout, terminal or stopped' using errcode = '22023';
  end if;

  select s.id into v_session_id
    from public.sessions s
   where s.claude_session_id = p_claude_session_id
     and s.status = 'live'
     and exists (select 1 from public.decisions d
                  where d.session_id = s.id and d.call_id = p_call_id and d.kind = 'question');
  if v_session_id is null then
    return;
  end if;

  if p_close = 'timeout' then
    update public.decisions d
       set status = 'cancelled', closed_reason = 'timeout'
     where d.session_id = v_session_id and d.call_id = p_call_id and d.status = 'open';
  elsif p_close = 'terminal' then
    with host as (
      select (n - 1)::smallint as part,
             case when jsonb_typeof(v) = 'array' and jsonb_array_length(v) between 1 and 5 then
               array(select jsonb_array_elements_text(v))
             end as picks
        from jsonb_array_elements(case when jsonb_typeof(p_picks) = 'array' then p_picks else '[]' end)
             with ordinality h(v, n)
    )
    update public.decisions d
       set status = 'answered', closed_reason = 'terminal', answered_at = now(),
           picks = k.picks, answer = array_to_string(k.picks, ', '),
           note = null, answered_by = null, answered_by_user = null
      from (select d2.id,
                   case when h.picks is not null
                         and h.picks <@ array(select o->>'label' from jsonb_array_elements(d2.options) o)
                        then h.picks end as picks
              from public.decisions d2
              left join host h on h.part = d2.part
             where d2.session_id = v_session_id and d2.call_id = p_call_id) k
     where d.id = k.id
       and d.closed_reason is distinct from 'terminal';  -- the host's answer or Esc stays
  elsif p_close = 'stopped' then
    update public.decisions d
       set status = 'cancelled', closed_reason = 'terminal',
           answer = null, picks = null, note = null, answered_by = null, answered_by_user = null
     where d.session_id = v_session_id and d.call_id = p_call_id
       and d.delivered_at is null
       and d.closed_reason is distinct from 'terminal';
  end if;

  -- Every part answered by a viewer: Claude Code gets them all now.
  update public.decisions d
     set delivered_at = now()
   where d.session_id = v_session_id and d.call_id = p_call_id and d.delivered_at is null
     and not exists (select 1 from public.decisions o
                      where o.session_id = v_session_id and o.call_id = p_call_id
                        and (o.status <> 'answered' or o.closed_reason is not null));

  return query
  select d.id, d.part::integer, d.status, d.answer, d.picks, d.note, d.answered_by, d.closed_reason
    from public.decisions d
   where d.session_id = v_session_id and d.call_id = p_call_id
   order by d.part;
end;
$$;

-- A viewer answers one of Claude's questions with one of its options, or for
-- a multi-select question one or more, plus an optional note. Like
-- answer_decision: only someone who joined the session through a live link
-- (P0002 otherwise), only while it's open (P0001), and only before its
-- deadline (P0001): past it, its hook has given up, or died, and the question
-- is the host's.
create function public.answer_question(p_decision_id uuid, p_picks text[], p_note text default null)
returns public.decisions
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_decision public.decisions;
  v_name text;
  v_picks text[] := array(select btrim(p) from unnest(p_picks) p);
begin
  select d.* into v_decision from public.decisions d where d.id = p_decision_id for update;
  if found then
    v_name := public.viewer_name(v_decision.session_id);
  end if;
  if v_name is null then
    raise exception 'no such question' using errcode = 'P0002';
  end if;

  if v_decision.kind <> 'question' then
    raise exception 'answer a decision brief with answer_decision' using errcode = '22023';
  end if;
  if v_decision.status <> 'open' then
    raise exception 'this question is already %', v_decision.status using errcode = 'P0001';
  end if;
  if v_decision.deadline <= now() then
    raise exception 'this question has timed out' using errcode = 'P0001';
  end if;

  if coalesce(cardinality(v_picks), 0) = 0
     or (not v_decision.multi_select and cardinality(v_picks) <> 1)
     or (select count(distinct p) from unnest(v_picks) p) <> cardinality(v_picks)
     or not (v_picks <@ array(select o->>'label' from jsonb_array_elements(v_decision.options) o)) then
    raise exception 'answer with one of the options, or for multi-select, some of them' using errcode = '22023';
  end if;

  update public.decisions
     set status = 'answered',
         picks = v_picks,
         answer = array_to_string(v_picks, ', '),
         note = nullif(btrim(p_note), ''),
         answered_by = v_name,
         answered_by_user = v_uid,
         answered_at = now()
   where id = p_decision_id
  returning * into v_decision;

  return v_decision;
end;
$$;

-- answer_decision, as in #16, now refusing a question: those take a list of
-- picks (answer_question). `create or replace` keeps its grants.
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

  if v_decision.kind = 'question' then
    raise exception 'answer a question with answer_question' using errcode = '22023';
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
revoke execute on function public.create_questions(text, text, jsonb, interval) from public, anon, authenticated;
grant execute on function public.create_questions(text, text, jsonb, interval) to service_role;
revoke execute on function public.question_result(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.question_result(text, text, text, jsonb) to service_role;
-- The browser's, like answer_decision: signed-in viewers only.
revoke execute on function public.answer_question(uuid, text[], text) from public, anon;
grant execute on function public.answer_question(uuid, text[], text) to authenticated;
