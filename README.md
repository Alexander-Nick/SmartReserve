# SmartReserve

Веб-приложение для бронирования переговорной комнаты на React, TypeScript и Supabase.

## Возможности MVP

- регистрация и вход через Supabase Auth;
- автоматическое создание профиля пользователя;
- ручная верификация через поле `profiles.is_verified`;
- просмотр календаря для всех авторизованных пользователей;
- создание, редактирование, удаление и drag-and-drop только для верифицированных пользователей;
- режимы календаря: день, неделя, рабочая неделя, месяц;
- модальное окно бронирования с выбором даты, времени и цвета;
- date picker: выбор дня, переключение месяцев, список месяцев текущего года;
- автоматический контраст текста на цветной панели события;
- запрет пересекающихся бронирований на уровне PostgreSQL.

## Запуск локально

```bash
npm install
copy .env.example .env.local
npm run dev
```

Заполните `.env.local`:

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

## Настройка Supabase

1. Создайте проект Supabase.
2. Откройте SQL Editor.
3. Выполните SQL из файла `supabase/schema.sql`.
4. Зарегистрируйте пользователя в приложении.
5. Для верификации выполните:

```sql
update public.profiles
set is_verified = true
where email = 'user@example.com';
```

## Команды

```bash
npm run dev
npm run build
npm run lint
```
