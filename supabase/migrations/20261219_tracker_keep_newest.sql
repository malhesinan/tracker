-- Tracker 2.0.3. Apply to the shared Supabase project "Meshari Applications" (ref owrcahkigdriklkgvqha)
-- as tracked migration "tracker_keep_newest". Kept here for reference; don't run it again.

-- When the app is closed, unsent changes leave in a keepalive request that can overtake a normal
-- request still on its way. Every write carries updated_at from the device, so keep the newest copy:
-- an update older than what is stored is skipped (the upsert succeeds and changes nothing).
create or replace function public.tracker_keep_newest()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.updated_at < old.updated_at then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists tracker_keep_newest on public.tracker_records;
create trigger tracker_keep_newest
  before update on public.tracker_records
  for each row execute function public.tracker_keep_newest();
