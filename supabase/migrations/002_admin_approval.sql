-- Founder Control Pack: Admin Approval, Access Expiry, and Event Suspension

alter table public.profiles
  add column if not exists role text not null default 'organizer' check (role in ('organizer', 'admin')),
  add column if not exists is_approved boolean not null default false,
  add column if not exists access_expires_at timestamptz,
  add column if not exists notes text not null default '';

alter table public.events
  add column if not exists is_disabled boolean not null default false;

-- Prevent non-service roles from self-escalating role, approval, plan_tier, or expiry via PostgREST
create or replace function public.protect_profile_privileged_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.role := old.role;
    new.is_approved := old.is_approved;
    new.plan_tier := old.plan_tier;
    new.access_expires_at := old.access_expires_at;
    new.notes := old.notes;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_privileged_fields on public.profiles;
create trigger trg_protect_profile_privileged_fields
  before update on public.profiles
  for each row execute function public.protect_profile_privileged_fields();

-- Promote founder accounts to admin + approved
update public.profiles
set role = 'admin',
    is_approved = true,
    plan_tier = 'pro'
where lower(email) in ('suman.raj.sot25@gmail.com', 'suman.raj.sot25@pwioi.com');
