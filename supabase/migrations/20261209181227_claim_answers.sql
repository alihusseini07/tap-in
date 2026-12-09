-- Delivering answers to Claude (#10): a lease, then an acknowledgement (Ali,
-- Dec 9). Plan: docs/plans/2026-12-09-10-one-tap-answer.md.
--
-- 1. A hook event asks for answers: claim_answers leases the session's
--    answered, undelivered decisions under one new claim id.
-- 2. The hook prints them for Claude, then sends ack_answers with that id:
--    only then is delivered_at set.
-- 3. A claim that is never acknowledged (the reply or the ack was lost) runs
--    out after 60 seconds, and the answer is claimed again, marked `repeat`.
--
-- Hooks run in parallel (one PostToolUse per parallel tool call), so a claim
-- is one statement that skips rows another claim holds: two hooks can't take
-- the same answer.
--
-- Both functions are called only by the Edge Function (service_role);
-- browsers can't (grants at the end). They run with the caller's rights:
-- service_role bypasses RLS.

alter table public.decisions
  add column claim_id uuid,         -- the claim that holds the answer now
  add column claimed_at timestamptz;  -- when; the lease runs 60 s from here

-- Lease this live session's answered, undelivered decisions that no claim
-- holds (never claimed, or claimed over 60 seconds ago): at most 5, oldest
-- answer first, so the hook's text always fits under Claude Code's 10,000
-- characters (the rest come with the next claim). Returns, per
-- decision, what the hook words the answer with; `repeat` is true when an
-- earlier claim was never acknowledged. Nothing for an unknown or ended
-- session. `provisional` answers are #19's.
create function public.claim_answers(p_claude_session_id text)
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

-- Mark the answers a claim still holds as delivered, and return how many.
-- An answer claimed again since (its lease ran out) belongs to the newer
-- claim. Works after the session stopped: Claude already has the answer.
create function public.ack_answers(p_claude_session_id text, p_claim_id uuid)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.decisions d
     set delivered_at = now()
    from public.sessions s
   where s.id = d.session_id
     and s.claude_session_id = p_claude_session_id
     and d.claim_id = p_claim_id
     and d.delivered_at is null
     and d.status = 'answered';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- answer_decision, as in the init schema, now also clearing the claim: a new
-- answer (#19's overturn of a provisional one) must not be acknowledged by a
-- claim made for the old one. `create or replace` keeps its grants.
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
revoke execute on function public.claim_answers(text) from public, anon, authenticated;
grant execute on function public.claim_answers(text) to service_role;
revoke execute on function public.ack_answers(text, uuid) from public, anon, authenticated;
grant execute on function public.ack_answers(text, uuid) to service_role;
