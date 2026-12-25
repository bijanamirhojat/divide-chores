-- calendar_sources wordt alleen door de calendar-sync gebruikt (service_role).
-- De app leest uitsluitend calendar_events.
begin;

set local lock_timeout = '5s';

drop policy if exists "Allow all calendar_sources" on public.calendar_sources;
alter table public.calendar_sources enable row level security;
revoke all on table public.calendar_sources from public, anon, authenticated;
grant all on table public.calendar_sources to service_role;

commit;
