-- Delivering steers to Claude (#14), the way answers are delivered (#10): a
-- lease, then an acknowledgement. Plan: docs/plans/2026-12-09-14-steer-box.md.
--
-- 1. A hook event asks for what's pending. The Edge Function leases answers
--    (claim_answers) and steers (claim_steers) under one claim id, so the
--    hook acks both at once.
-- 2. The hook prints them for Claude, then acks the claim: only then is
--    delivered_at set (ack_answers, ack_steers).
-- 3. A claim never acknowledged runs out after 60 seconds, and the steer is
--    claimed again, marked `repeat`.
--
-- One statement per claim, skipping rows another claim holds, so parallel
-- hooks (one PostToolUse per parallel tool call) can't take the same steer.
--
-- Both functions are called only by the Edge Function (service_role);
-- browsers can't (grants at the end). They run with the caller's rights:
-- service_role bypasses RLS.

alter table public.steers
  add column claim_id uuid,           -- the claim that holds the steer now
  add column claimed_at timestamptz;  -- when; the lease runs 60 s from here

-- Lease this live session's undelivered steers that no claim holds (never
-- claimed, or claimed over 60 seconds ago) under p_claim_id: at most 3,
-- oldest first. A steer is up to 2,000 characters, and the hook's text for
-- Claude (answers and steers together) must stay under Claude Code's 10,000;
-- the rest come with the next claim. `repeat` is true when an earlier claim
-- was never acknowledged. Nothing for an unknown or ended session.
create function public.claim_steers(p_claude_session_id text, p_claim_id uuid)
returns table (
  steer_id bigint,
  body text,
  author_name text,
  created_at timestamptz,
  repeat boolean
)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_claim_id is null then
    raise exception 'a claim needs a claim id' using errcode = '22023';
  end if;

  return query
  with picked as (
    select st.id, st.claimed_at is not null as was_claimed
      from public.steers st
      join public.sessions s on s.id = st.session_id
     where s.claude_session_id = p_claude_session_id
       and s.status = 'live'
       and st.delivered_at is null
       and (st.claimed_at is null or st.claimed_at < now() - interval '60 seconds')
     order by st.created_at, st.id
     limit 3
       for update of st skip locked
  )
  update public.steers st
     set claim_id = p_claim_id, claimed_at = now()
    from picked p
   where st.id = p.id
  returning st.id, st.body, st.author_name, st.created_at, p.was_claimed;
end;
$$;

-- Mark the steers a claim still holds as delivered, and return how many. A
-- steer claimed again since (its lease ran out) belongs to the newer claim.
-- Works after the session stopped: Claude already has the steer.
create function public.ack_steers(p_claude_session_id text, p_claim_id uuid)
returns integer
language plpgsql volatile set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.steers st
     set delivered_at = now()
    from public.sessions s
   where s.id = st.session_id
     and s.claude_session_id = p_claude_session_id
     and st.claim_id = p_claim_id
     and st.delivered_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Server only. Supabase grants new functions to anon and authenticated by
-- default, so take that back (docs/data-model.md, "Rules for later migrations").
revoke execute on function public.claim_steers(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_steers(text, uuid) to service_role;
revoke execute on function public.ack_steers(text, uuid) from public, anon, authenticated;
grant execute on function public.ack_steers(text, uuid) to service_role;
