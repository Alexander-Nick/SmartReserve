create extension if not exists btree_gist;

create table if not exists public.directory_users (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  normalized_full_name text generated always as (lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))) stored,
  is_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint directory_users_full_name_not_empty check (char_length(trim(full_name)) > 0),
  constraint directory_users_normalized_full_name_unique unique (normalized_full_name)
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text not null check (char_length(trim(full_name)) > 0),
  is_verified boolean not null default false,
  directory_user_id uuid references public.directory_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists directory_user_id uuid references public.directory_users(id) on delete set null;

insert into public.directory_users (full_name, is_verified)
select
  min(trim(full_name)),
  bool_or(is_verified)
from public.profiles
where char_length(trim(full_name)) > 0
group by lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))
on conflict (normalized_full_name) do nothing;

update public.profiles profiles
set directory_user_id = directory_users.id,
    is_verified = directory_users.is_verified
from public.directory_users directory_users
where profiles.directory_user_id is null
  and directory_users.normalized_full_name = lower(regexp_replace(trim(profiles.full_name), '\s+', ' ', 'g'));

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  directory_user_id uuid references public.directory_users(id) on delete set null,
  title text not null check (char_length(trim(title)) > 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  color text not null,
  recurrence_group_id uuid,
  recurrence_pattern text check (recurrence_pattern in ('weekly', 'biweekly', 'workdays') or recurrence_pattern is null),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bookings_valid_time_range check (ends_at > starts_at),
  constraint bookings_color_format check (color ~ '^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$'),
  constraint bookings_no_overlap exclude using gist (tstzrange(starts_at, ends_at, '[)') with &&) deferrable initially immediate
);

alter table public.bookings add column if not exists directory_user_id uuid references public.directory_users(id) on delete set null;
alter table public.bookings add column if not exists recurrence_pattern text;
alter table public.bookings drop constraint if exists bookings_recurrence_pattern_check;
alter table public.bookings add constraint bookings_recurrence_pattern_check
  check (recurrence_pattern in ('weekly', 'biweekly', 'workdays') or recurrence_pattern is null);

alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings
  add constraint bookings_no_overlap
  exclude using gist (tstzrange(starts_at, ends_at, '[)') with &&)
  deferrable initially immediate;

update public.bookings bookings
set directory_user_id = profiles.directory_user_id
from public.profiles profiles
where bookings.directory_user_id is null
  and bookings.user_id = profiles.id;

create index if not exists profiles_is_verified_idx on public.profiles (is_verified);
create index if not exists profiles_directory_user_id_idx on public.profiles (directory_user_id);
create index if not exists bookings_time_range_idx on public.bookings (starts_at, ends_at);
create index if not exists bookings_user_id_idx on public.bookings (user_id);
create index if not exists bookings_directory_user_id_idx on public.bookings (directory_user_id);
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

drop trigger if exists directory_users_set_updated_at on public.directory_users;
create trigger directory_users_set_updated_at
before update on public.directory_users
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
declare
  user_full_name text;
begin
  user_full_name := coalesce(new.raw_user_meta_data->>'full_name', '');
  
  -- Для анонимных пользователей: удаляем старые неиспользуемые профили с тем же full_name
  -- чтобы избежать накопления дубликатов при повторных входах
  if new.is_anonymous and char_length(trim(user_full_name)) > 0 then
    delete from public.profiles
    where id in (
      select p.id
      from public.profiles p
      join auth.users u on u.id = p.id
      where u.is_anonymous = true
        and lower(regexp_replace(trim(p.full_name), '\s+', ' ', 'g')) = 
            lower(regexp_replace(trim(user_full_name), '\s+', ' ', 'g'))
        and p.id != new.id
        -- Удаляем только профили без бронирований
        and not exists (
          select 1 from public.bookings where user_id = p.id
        )
    );
  end if;
  
  -- Вставляем запись в profiles только если такого id еще нет
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    user_full_name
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
    from public.profiles profiles
    join public.directory_users directory_users on directory_users.id = profiles.directory_user_id
    where profiles.id = auth.uid()
      and directory_users.is_verified = true
  );
$$;

create or replace function public.find_directory_user(p_full_name text)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.directory_users
    where normalized_full_name = lower(regexp_replace(trim(p_full_name), '\s+', ' ', 'g'))
  );
$$;

create or replace function public.link_current_session_to_directory_user(p_full_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  matched_user_id uuid;
begin
  select id into matched_user_id
  from public.directory_users
  where normalized_full_name = lower(regexp_replace(trim(p_full_name), '\s+', ' ', 'g'));

  if matched_user_id is null or auth.uid() is null then
    return false;
  end if;

  update public.profiles
  set directory_user_id = matched_user_id,
      full_name = p_full_name
  where id = auth.uid();

  return found;
end;
$$;

create or replace function public.create_directory_user_application(p_full_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  new_directory_user_id uuid;
begin
  if auth.uid() is null or char_length(trim(p_full_name)) = 0 then
    return false;
  end if;

  insert into public.directory_users (full_name)
  values (trim(p_full_name))
  on conflict (normalized_full_name) do nothing
  returning id into new_directory_user_id;

  if new_directory_user_id is null then
    return false;
  end if;

  update public.profiles
  set directory_user_id = new_directory_user_id,
      full_name = trim(p_full_name)
  where id = auth.uid();

  return found;
end;
$$;

drop function if exists public.update_booking_series(uuid, uuid, text, timestamptz, timestamptz, text);
drop function if exists public.update_booking_series(uuid, uuid, text, timestamptz, timestamptz, text, text, jsonb);
drop function if exists public.update_booking_series(uuid, uuid, text, timestamptz, timestamptz, text, text, jsonb, uuid, uuid);

create function public.update_booking_series(
  p_recurrence_group_id uuid,
  p_selected_booking_id uuid,
  p_title text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_color text,
  p_recurrence_pattern text,
  p_new_occurrences jsonb,
  p_user_id uuid,
  p_directory_user_id uuid
)
returns void
language plpgsql
as $$
declare
  selected_booking public.bookings;
  start_shift interval;
  new_duration interval;
begin
  select * into selected_booking
  from public.bookings
  where id = p_selected_booking_id
    and recurrence_group_id = p_recurrence_group_id;

  if selected_booking.id is null then
    raise exception 'Booking does not belong to the recurrence group';
  end if;

  start_shift := p_starts_at - selected_booking.starts_at;
  new_duration := p_ends_at - p_starts_at;

  if new_duration <= interval '0 seconds' then
    raise exception 'Booking end time must be later than start time';
  end if;

  if p_recurrence_pattern not in ('weekly', 'biweekly', 'workdays') then
    raise exception 'Invalid recurrence pattern';
  end if;

  if start_shift = interval '0 seconds'
    and new_duration = selected_booking.ends_at - selected_booking.starts_at then
    update public.bookings
    set title = trim(p_title),
        color = p_color,
        recurrence_pattern = p_recurrence_pattern
    where recurrence_group_id = p_recurrence_group_id;
  else
    set constraints public.bookings_no_overlap deferred;

    update public.bookings
    set title = trim(p_title),
        starts_at = starts_at + start_shift,
        ends_at = starts_at + start_shift + new_duration,
        color = p_color,
        recurrence_pattern = p_recurrence_pattern
    where recurrence_group_id = p_recurrence_group_id;
  end if;

  if jsonb_array_length(p_new_occurrences) > 0 then
    set constraints public.bookings_no_overlap deferred;

    insert into public.bookings (
      user_id,
      directory_user_id,
      title,
      starts_at,
      ends_at,
      color,
      recurrence_group_id,
      recurrence_pattern
    )
    select
      p_user_id,
      p_directory_user_id,
      trim(p_title),
      occurrence.starts_at,
      occurrence.ends_at,
      p_color,
      p_recurrence_group_id,
      p_recurrence_pattern
    from jsonb_to_recordset(p_new_occurrences) as occurrence(starts_at timestamptz, ends_at timestamptz);
  end if;
end;
$$;

grant execute on function public.find_directory_user(text) to anon, authenticated;
grant execute on function public.link_current_session_to_directory_user(text) to authenticated;
grant execute on function public.create_directory_user_application(text) to authenticated;
grant execute on function public.update_booking_series(uuid, uuid, text, timestamptz, timestamptz, text, text, jsonb, uuid, uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.bookings enable row level security;
alter table public.directory_users enable row level security;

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

drop policy if exists "Authenticated users can create bookings" on public.bookings;
create policy "Authenticated users can create bookings"
on public.bookings
for insert
to authenticated
with check (
  user_id = auth.uid()
  and directory_user_id = (select directory_user_id from public.profiles where id = auth.uid())
);

drop policy if exists "Authenticated users can update own bookings" on public.bookings;
create policy "Authenticated users can update own bookings"
on public.bookings
for update
to authenticated
using (
  directory_user_id = (select directory_user_id from public.profiles where id = auth.uid())
)
with check (
  directory_user_id = (select directory_user_id from public.profiles where id = auth.uid())
);

drop policy if exists "Authenticated users can delete own bookings" on public.bookings;
create policy "Authenticated users can delete own bookings"
on public.bookings
for delete
to authenticated
using (
  directory_user_id = (select directory_user_id from public.profiles where id = auth.uid())
);

-- Manual verification example:
-- update public.directory_users set is_verified = true where full_name = 'Анна Иванова';
