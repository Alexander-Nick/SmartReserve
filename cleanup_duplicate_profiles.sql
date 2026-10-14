-- Скрипт для очистки дубликатов профилей, созданных до исправления бага
-- Выполните этот запрос в SQL Editor Supabase после применения обновленной schema.sql

-- 1. Просмотр дубликатов (для проверки перед удалением)
SELECT 
  p.id,
  p.full_name,
  p.email,
  p.created_at,
  (SELECT COUNT(*) FROM public.bookings WHERE user_id = p.id) as bookings_count
FROM public.profiles p
JOIN auth.users u ON u.id = p.id
WHERE u.is_anonymous = true
ORDER BY p.full_name, p.created_at;

-- 2. Удаление неиспользуемых анонимных профилей-дубликатов
-- ВНИМАНИЕ: Это удалит профили без бронирований. Профили с бронированиями будут сохранены.
DELETE FROM public.profiles
WHERE id IN (
  SELECT p.id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE u.is_anonymous = true
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings WHERE user_id = p.id
    )
    -- Оставляем только самый новый профиль для каждого пользователя
    AND p.id NOT IN (
      SELECT DISTINCT ON (lower(regexp_replace(trim(p2.full_name), '\s+', ' ', 'g')))
        p2.id
      FROM public.profiles p2
      JOIN auth.users u2 ON u2.id = p2.id
      WHERE u2.is_anonymous = true
      ORDER BY 
        lower(regexp_replace(trim(p2.full_name), '\s+', ' ', 'g')),
        p2.created_at DESC
    )
);

-- 3. Проверка результата
SELECT 
  COUNT(*) as total_anonymous_profiles,
  COUNT(DISTINCT lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))) as unique_users
FROM public.profiles p
JOIN auth.users u ON u.id = p.id
WHERE u.is_anonymous = true;
