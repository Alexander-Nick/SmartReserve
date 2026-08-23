create extension if not exists btree_gist;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  is_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(trim(title)) > 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  color text not null,
  recurrence_group_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bookings_valid_time_range check (ends_at > starts_at),
  constraint bookings_color_format check (color ~ '^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$'),
  constraint bookings_no_overlap exclude using gist (tstzrange(starts_at, ends_at, '[)') with &&)
);

create index if not exists profiles_is_verified_idx on public.profiles (is_verified);
create index if not exists bookings_time_range_idx on public.bookings (starts_at, ends_at);
create index if not exists bookings_user_id_idx on public.bookings (user_id);
create index if not exists bookings_recurrence_group_id_idx on public.bookings (recurrence_group_id) where recurrence_group_id is not null;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

drop trigger if exists bookings_set_updated_at on public.bookings;
create trigger bookings_set_updated_at
before update on public.bookings
for each row execute function public.set_updated_at();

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
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.is_current_user_verified()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and is_verified = true
  );
$$;

alter table public.profiles enable row level security;
alter table public.bookings enable row level security;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
on public.profiles
for select
to authenticated
using (id = auth.uid());

drop policy if exists "Authenticated users can read profile names" on public.profiles;
create policy "Authenticated users can read profile names"
on public.profiles
for select
to authenticated
using (true);

drop policy if exists "Authenticated users can read bookings" on public.bookings;
create policy "Authenticated users can read bookings"
on public.bookings
for select
to authenticated
using (true);

drop policy if exists "Verified users can create bookings" on public.bookings;
create policy "Verified users can create bookings"
on public.bookings
for insert
to authenticated
with check (
  public.is_current_user_verified()
  and user_id = auth.uid()
);

drop policy if exists "Verified users can update own bookings" on public.bookings;
create policy "Verified users can update own bookings"
on public.bookings
for update
to authenticated
using (
  public.is_current_user_verified()
  and user_id = auth.uid()
)
with check (
  public.is_current_user_verified()
  and user_id = auth.uid()
);

drop policy if exists "Verified users can delete own bookings" on public.bookings;
create policy "Verified users can delete own bookings"
on public.bookings
for delete
to authenticated
using (
  public.is_current_user_verified()
  and user_id = auth.uid()
);

-- Manual verification example:
-- update public.profiles set is_verified = true where email = 'user@example.com';
