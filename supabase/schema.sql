-- Схема для облачной синхронизации RANDOM.
-- Запусти этот скрипт в Supabase: SQL Editor -> New query -> Run.

-- Профиль пользователя (одна строка на пользователя)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  emoji text not null,
  interests text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- Статистика (одна строка на пользователя)
create table if not exists public.stats (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  total_adventures integer not null default 0,
  completed_adventures integer not null default 0,
  total_distance_meters integer not null default 0,
  total_places_visited integer not null default 0,
  total_tasks_done integer not null default 0,
  xp integer not null default 0,
  achievements text[] not null default '{}',
  updated_at timestamptz not null default now()
);

-- Приключения
create table if not exists public.adventures (
  id text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  emoji text not null,
  time_budget text not null,
  money_budget text not null,
  scenario_id text,
  status text not null,
  created_at text not null,
  completed_at text,
  total_distance_meters integer not null default 0,
  walked_distance_meters integer not null default 0,
  tasks jsonb not null default '[]'::jsonb
);

-- Посещённые места
create table if not exists public.visited_places (
  id text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  name text,
  visited_at text not null,
  adventure_id text
);

-- RLS: каждый пользователь видит и меняет только свои данные
alter table public.profiles enable row level security;
alter table public.stats enable row level security;
alter table public.adventures enable row level security;
alter table public.visited_places enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile"
  on public.profiles for all
  using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "own stats" on public.stats;
create policy "own stats"
  on public.stats for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own adventures" on public.adventures;
create policy "own adventures"
  on public.adventures for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own places" on public.visited_places;
create policy "own places"
  on public.visited_places for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- При создании профиля сразу заводим строку статистики
create or replace function public.handle_new_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.stats (user_id)
  values (new.id);
  return new;
end;
$$;

drop trigger if exists on_profile_created on public.profiles;
create trigger on_profile_created
  after insert on public.profiles
  for each row execute function public.handle_new_profile();

-- ==================== Друзья ====================

-- Короткий уникальный код приглашения у каждого профиля
alter table public.profiles
  add column if not exists friend_code text unique;

-- Таблица дружбы: строка хранится в обе стороны (user -> friend и friend -> user)
create table if not exists public.friendships (
  user_id uuid not null references public.profiles (id) on delete cascade,
  friend_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id)
);

alter table public.friendships enable row level security;

-- Видим только свои записи о дружбе; вставка/удаление — только через функции ниже
drop policy if exists "own friendships" on public.friendships;
create policy "own friendships"
  on public.friendships for select
  using (auth.uid() = user_id);

drop policy if exists "friend profiles" on public.profiles;
create policy "friend profiles"
  on public.profiles for select
  using (
    exists (
      select 1 from public.friendships f
      where f.user_id = auth.uid() and f.friend_id = profiles.id
    )
  );

drop policy if exists "friend stats" on public.stats;
create policy "friend stats"
  on public.stats for select
  using (
    exists (
      select 1 from public.friendships f
      where f.user_id = auth.uid() and f.friend_id = stats.user_id
    )
  );

-- Получить (или создать) свой код друга. Атомарно, с повтором при коллизии.
create or replace function public.claim_friend_code(
  p_name text,
  p_emoji text,
  p_interests text[] default '{}'
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  code text;
  assigned text;
begin
  if me is null then
    raise exception 'Нет активной сессии, попробуй позже.';
  end if;

  select friend_code into assigned
  from public.profiles
  where id = me;
  if assigned is not null then
    return assigned;
  end if;

  for i in 1..20 loop
    code := '';
    for j in 1..6 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;

    begin
      insert into public.profiles (id, name, emoji, interests, friend_code)
      values (me, p_name, p_emoji, p_interests, code)
      on conflict (id) do update set friend_code = excluded.friend_code
      returning friend_code into assigned;
      return assigned;
    exception when unique_violation then
      -- код уже занят другим пользователем — пробуем следующий
    end;
  end loop;

  raise exception 'Не удалось подобрать код, попробуй ещё раз.';
end;
$$;

-- Добавить друга по коду: создаёт дружбу в обе стороны
create or replace function public.add_friend_by_code(invite_code text)
returns table (friend_id uuid, friend_name text, friend_emoji text)
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  target_id uuid;
  target_name text;
  target_emoji text;
begin
  if me is null then
    raise exception 'Нет активной сессии, попробуй позже.';
  end if;

  select id, name, emoji
  into target_id, target_name, target_emoji
  from public.profiles
  where friend_code = upper(trim(invite_code));

  if target_id is null then
    raise exception 'Никто не нашёлся по коду «' || upper(trim(invite_code)) || '». Проверь код.';
  end if;

  if target_id = me then
    raise exception 'Это твой собственный код 🙂';
  end if;

  insert into public.friendships (user_id, friend_id)
  values (me, target_id), (target_id, me)
  on conflict do nothing;

  return query select target_id, target_name, target_emoji;
end;
$$;

-- Удалить друга (дружба удаляется в обе стороны)
create or replace function public.remove_friend(p_friend uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Нет активной сессии, попробуй позже.';
  end if;

  delete from public.friendships
  where (user_id = me and friend_id = p_friend)
     or (user_id = p_friend and friend_id = me);
end;
$$;

-- ==================== Друзья на карте ====================

-- Настройка: показывать ли своё местоположение друзьям
alter table public.profiles
  add column if not exists share_location boolean not null default false;

-- Последняя известная позиция пользователя
create table if not exists public.locations (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  updated_at timestamptz not null default now()
);

alter table public.locations enable row level security;

-- Писать/удалять можно только свою точку
drop policy if exists "own location" on public.locations;
create policy "own location"
  on public.locations for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Точку видят только друзья владельца — и только если он включил показ
drop policy if exists "friends visible location" on public.locations;
create policy "friends visible location"
  on public.locations for select
  using (
    exists (
      select 1
      from public.friendships f
      join public.profiles owner on owner.id = f.friend_id
      where f.user_id = auth.uid()
        and f.friend_id = locations.user_id
        and owner.share_location
    )
  );

-- Анонимная авторизация должна быть включена:
-- Authentication -> Sign In / Up -> Anonymous sign-ins -> ON