-- Tap In's plugin settings on the Settings page (#117, Stage 1).
-- Plan: docs/plans/2026-12-13-117-settings-page.md.
--
-- A host with a linked Claude Code sets, on the Settings page, the plugin
-- settings that until now lived only in Claude Code (`/plugin`'s options and
-- `set_ask_prompt`). The stricter of the two wins (Ali, Dec 13): each value
-- here can only tighten what Claude Code's own setting does, so the defaults
-- (all off, no extra commands) change nothing.
--
--   files_off        no file contents while shared (share_files=off)
--   wake_off         notes wait for the host's next prompt (wake_on_notes=off)
--   ask_every_brief  the host is asked before every brief (set_ask_prompt always)
--   gated_default    Tap In's hard-to-undo list asks even if gated_commands=none
--   gated_extra      more commands that always ask, added to Claude Code's list
--
-- The plugin gets them with `start` (the hook function reads the row with
-- the secret key, by the device key's account), so they apply from the next
-- share. They're never copied onto sessions: viewers never read them. Only
-- the account itself reads its row, and only set_plugin_settings writes it.
-- server_url stays local only: the account lives on a server, so it can't
-- say which server to use.

create table public.plugin_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  files_off boolean not null default false,
  wake_off boolean not null default false,
  ask_every_brief boolean not null default false,
  gated_default boolean not null default false,
  gated_extra text[] not null default '{}',
  updated_at timestamptz not null default now()
);

revoke all on public.plugin_settings from anon, authenticated;
grant select on public.plugin_settings to authenticated;
alter table public.plugin_settings enable row level security;

create policy "accounts read their own plugin settings" on public.plugin_settings
  for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- set_plugin_settings: the Settings page's one write
-- ---------------------------------------------------------------------------

-- Extra commands are fragments matched inside a Bash command, as
-- gated_commands' are: at most 20, each 1 to 80 characters once trimmed, no
-- commas (gated_commands' separator) or control characters, and no two the
-- same ignoring case. Stored trimmed, in the order given.
create function public.set_plugin_settings(
  p_files_off boolean,
  p_wake_off boolean,
  p_ask_every_brief boolean,
  p_gated_default boolean,
  p_gated_extra text[]
)
returns public.plugin_settings
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_extra text[];
  v_row public.plugin_settings;
begin
  if not public.is_account() then
    raise exception 'sign in with your email first' using errcode = '28000';
  end if;
  if p_files_off is null or p_wake_off is null or p_ask_every_brief is null
     or p_gated_default is null or p_gated_extra is null then
    raise exception 'set every setting' using errcode = '22023';
  end if;

  v_extra := array(select btrim(c) from unnest(p_gated_extra) with ordinality as e(c, n) order by n);
  if cardinality(v_extra) > 20
     or exists (select 1 from unnest(v_extra) c
                 where c is null or char_length(c) not between 1 and 80
                    or c like '%,%' or c ~ '[[:cntrl:]]')
     or (select count(distinct lower(c)) from unnest(v_extra) c) <> cardinality(v_extra) then
    raise exception 'extra commands: at most 20, each 1 to 80 characters, no commas, no repeats'
      using errcode = '22023';
  end if;

  insert into public.plugin_settings as ps
    (user_id, files_off, wake_off, ask_every_brief, gated_default, gated_extra)
  values ((select auth.uid()), p_files_off, p_wake_off, p_ask_every_brief, p_gated_default, v_extra)
  on conflict (user_id) do update
     set files_off = excluded.files_off,
         wake_off = excluded.wake_off,
         ask_every_brief = excluded.ask_every_brief,
         gated_default = excluded.gated_default,
         gated_extra = excluded.gated_extra,
         updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;
revoke execute on function public.set_plugin_settings(boolean, boolean, boolean, boolean, text[]) from public, anon;
grant execute on function public.set_plugin_settings(boolean, boolean, boolean, boolean, text[]) to authenticated;
