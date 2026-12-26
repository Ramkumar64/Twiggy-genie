-- Require every food profile to have an explicit, positive default budget.
-- Existing users receive the conservative default of INR 500.
update public.profiles
set budget = 500
where budget is null;

alter table public.profiles
  alter column budget set default 500,
  alter column budget set not null;

alter table public.profiles
  drop constraint if exists profiles_budget_check;

alter table public.profiles
  add constraint profiles_budget_check
  check (budget between 1 and 100000);
