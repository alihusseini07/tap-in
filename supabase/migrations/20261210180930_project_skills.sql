-- The project's own skills, picked from the live page (#78; plan:
-- docs/plans/2026-12-10-78-wake-claude.md, Stage 5).
--
-- Ali, Dec 10: a viewer may ask Claude to run one of the project's own
-- skills (.claude/skills/), and only those Claude may invoke: a skill that
-- sets disable-model-invocation stays host-only, and the host's personal
-- skills, plugins' skills and Claude Code's built-ins are never offered.
-- The plugin reads them when sharing starts and sends each one's name and
-- description, redacted; viewers see them as a picker. A pick is a steer
-- with `skill` set, checked here against the session's list and again on
-- the laptop before Claude sees it.

-- ---------------------------------------------------------------------------
-- The list, on the session
-- ---------------------------------------------------------------------------

-- [{name, description}], at most 30, names unique and shaped like Claude
-- Code's skill names, descriptions up to 300 characters.
create function public.valid_skills(p_skills jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select jsonb_typeof(p_skills) = 'array'
     and jsonb_array_length(p_skills) <= 30
     and not exists (
       select 1 from jsonb_array_elements(p_skills) e
        where jsonb_typeof(e) <> 'object'
           or jsonb_typeof(e -> 'name') <> 'string'
           or (e ->> 'name') !~ '^[a-z0-9][a-z0-9-]{0,63}$'
           or (e ? 'description' and jsonb_typeof(e -> 'description') not in ('string', 'null'))
           or char_length(coalesce(e ->> 'description', '')) > 300
           or (select count(*) from jsonb_object_keys(e) k where k not in ('name', 'description')) > 0
     )
     and (select count(distinct e ->> 'name') from jsonb_array_elements(p_skills) e) = jsonb_array_length(p_skills)
$$;

alter table public.sessions
  add column skills jsonb not null default '[]'::jsonb
  constraint sessions_skills_check check (public.valid_skills(skills));

-- Viewers read it like the rest of the row (the policy is unchanged); never
-- claude_session_id.
grant select (skills) on public.sessions to authenticated;

-- start_sharing gains the list. Replaced, not overloaded, so the Edge
-- Function's call stays unambiguous. A share started again keeps its link
-- and takes the new list.
drop function public.start_sharing(text, text);

create function public.start_sharing(p_claude_session_id text, p_project text default null, p_skills jsonb default null)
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
  if p_skills is not null and not public.valid_skills(p_skills) then
    raise exception 'skills must be at most 30 {name, description} objects' using errcode = '22023';
  end if;

  insert into public.sessions (claude_session_id, project)
  values (p_claude_session_id, nullif(btrim(p_project), ''))
  on conflict (claude_session_id) do nothing;

  select s.* into v_session from public.sessions s
   where s.claude_session_id = p_claude_session_id
     for update;

  if p_skills is not null then
    update public.sessions s set skills = p_skills where s.id = v_session.id;
  end if;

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

-- ---------------------------------------------------------------------------
-- A skill request is a steer
-- ---------------------------------------------------------------------------

-- The skill's name, or null for a plain note. A skill request may come with
-- no note of its own.
alter table public.steers
  add column skill text constraint steers_skill_check check (skill ~ '^[a-z0-9][a-z0-9-]{0,63}$');
alter table public.steers drop constraint steers_body_check;
alter table public.steers
  add constraint steers_body_check
  check ((char_length(btrim(body)) >= 1 or skill is not null) and char_length(body) <= 2000);

-- send_steer gains the skill, which must be one of the session's.
drop function public.send_steer(uuid, text);

create function public.send_steer(p_session_id uuid, p_body text, p_skill text default null)
returns public.steers
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_steer public.steers;
begin
  v_name := public.viewer_name(p_session_id);
  if v_name is null then
    raise exception 'no such session' using errcode = 'P0002';
  end if;
  if p_skill is not null and not exists (
    select 1 from public.sessions s, jsonb_array_elements(s.skills) e
     where s.id = p_session_id and e ->> 'name' = p_skill
  ) then
    raise exception 'not one of the project''s skills' using errcode = '22023';
  end if;

  insert into public.steers (session_id, body, author_name, author_user, skill)
  values (p_session_id, coalesce(btrim(p_body), ''), v_name, v_uid, p_skill)
  returning * into v_steer;

  return v_steer;
end;
$$;

-- claim_steers hands out the skill too. Its result changes, so it's replaced.
drop function public.claim_steers(text, uuid);

create function public.claim_steers(p_claude_session_id text, p_claim_id uuid)
returns table (
  steer_id bigint,
  body text,
  author_name text,
  created_at timestamptz,
  repeat boolean,
  skill text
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
  returning st.id, st.body, st.author_name, st.created_at, p.was_claimed, st.skill;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (docs/data-model.md, "Rules for later migrations")
-- ---------------------------------------------------------------------------

revoke execute on function public.valid_skills(jsonb) from public, anon, authenticated;
revoke execute on function public.start_sharing(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.start_sharing(text, text, jsonb) to service_role;
revoke execute on function public.claim_steers(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_steers(text, uuid) to service_role;
revoke execute on function public.send_steer(uuid, text, text) from public, anon;
grant execute on function public.send_steer(uuid, text, text) to authenticated;
