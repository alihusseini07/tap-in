-- start_sharing records the session's host (#59), on top of #78's skills.
-- Plan: docs/plans/2026-12-10-59-accounts.md.
--
-- #59 and #78 each replaced start_sharing(text, text) with a third argument,
-- in migrations dated close together (device_links, project_skills). This
-- one, dated after both, takes both: the project's skills (#78) and the
-- host's account (#59). Replaced, not overloaded, so the Edge Function's
-- call stays unambiguous.
--
-- Same as #78's, plus: with p_host_user (the account behind the plugin's
-- device key, from device_account), the session records its host (host_user,
-- and host_name from the account's name), and the host's account joins
-- through the /s/ link, on every path: a new session, a live link reused, or
-- sharing again after a stop (a new link, so a new row). So stopping sharing
-- cuts the host's account off too.

drop function public.start_sharing(text, text, jsonb);

create function public.start_sharing(
  p_claude_session_id text,
  p_project text default null,
  p_skills jsonb default null,
  p_host_user uuid default null
)
returns table (session_id uuid, token text, reused boolean)
language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session public.sessions;
  v_token text;
  v_reused boolean := false;
  v_name text;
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
    v_reused := v_token is not null;
  else
    update public.sessions s
       set status = 'live',
           ended_at = null,
           project = coalesce(nullif(btrim(p_project), ''), s.project)
     where s.id = v_session.id;
  end if;

  if v_token is null then
    insert into public.links (session_id) values (v_session.id)
    returning token into v_token;
  end if;

  if p_host_user is not null then
    select p.display_name into v_name from public.profiles p where p.user_id = p_host_user;
    update public.sessions s
       set host_user = p_host_user,
           host_name = coalesce(v_name, s.host_name)
     where s.id = v_session.id;
    insert into public.viewers (session_id, user_id, link_token, display_name)
    values (v_session.id, p_host_user, v_token, coalesce(v_name, 'Host'))
    on conflict (session_id, user_id, link_token) do nothing;
  end if;

  return query select v_session.id, v_token, v_reused;
end;
$$;

revoke execute on function public.start_sharing(text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.start_sharing(text, text, jsonb, uuid) to service_role;
