-- Fills in the empty "Display name" shown in Supabase Dashboard > Authentication.
--
-- Since the new-user setup (16 Oct 2026), sign-up no longer sends a username
-- or display name with the account; both are picked in /welcome and saved to
-- public.profiles only. The app reads names from profiles, so nothing in the
-- app was affected, but auth.users.raw_user_meta_data stayed without them.
--
-- This copies them from profiles for accounts created since then that are
-- still missing a display name. Accounts that already have one are left as
-- they are. Other metadata keys are kept.
-- Undo: rollbacks/0064_backfill_auth_display_name_rollback.sql
begin;

set local lock_timeout = '5s';

update auth.users u
set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb)
  || jsonb_build_object(
       'username', p.username,
       'display_name', coalesce(nullif(p.display_name, ''), p.username))
from public.profiles p
where p.id = u.id
  and u.created_at >= timestamptz '2026-10-16 14:09:00+00'  -- 17:09 GMT+3
  and nullif(u.raw_user_meta_data ->> 'display_name', '') is null;

commit;
