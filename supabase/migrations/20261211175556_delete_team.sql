-- The owner deletes a team (#84, Ali, Dec 11), after a confirm on /teams.
-- Its members, invite links and email invites go with it (cascades); items
-- already sent between its members stay, with no team, until their links
-- stop. Errors: 28000 = not an account; P0002 = no such team, or not a
-- member; 42501 = not the owner.
create function public.delete_team(p_team_id uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if not public.is_team_member(p_team_id, auth.uid()) then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  select t.owner_id into v_owner from public.teams t where t.id = p_team_id for update;
  if v_owner <> auth.uid() then
    raise exception 'only the team''s owner can delete it' using errcode = '42501';
  end if;
  delete from public.teams t where t.id = p_team_id;
end;
$$;

revoke execute on function public.delete_team(uuid) from public, anon;
grant execute on function public.delete_team(uuid) to authenticated;
