-- PocketMic SaaS Initial Schema (Supabase PostgreSQL)

create extension if not exists "pgcrypto";

-- 1. Organizer Profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  organization_name text not null default '',
  plan_tier text not null default 'free' check (plan_tier in ('free', 'pro', 'enterprise')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can view own profile"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from anon, authenticated, public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. Persistent Events / Rooms
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  description text not null default '',
  room_code varchar(8) not null unique,
  passcode_hash text,
  has_passcode boolean not null default false,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'ended')),
  max_audience integer not null default 200,
  speaker_time_limit_sec integer not null default 0,
  scheduled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_events_owner_id on public.events (owner_id);
create index if not exists idx_events_room_code on public.events (room_code);

alter table public.events enable row level security;

create policy "Owners can select own events"
  on public.events for select
  to authenticated
  using ((select auth.uid()) = owner_id);

create policy "Owners can insert own events"
  on public.events for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

create policy "Owners can update own events"
  on public.events for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "Owners can delete own events"
  on public.events for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- 3. Live Sessions (each broadcast instance of an event)
create table if not exists public.event_sessions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  peak_audience integer not null default 0,
  total_joins integer not null default 0,
  total_questions integer not null default 0
);

create index if not exists idx_event_sessions_event_id on public.event_sessions (event_id);

alter table public.event_sessions enable row level security;

create policy "Owners can view own event sessions"
  on public.event_sessions for select
  to authenticated
  using (
    exists (
      select 1 from public.events e
      where e.id = event_sessions.event_id and e.owner_id = (select auth.uid())
    )
  );

-- 4. Question & Speaker Logs
create table if not exists public.question_logs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.event_sessions (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  speaker_name text not null,
  topic text not null default '',
  status text not null default 'queued' check (status in ('queued', 'approved', 'dismissed', 'completed', 'revoked')),
  wait_seconds integer not null default 0,
  talk_seconds integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_question_logs_event_id on public.question_logs (event_id);
create index if not exists idx_question_logs_session_id on public.question_logs (session_id);

alter table public.question_logs enable row level security;

create policy "Owners can view own question logs"
  on public.question_logs for select
  to authenticated
  using (
    exists (
      select 1 from public.events e
      where e.id = question_logs.event_id and e.owner_id = (select auth.uid())
    )
  );
