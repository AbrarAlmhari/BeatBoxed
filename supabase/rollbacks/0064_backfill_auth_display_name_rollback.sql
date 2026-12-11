-- Undoes migrations/0064_backfill_auth_display_name.sql. Run by hand only.
--
-- Removes the 'username' and 'display_name' keys again from the accounts the
-- backfill filled in: those created after the last account that still got
-- them from sign-up (16 Oct 2026, 17:43 UTC) and before the backfill ran.
-- Other metadata keys are kept. The three accounts from 16 Oct that already
-- had a display name were created before this window and are not touched.
begin;

set local lock_timeout = '5s';

update auth.users
set raw_user_meta_data = raw_user_meta_data - 'username' - 'display_name'
where created_at >= timestamptz '2026-10-16 17:44:00+00'
  and created_at <  timestamptz '2026-12-11 20:48:00+00'  -- backfill ran 20:47 UTC
  and (raw_user_meta_data ? 'username' or raw_user_meta_data ? 'display_name');

commit;
