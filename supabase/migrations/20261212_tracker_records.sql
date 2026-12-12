-- Applied 12 Dec 2026 to the shared Supabase project "Meshari Applications" (ref owrcahkigdriklkgvqha)
-- as tracked migration "tracker_records". Kept here for reference; don't run it again.

-- Workout Tracker: programmes, custom exercises, sessions, the settings profile and the last safety backup.
-- One row per record, the record itself as JSON. Deletes are real deletes (no soft-delete flag).
create table if not exists public.tracker_records (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('program','exercise','session','profile','backup')),
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);

alter table public.tracker_records enable row level security;

revoke all on public.tracker_records from anon, authenticated;
grant select, insert, update, delete on public.tracker_records to authenticated;
grant all on public.tracker_records to service_role;

create policy "tracker owner only" on public.tracker_records for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "trusted device only" on public.tracker_records as restrictive for all to authenticated
  using ((select public.meshari_session_active())) with check ((select public.meshari_session_active()));
