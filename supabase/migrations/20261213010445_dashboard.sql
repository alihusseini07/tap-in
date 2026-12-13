-- The dashboard (#60): what needs you, your sessions, and a hint when
-- something is sent to you. Plan: docs/plans/2026-12-12-60-dashboard.md.
--
-- Signed in, `/` lists the live sessions the account can open and the open
-- decision briefs waiting on it. Live only (Ali, Dec 12): a stop revokes every
-- link, and nothing here reaches past that. Neither function returns brief
-- content, steps or emails; the page opens the live page through a link, as
-- anyone does.
--
-- Live updates: Postgres Changes on `sessions`, `decisions` and `steps` reach
-- each browser through RLS, for sessions it joined. What RLS can't carry is a
-- send to someone who hasn't joined (`sends` and `team_sends` are server-only)
-- and a sent brief answered by someone else. For those, triggers push an empty
-- Broadcast message, `sent`, on the private topic `inbox:<user id>`, and the
-- page reloads. Private, so only the account itself can listen: user ids
-- aren't secret to teammates (my_teams returns them).

-- A live link this account joined in this session, best first: the decision's
-- own (when p_decision_id is given), then the session's /s/, then any other.
create function public.my_joined_link(p_session_id uuid, p_decision_id uuid default null)
returns table (token text, decision_id uuid)
language sql stable security definer set search_path = ''
as $$
  select l.token, l.decision_id
    from public.viewers v
    join public.links l on l.token = v.link_token
   where v.session_id = p_session_id and v.user_id = (select auth.uid()) and l.revoked_at is null
   order by coalesce(l.decision_id = p_decision_id, false) desc,
            (l.decision_id is null) desc, l.created_at
   limit 1
$$;

-- Live links sent to this account, by name or to one of its teams (never its
-- own team sends), in live sessions.
create function public.my_sent_links()
returns table (token text, session_id uuid, decision_id uuid, sender_name text, team_name text, sent_at timestamptz, by_name boolean)
language sql stable security definer set search_path = ''
as $$
  select l.token, l.session_id, l.decision_id,
         coalesce((select p.display_name from public.profiles p where p.user_id = s.sender), ss.host_name),
         s.team_name, s.created_at, s.by_name
    from (
      select ps.sender, ps.link_token, null::text as team_name, ps.created_at, true as by_name
        from public.sends ps
       where ps.recipient = (select auth.uid())
      union all
      select ts.sender, ts.link_token, t.name, ts.created_at, false
        from public.team_sends ts
        join public.teams t on t.id = ts.team_id
       where ts.sender <> (select auth.uid()) and public.is_team_member(ts.team_id, (select auth.uid()))
    ) s
    join public.links l on l.token = s.link_token
    join public.sessions ss on ss.id = l.session_id
   where l.revoked_at is null and ss.status = 'live'
$$;

-- The live sessions this account can open: joined through a live link
-- (its own hosted sessions included, #59), or sent to it or its teams.
-- `token` and `link_kind`: a live link to open it, the account's own if it
-- joined, else the one sent (an /s/ link before a /d/ one). `sender_name` and
-- `team_name` only for one sent and not yet opened. `last_step_*`: what Claude
-- is doing now, the latest main-agent tool step, only in a session the
-- account joined (its steps are readable to it anyway). Most recently active
-- first.
create function public.my_sessions()
returns table (
  session_id uuid, project text, host_name text, is_host boolean, joined boolean,
  token text, link_kind text, sender_name text, team_name text,
  started_at timestamptz, last_active_at timestamptz,
  last_step_id bigint, last_step_tool text, last_step_summary text, last_step_detail text, last_step_status text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    with candidates as (
      select v.session_id from public.viewers v
       where v.user_id = (select auth.uid()) and public.can_view_session(v.session_id)
      union
      select sl.session_id from public.my_sent_links() sl
    )
    select ss.id, ss.project, ss.host_name,
           coalesce(ss.host_user = (select auth.uid()), false),
           j.token is not null,
           coalesce(j.token, sent.token),
           case when (case when j.token is null then sent.decision_id else j.decision_id end) is null
                then 'session' else 'decision' end,
           case when j.token is null then sent.sender_name end,
           case when j.token is null then sent.team_name end,
           ss.created_at,
           public.session_last_seen(ss.id),
           ls.id, ls.tool_name, ls.summary, ls.detail, ls.status
      from candidates c
      join public.sessions ss on ss.id = c.session_id and ss.status = 'live'
      left join lateral public.my_joined_link(ss.id) j on true
      left join lateral (
        select sl.token, sl.decision_id, sl.sender_name, sl.team_name
          from public.my_sent_links() sl
         where sl.session_id = ss.id
         order by (sl.decision_id is null) desc, sl.by_name desc, sl.sent_at desc
         limit 1
      ) sent on true
      left join lateral (
        select st.id, st.tool_name, st.summary, st.detail, st.status
          from public.steps st
         where j.token is not null and st.session_id = ss.id and st.kind = 'tool' and st.agent_id is null
         order by st.id desc
         limit 1
      ) ls on true
     where coalesce(j.token, sent.token) is not null
     order by 11 desc, ss.id;
end;
$$;

-- The open decision briefs waiting on this account, oldest first: sent to it
-- or its teams, or open in a live session it joined, but never in a session it
-- hosts (the host is the one asking). Briefs only: permission prompts and
-- Claude's questions close within minutes and stay on the live page (Ali,
-- Dec 12). `token` and `link_kind` say how to open it: `own_link` when the
-- token is the brief's own /d/ link, else the page adds ?decision=<id>. The
-- sender only for one sent and not opened through a link of the account's own.
create function public.needs_me()
returns table (
  decision_id uuid, session_id uuid, question text, project text, host_name text,
  token text, link_kind text, own_link boolean, sender_name text, team_name text, asked_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  return query
    with candidates as (
      select d.id from public.decisions d
       where public.can_view_session(d.session_id)
      union
      select sl.decision_id from public.my_sent_links() sl where sl.decision_id is not null
    )
    select d.id, d.session_id, d.question, ss.project, ss.host_name,
           coalesce(j.token, sent.token),
           case when (case when j.token is null then sent.decision_id else j.decision_id end) is null
                then 'session' else 'decision' end,
           (case when j.token is null then sent.decision_id else j.decision_id end) is not distinct from d.id,
           case when j.token is null then sent.sender_name end,
           case when j.token is null then sent.team_name end,
           d.created_at
      from candidates c
      join public.decisions d on d.id = c.id and d.kind = 'choice' and d.status = 'open'
      join public.sessions ss on ss.id = d.session_id and ss.status = 'live'
      left join lateral public.my_joined_link(d.session_id, d.id) j on true
      left join lateral (
        select sl.token, sl.decision_id, sl.sender_name, sl.team_name
          from public.my_sent_links() sl
         where sl.decision_id = d.id
         order by sl.by_name desc, sl.sent_at desc
         limit 1
      ) sent on true
     where coalesce(ss.host_user <> (select auth.uid()), true)
       and coalesce(j.token, sent.token) is not null
     order by d.created_at, d.id;
end;
$$;

-- An empty `sent` Broadcast on the account's private inbox topic. Without
-- realtime.send() (CI's database-only stack) it does nothing, as #13's.
create function public.notify_inbox(p_user uuid) returns void
language plpgsql volatile set search_path = ''
as $$
begin
  begin
    perform realtime.send('{}'::jsonb, 'sent', 'inbox:' || p_user, true);
  exception
    when undefined_function then null;
  end;
end;
$$;

-- A send by name, or the same link sent again (it moves up).
create function public.hint_send() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform public.notify_inbox(new.recipient);
  return null;
end;
$$;
create trigger hint_send after insert or update on public.sends
for each row execute function public.hint_send();

-- A send to a whole team: every member but the sender.
create function public.hint_team_send() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform public.notify_inbox(m.user_id)
     from public.team_members m
    where m.team_id = new.team_id and m.user_id <> new.sender;
  return null;
end;
$$;
create trigger hint_team_send after insert or update on public.team_sends
for each row execute function public.hint_team_send();

-- A brief that stops being open: everyone its /d/ link was sent to, who may
-- not have joined and so hears no table change.
create function public.hint_decision_closed() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform public.notify_inbox(r.user_id)
     from (
       select s.recipient as user_id
         from public.sends s join public.links l on l.token = s.link_token
        where l.decision_id = new.id
       union
       select m.user_id
         from public.team_sends ts
         join public.links l on l.token = ts.link_token
         join public.team_members m on m.team_id = ts.team_id and m.user_id <> ts.sender
        where l.decision_id = new.id
     ) r;
  return null;
end;
$$;
create trigger hint_decision_closed after update of status on public.decisions
for each row
when (old.status = 'open' and new.status is distinct from 'open' and new.kind = 'choice')
execute function public.hint_decision_closed();

-- Who may listen on `inbox:<user id>`: that account only, and only to
-- Broadcast, never as an anonymous browser (only accounts are sent things;
-- is_account() isn't callable by browsers, so the policy reads the token's
-- flag). No insert policy, so nobody can send on it from a browser. As with
-- #15's policies, created only if realtime.messages exists.
do $migration$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages does not exist: inbox policy skipped';
    return;
  end if;

  execute $policy$
    create policy "accounts receive their inbox hints" on realtime.messages
      for select to authenticated
      using (
        realtime.messages.extension = 'broadcast'
        and realtime.messages.topic = (select realtime.topic())
        and (select realtime.topic()) = 'inbox:' || (select auth.uid())::text
        and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
      )
  $policy$;
end;
$migration$;

-- Browsers call only the two lists; the rest is server-only. Postgres runs
-- triggers whatever the caller's execute rights.
revoke execute on function public.my_joined_link(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.my_sent_links() from public, anon, authenticated;
revoke execute on function public.notify_inbox(uuid) from public, anon, authenticated;
revoke execute on function public.hint_send() from public, anon, authenticated;
revoke execute on function public.hint_team_send() from public, anon, authenticated;
revoke execute on function public.hint_decision_closed() from public, anon, authenticated;
revoke execute on function public.my_sessions() from public, anon;
revoke execute on function public.needs_me() from public, anon;
grant execute on function public.my_sessions() to authenticated;
grant execute on function public.needs_me() to authenticated;
