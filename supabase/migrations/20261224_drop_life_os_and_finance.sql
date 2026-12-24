-- Verwijdert de tabellen van Life OS, de Pi-API, inbound mail en vaste lasten.
-- De code hiervoor is weg. Bewust zonder CASCADE: als er toch nog iets van deze
-- tabellen afhangt, faalt de migratie en verandert er niets.
begin;

set local lock_timeout = '5s';

drop table public.task_people;
drop table public.life_event_people;
drop table public.knowledge_entries;
drop table public.life_events;
alter table public.tasks drop column area_id;
drop table public.people;
drop table public.areas;

drop table public.api_tokens;
drop table public.inbound_mail;

drop table public.fixed_expenses;
drop table public.finance_profiles;
drop table public.finance_settings;

commit;
