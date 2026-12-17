-- Restrict founder admin role to suman.raj.sot25@pwioi.com and sumkan2000@gmail.com

update public.profiles
set role = 'organizer'
where lower(email) not in ('suman.raj.sot25@pwioi.com', 'sumkan2000@gmail.com')
  and role = 'admin';

update public.profiles
set role = 'admin',
    is_approved = true,
    plan_tier = 'pro'
where lower(email) in ('suman.raj.sot25@pwioi.com', 'sumkan2000@gmail.com');

-- Automatically grant admin + approved status when either founder email signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  user_email text := lower(coalesce(new.email, ''));
  is_founder boolean := user_email in ('suman.raj.sot25@pwioi.com', 'sumkan2000@gmail.com');
begin
  insert into public.profiles (id, email, full_name, role, is_approved, plan_tier)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1)),
    case when is_founder then 'admin' else 'organizer' end,
    is_founder,
    case when is_founder then 'pro' else 'free' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from anon, authenticated, public;
