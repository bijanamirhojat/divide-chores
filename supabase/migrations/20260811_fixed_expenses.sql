create table if not exists public.finance_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  net_monthly_income numeric(10,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finance_profiles_income_check check (net_monthly_income >= 0)
);

create table if not exists public.finance_settings (
  id uuid primary key default gen_random_uuid(),
  joint_buffer numeric(10,2) not null default 0,
  rounding text not null default 'euro',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finance_settings_buffer_check check (joint_buffer >= 0),
  constraint finance_settings_rounding_check check (rounding in ('none', 'euro', 'five', 'ten'))
);

create table if not exists public.fixed_expenses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  amount numeric(10,2) not null default 0,
  frequency text not null default 'month',
  owner_type text not null default 'shared',
  owner_user_id uuid references public.users(id) on delete cascade,
  paid_from text not null default 'joint',
  paid_by_user_id uuid references public.users(id) on delete cascade,
  split_mode text not null default 'salary',
  custom_split jsonb not null default '{}'::jsonb,
  category text,
  notes text,
  is_active boolean not null default true,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fixed_expenses_amount_check check (amount >= 0),
  constraint fixed_expenses_frequency_check check (frequency in ('week', 'month', 'quarter', 'half_year', 'year')),
  constraint fixed_expenses_owner_type_check check (owner_type in ('shared', 'person')),
  constraint fixed_expenses_paid_from_check check (paid_from in ('joint', 'person')),
  constraint fixed_expenses_split_mode_check check (split_mode in ('salary', 'equal', 'custom')),
  constraint fixed_expenses_owner_user_check check (
    (owner_type = 'person' and owner_user_id is not null)
    or (owner_type = 'shared' and owner_user_id is null)
  ),
  constraint fixed_expenses_paid_by_user_check check (
    (paid_from = 'person' and paid_by_user_id is not null)
    or (paid_from = 'joint' and paid_by_user_id is null)
  )
);

create index if not exists idx_fixed_expenses_is_active on public.fixed_expenses(is_active);
create index if not exists idx_fixed_expenses_paid_from on public.fixed_expenses(paid_from);
create index if not exists idx_fixed_expenses_owner_user_id on public.fixed_expenses(owner_user_id);
create index if not exists idx_fixed_expenses_paid_by_user_id on public.fixed_expenses(paid_by_user_id);
create index if not exists idx_finance_profiles_user_id on public.finance_profiles(user_id);

alter table public.finance_profiles enable row level security;
alter table public.finance_settings enable row level security;
alter table public.fixed_expenses enable row level security;

drop policy if exists "Allow all finance_profiles" on public.finance_profiles;
create policy "Allow all finance_profiles" on public.finance_profiles
  for all to authenticated, anon
  using (true)
  with check (true);

drop policy if exists "Allow all finance_settings" on public.finance_settings;
create policy "Allow all finance_settings" on public.finance_settings
  for all to authenticated, anon
  using (true)
  with check (true);

drop policy if exists "Allow all fixed_expenses" on public.fixed_expenses;
create policy "Allow all fixed_expenses" on public.fixed_expenses
  for all to authenticated, anon
  using (true)
  with check (true);

insert into public.finance_settings (joint_buffer, rounding)
select 0, 'euro'
where not exists (select 1 from public.finance_settings);
