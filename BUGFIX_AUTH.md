# Исправление бага с дублированием профилей при логине

## Проблема
При каждом логине в систему в таблице `profiles` создавалась новая запись с уже существующим профилем пользователя, хотя запись должна была создаваться только для новых пользователей.

## Причина
Приложение использует анонимную аутентификацию Supabase (`signInAnonymously`). 

**Цепочка проблемы:**
1. Пользователь входит → создается анонимная сессия с `user_id_1` → триггер создает `profiles` запись
2. Пользователь выходит (`signOut`) → анонимная сессия удаляется из `auth.users`, **но запись в `profiles` остаётся**
3. Пользователь входит снова → создается **новая** анонимная сессия с `user_id_2` → триггер создает **новую** запись в `profiles`
4. Результат: накопление дубликатов в таблице `profiles`

## Решение

### 1. На уровне клиента (src/App.tsx)
Добавлена проверка существующей сессии перед созданием новой:

```typescript
// В handleAuthSubmit и handleCreateUser
const { data: { session } } = await supabase.auth.getSession();

if (session?.user) {
  // Используем существующую сессию
  userId = session.user.id;
} else {
  // Создаем новую только если её нет
  const result = await supabase.auth.signInAnonymously({...});
  userId = result.data.user.id;
}
```

### 2. На уровне базы данных (supabase/schema.sql) ⭐️ **Ключевое исправление**
Изменен триггер `handle_new_user`, который теперь **автоматически очищает старые неиспользуемые анонимные профили** перед созданием нового:

```sql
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
  
  -- Для анонимных пользователей: удаляем старые профили с тем же ФИО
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
  
  -- Создаем новый профиль
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, user_full_name)
  on conflict (id) do nothing;

  return new;
end;
$$;
```

## Логика работы

1. При создании нового анонимного пользователя триггер проверяет, есть ли старые анонимные профили с таким же ФИО
2. Если есть **и у них нет бронирований** → удаляет их
3. Создает новый профиль для текущей сессии
4. Это предотвращает накопление "мертвых" анонимных профилей

## Защита данных
Триггер **НЕ удаляет** старые профили, если у них есть бронирования — это защищает историю данных пользователя.

## Применение исправления
После обновления кода необходимо:
1. Выполнить обновленный SQL из `supabase/schema.sql` в SQL Editor Supabase
2. Существующие дубликаты можно удалить вручную SQL-запросом:
```sql
DELETE FROM public.profiles
WHERE id IN (
  SELECT p.id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE u.is_anonymous = true
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings WHERE user_id = p.id
    )
);
```

## Дата исправления
14 октября 2026
