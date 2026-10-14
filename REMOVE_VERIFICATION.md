# Упрощение системы доступа - удаление верификации

## Дата изменения
14 октября 2026

## Изменения

Система верификации пользователей полностью удалена. Теперь **все залогиненные пользователи** имеют полный доступ к созданию, редактированию и удалению бронирований.

## Что изменилось

### 1. Клиентский код (src/App.tsx)
- ✅ Убран флаг `is_verified` из типа `Profile`
- ✅ `canMutate` теперь просто проверяет наличие профиля: `Boolean(profile)`
- ✅ Упрощены сообщения для пользователя
- ✅ Убрана загрузка и проверка флага `is_verified`

### 2. Политики безопасности БД (supabase/schema.sql)
- ✅ Удалены все вызовы функции `is_current_user_verified()` из политик
- ✅ Политики теперь проверяют только аутентификацию: `to authenticated`
- ✅ Переименованы политики:
  - `Verified users can create bookings` → `Authenticated users can create bookings`
  - `Verified users can update own bookings` → `Authenticated users can update own bookings`
  - `Verified users can delete own bookings` → `Authenticated users can delete own bookings`

### 3. Функции БД (supabase/schema.sql)
- ✅ Убрана синхронизация флага `is_verified` из `link_current_session_to_directory_user`
- ✅ Убрана установка `is_verified = false` из `create_directory_user_application`
- ⚠️ Функция `is_current_user_verified()` оставлена в схеме (не используется, но не мешает)

## Логика доступа

### До изменений:
```
Залогинился → Нужна верификация администратором → Может создавать события
```

### После изменений:
```
Залогинился → Может сразу создавать события
```

## Что НЕ изменилось

- ✅ Таблицы `directory_users` и `profiles` сохранены
- ✅ Флаг `is_verified` остался в таблицах (просто не используется)
- ✅ Все существующие бронирования сохранены
- ✅ Логика связи profiles ↔ directory_users работает как прежде
- ✅ Триггер автоочистки дубликатов профилей работает

## Применение изменений

### Шаг 1: Обновить код
Код уже обновлен в:
- `src/App.tsx`
- `supabase/schema.sql`

### Шаг 2: Применить SQL в Supabase
1. Откройте Supabase Dashboard → SQL Editor
2. Выполните **весь** файл `supabase/schema.sql`
3. Убедитесь, что политики обновились:
```sql
SELECT policyname, cmd, qual 
FROM pg_policies 
WHERE tablename = 'bookings';
```

### Шаг 3: Тестирование
1. Войдите в систему с любым именем
2. Сразу попробуйте создать событие
3. Верификация больше не требуется

## Откат (если понадобится)

Если нужно вернуть систему верификации, восстановите из git-истории:
```bash
git log --oneline -- src/App.tsx supabase/schema.sql
git checkout <commit-hash> -- src/App.tsx supabase/schema.sql
```
