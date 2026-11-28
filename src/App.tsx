import { useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  type DragEndEvent,
  useDraggable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { AuthError, type User } from '@supabase/supabase-js';
import './App.css';
import { supabase, isSupabaseConfigured } from './lib/supabaseClient';

const SLOT_MINUTES = 30;
const SLOT_HEIGHT_PX = 34;
const DAY_START_HOUR = 9;
const DAY_END_HOUR = 20;
const DAY_COLUMN_WIDTH_PX = 220;

const BOOKING_COLORS = [
  '#2563EB88',
  '#16A34A88',
  '#DC262688',
  '#d9770688',
  '#9333EA88',
  '#DB277788',
  '#0891B288',
  '#4F46E588',
  '#65A30D88',
  '#47556988',
] as const;

const MONTH_NAMES = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

const WEEKDAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

type CalendarView = 'day' | 'workWeek' | 'month';
type RecurrencePattern = 'weekly' | 'biweekly' | 'workdays';

type Profile = {
  id: string;
  email: string | null;
  full_name: string | null;
  directory_user_id: string | null;
};

type Booking = {
  id: string;
  user_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  color: string;
  recurrence_group_id: string | null;
  recurrence_pattern: RecurrencePattern | null;
  directory_user_id: string | null;
  profiles?: {
    full_name: string | null;
  } | { full_name: string | null }[] | null;
};

type BookingDraft = {
  id?: string;
  title: string;
  date: Date;
  startsAtTime: string;
  endsAtTime: string;
  color: string;
  isRecurring: boolean;
  recurrencePattern: RecurrencePattern;
  recurrenceEndDate: Date;
  initialRecurrenceEndDate?: Date;
  recurrenceGroupId?: string | null;
  editEntireSeries?: boolean;
  userId?: string;
  creatorName?: string | null;
};

type PendingBookingMove = {
  booking: Booking;
  startsAt: Date;
  endsAt: Date;
};

type DatePickerMode = 'days' | 'months';

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [view, setView] = useState<CalendarView>('workWeek');
  const [currentDate, setCurrentDate] = useState(() => startOfDay(new Date()));
  const [authName, setAuthName] = useState('');
  const [authMessage, setAuthMessage] = useState('');
  const [unknownUserName, setUnknownUserName] = useState<string | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [isDataLoading, setIsDataLoading] = useState(false);
  const [modalDraft, setModalDraft] = useState<BookingDraft | null>(null);
  const [bookingToEdit, setBookingToEdit] = useState<Booking | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingBookingMove | null>(null);
  const [notice, setNotice] = useState('');
  const [isMyBookingsOnly, setIsMyBookingsOnly] = useState(false);

  const visibleDays = useMemo(
    () => getVisibleDays(currentDate, view),
    [currentDate, view],
  );

  const range = useMemo(() => getVisibleRange(currentDate, view), [currentDate, view]);

  const visibleBookings = useMemo(
    () => isMyBookingsOnly && profile?.directory_user_id
      ? bookings.filter((booking) => booking.directory_user_id === profile.directory_user_id)
      : bookings,
    [bookings, isMyBookingsOnly, profile?.directory_user_id],
  );

  const canMutate = Boolean(profile); // Все залогиненные пользователи могут редактировать

  function canEditBookingOwner(ownerId?: string) {
    const booking = ownerId ? bookings.find((item) => item.user_id === ownerId) : undefined;
    return Boolean(
      canMutate
      && profile?.directory_user_id
      && (!ownerId || booking?.directory_user_id === profile.directory_user_id),
    );
  }

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setIsAuthLoading(false);
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
      setIsAuthLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      setBookings([]);
      return;
    }

    void loadProfile(user.id);
  }, [user]);

  useEffect(() => {
    if (!user) {
      return;
    }

    void loadBookings(range.start, range.end);
  }, [range.start, range.end, user]);

  async function loadProfile(userId: string) {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, email, full_name, directory_user_id')
      .eq('id', userId)
      .single();

    if (error) {
      setNotice('Не удалось загрузить профиль. Проверьте SQL-схему Supabase.');
      return;
    }

    setProfile(data);
  }

  async function loadBookings(start: Date, end: Date) {
    setIsDataLoading(true);
    const { data, error } = await supabase
      .from('bookings')
      .select('id, user_id, title, starts_at, ends_at, color, recurrence_group_id, recurrence_pattern, directory_user_id, profiles:user_id(full_name)')
      .lt('starts_at', end.toISOString())
      .gt('ends_at', start.toISOString())
      .order('starts_at', { ascending: true });

    setIsDataLoading(false);

    if (error) {
      setNotice('Не удалось загрузить бронирования.');
      return;
    }

    setBookings(data ?? []);
  }

  async function handleAuthSubmit(event: React.FormEvent) {
    event.preventDefault();
    setAuthMessage('');

    if (!isSupabaseConfigured) {
      setAuthMessage('Заполните VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY в .env.local.');
      return;
    }

    const fullName = authName.trim();
    if (fullName.split(/\s+/).length < 2) {
      setAuthMessage('Введите имя и фамилию.');
      return;
    }

    const { data: userExists, error: lookupError } = await supabase.rpc('find_directory_user', {
      p_full_name: fullName,
    });

    if (lookupError) {
      setAuthMessage(getDirectoryLookupErrorMessage(lookupError));
      return;
    }

    if (!userExists) {
      setUnknownUserName(fullName);
      return;
    }

    // Проверяем существующую сессию
    const { data: { session } } = await supabase.auth.getSession();
    
    let userId: string;
    if (session?.user) {
      // Используем существующую сессию
      userId = session.user.id;
    } else {
      // Создаем новую анонимную сессию только если её нет
      const result = await supabase.auth.signInAnonymously({
        options: { data: { full_name: fullName } },
      });

      if (result.error) {
        setAuthMessage(getAuthErrorMessage(result.error));
        return;
      }

      if (!result.data.user) {
        setAuthMessage('Не удалось создать сессию.');
        return;
      }

      userId = result.data.user.id;
    }

    const { data: linked, error: linkError } = await supabase.rpc('link_current_session_to_directory_user', {
      p_full_name: fullName,
    });

    if (linkError || !linked) {
      await supabase.auth.signOut();
      setAuthMessage('Не удалось открыть сессию пользователя. Проверьте SQL-схему Supabase.');
      return;
    }

    await loadProfile(userId);
  }

  async function handleCreateUser() {
    if (!unknownUserName) {
      return;
    }

    setAuthMessage('');
    
    // Проверяем существующую сессию
    const { data: { session } } = await supabase.auth.getSession();
    
    let userId: string;
    if (session?.user) {
      // Используем существующую сессию
      userId = session.user.id;
    } else {
      // Создаем новую анонимную сессию только если её нет
      const result = await supabase.auth.signInAnonymously({
        options: { data: { full_name: unknownUserName } },
      });

      if (result.error) {
        setUnknownUserName(null);
        setAuthMessage(getAuthErrorMessage(result.error));
        return;
      }

      if (!result.data.user) {
        setUnknownUserName(null);
        setAuthMessage('Не удалось создать сессию.');
        return;
      }

      userId = result.data.user.id;
    }

    const { data: created, error } = await supabase.rpc('create_directory_user_application', {
      p_full_name: unknownUserName,
    });

    if (error || !created) {
      await supabase.auth.signOut();
      setUnknownUserName(null);
      setAuthMessage('Пользователь с таким именем уже существует. Проверьте имя и фамилию.');
      return;
    }

    setUnknownUserName(null);
    await loadProfile(userId);
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
  }

  function openCreateModal(date: Date) {
    if (!canMutate) {
      setNotice('Для создания событий необходимо войти в систему.');
      return;
    }

    const roundedDate = roundToNearestHalfHour(date);
    setModalDraft({
      title: '',
      date: startOfDay(roundedDate),
      startsAtTime: formatTimeValue(roundedDate),
      endsAtTime: formatTimeValue(addMinutes(roundedDate, SLOT_MINUTES)),
      color: BOOKING_COLORS[0],
      isRecurring: false,
      recurrencePattern: 'weekly',
      recurrenceEndDate: startOfDay(roundedDate),
    });
  }

  async function openEditModal(booking: Booking, editEntireSeries = false) {
    const startsAt = new Date(booking.starts_at);
    const endsAt = new Date(booking.ends_at);
    let recurrenceEndDate = startOfDay(startsAt);
    let recurrencePattern: RecurrencePattern = booking.recurrence_pattern ?? 'weekly';

    if (editEntireSeries && booking.recurrence_group_id) {
      const { data, error } = await supabase
        .from('bookings')
        .select('starts_at, recurrence_pattern')
        .eq('recurrence_group_id', booking.recurrence_group_id)
        .order('starts_at', { ascending: true });

      if (error) {
        setNotice('Не удалось загрузить дату окончания серии.');
      } else if (data?.length) {
        recurrenceEndDate = startOfDay(new Date(data[data.length - 1].starts_at));
        recurrencePattern = data.find((item) => item.recurrence_pattern)?.recurrence_pattern
          ?? inferRecurrencePattern(data.map((item) => new Date(item.starts_at)));
      }
    }

    setModalDraft({
      id: booking.id,
      title: booking.title,
      date: startOfDay(startsAt),
      startsAtTime: formatTimeValue(startsAt),
      endsAtTime: formatTimeValue(endsAt),
      color: booking.color,
      isRecurring: false,
      recurrencePattern,
      recurrenceEndDate,
      initialRecurrenceEndDate: recurrenceEndDate,
      recurrenceGroupId: booking.recurrence_group_id,
      editEntireSeries,
      userId: booking.user_id,
      creatorName: getBookingCreatorName(booking),
    });
  }

  function requestEditBooking(booking: Booking) {
    if (booking.recurrence_group_id) {
      setBookingToEdit(booking);
      return;
    }

    void openEditModal(booking);
  }

  async function saveBooking(draft: BookingDraft) {
    if (!user || !profile?.directory_user_id || !canMutate) {
      return 'Сохранение доступно только верифицированным пользователям.';
    }

    if (!canEditBookingOwner(draft.userId)) {
      return 'Редактирование чужих бронирований недоступно.';
    }

    const validationError = validateDraft(draft);
    if (validationError) {
      return validationError;
    }

    const occurrences = draft.id || !draft.isRecurring
      ? [draft.date]
      : getRecurringBookingDates(draft.date, draft.recurrenceEndDate, draft.recurrencePattern);
    const recurrenceGroupId = !draft.id && draft.isRecurring ? crypto.randomUUID() : null;
    const payloads = occurrences.map((date) => {
      const startsAt = combineDateAndTime(date, draft.startsAtTime);
      const endsAt = combineDateAndTime(date, draft.endsAtTime);

      return {
        title: draft.title.trim(),
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        color: draft.color,
        recurrence_group_id: recurrenceGroupId,
        recurrence_pattern: draft.isRecurring ? draft.recurrencePattern : null,
        directory_user_id: profile.directory_user_id,
      };
    });
    const originalBooking = draft.id ? bookings.find((booking) => booking.id === draft.id) : undefined;
    const hasTimeChanged = !originalBooking
      || new Date(originalBooking.starts_at).getTime() !== new Date(payloads[0].starts_at).getTime()
      || new Date(originalBooking.ends_at).getTime() !== new Date(payloads[0].ends_at).getTime();
    const newSeriesOccurrences = draft.editEntireSeries && draft.initialRecurrenceEndDate
      ? getAdditionalRecurringBookingDates(
        draft.initialRecurrenceEndDate,
        draft.recurrenceEndDate,
        draft.recurrencePattern,
      ).map((date) => ({
        starts_at: combineDateAndTime(date, draft.startsAtTime).toISOString(),
        ends_at: combineDateAndTime(date, draft.endsAtTime).toISOString(),
      }))
      : [];

    const response = draft.id
      ? draft.editEntireSeries && draft.recurrenceGroupId
        ? hasTimeChanged || newSeriesOccurrences.length > 0
          ? await supabase.rpc('update_booking_series', {
            p_recurrence_group_id: draft.recurrenceGroupId,
            p_selected_booking_id: draft.id,
            p_title: payloads[0].title,
            p_starts_at: payloads[0].starts_at,
            p_ends_at: payloads[0].ends_at,
            p_color: payloads[0].color,
            p_recurrence_pattern: draft.recurrencePattern,
            p_new_occurrences: newSeriesOccurrences,
            p_user_id: user.id,
            p_directory_user_id: profile.directory_user_id,
          })
          : await supabase
            .from('bookings')
            .update({
              title: payloads[0].title,
              color: payloads[0].color,
              recurrence_pattern: draft.recurrencePattern,
            })
            .eq('recurrence_group_id', draft.recurrenceGroupId)
        : await supabase.from('bookings').update(payloads[0]).eq('id', draft.id)
      : await supabase.from('bookings').insert(payloads.map((payload) => ({ ...payload, user_id: user.id })));

    if (response.error) {
      return getBookingSaveErrorMessage(response.error, draft.isRecurring && !draft.id);
    }

    setModalDraft(null);
    setNotice(
      draft.isRecurring && !draft.id
        ? `Создана серия бронирований: ${payloads.length}.`
        : draft.editEntireSeries
          ? 'Серия бронирований сохранена.'
          : 'Бронирование сохранено.',
    );
    await loadBookings(range.start, range.end);
    return null;
  }

  async function deleteBookingSeries(recurrenceGroupId: string) {
    if (!canMutate) {
      setNotice('Удаление доступно только верифицированным пользователям.');
      return;
    }

    const seriesBooking = bookings.find((item) => item.recurrence_group_id === recurrenceGroupId);

    if (!canEditBookingOwner(seriesBooking?.user_id)) {
      setNotice('Удаление чужих бронирований недоступно.');
      return;
    }

    const { error } = await supabase
      .from('bookings')
      .delete()
      .eq('recurrence_group_id', recurrenceGroupId);

    if (error) {
      setNotice('Не удалось удалить серию бронирований.');
      return;
    }

    setModalDraft(null);
    setNotice('Серия бронирований удалена.');
    await loadBookings(range.start, range.end);
  }

  async function deleteBooking(id: string) {
    if (!canMutate) {
      setNotice('Удаление доступно только верифицированным пользователям.');
      return;
    }

    const booking = bookings.find((item) => item.id === id);

    if (!canEditBookingOwner(booking?.user_id)) {
      setNotice('Удаление чужих бронирований недоступно.');
      return;
    }

    const { error } = await supabase.from('bookings').delete().eq('id', id);

    if (error) {
      setNotice('Не удалось удалить бронирование.');
      return;
    }

    setModalDraft(null);
    setNotice('Бронирование удалено.');
    await loadBookings(range.start, range.end);
  }

  function requestMoveBooking(booking: Booking, dayOffset: number, minuteOffset: number) {
    if (!canEditBookingOwner(booking.user_id)) {
      return;
    }

    const startsAt = addMinutes(addDays(new Date(booking.starts_at), dayOffset), minuteOffset);
    const endsAt = addMinutes(addDays(new Date(booking.ends_at), dayOffset), minuteOffset);

    setPendingMove({ booking, startsAt, endsAt });
  }

  async function confirmMoveBooking() {
    if (!pendingMove) {
      return;
    }

    if (!canEditBookingOwner(pendingMove.booking.user_id)) {
      setPendingMove(null);
      return;
    }

    const { error } = await supabase
      .from('bookings')
      .update({ starts_at: pendingMove.startsAt.toISOString(), ends_at: pendingMove.endsAt.toISOString() })
      .eq('id', pendingMove.booking.id);

    if (error) {
      setNotice('Не удалось перенести событие: возможно, есть пересечение или недостаточно прав.');
    } else {
      setNotice('Бронирование перенесено.');
    }

    setPendingMove(null);
    await loadBookings(range.start, range.end);
  }

  function cancelMoveBooking() {
    setPendingMove(null);
  }

  function goPrevious() {
    setCurrentDate((date) => addCalendarStep(date, view, -1));
  }

  function goNext() {
    setCurrentDate((date) => addCalendarStep(date, view, 1));
  }

  if (isAuthLoading) {
    return <main className="app-shell">Загрузка...</main>;
  }

  if (!user) {
    return (
      <main className="auth-page">
        <section className="auth-card">
          <p className="eyebrow">SmartReserve</p>
          <h1 className="page-title">Бронирование Смартотеки</h1>
          <form className="auth-form" onSubmit={handleAuthSubmit}>
            <label>
              Имя и фамилия
              <input
                value={authName}
                onChange={(event) => setAuthName(event.target.value)}
                placeholder="Анна Иванова"
                autoComplete="name"
                required
              />
            </label>

            <button className="primary-button" type="submit">
              Войти
            </button>

            {authMessage && <p className="form-message">{authMessage}</p>}
          </form>

          {unknownUserName && (
            <UnknownUserModal
              fullName={unknownUserName}
              onCreate={handleCreateUser}
              onRetry={() => setUnknownUserName(null)}
            />
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <p className="eyebrow">SmartReserve</p>
          <h1 className="page-title">Бронирование Смартотеки</h1>
          <p className="muted">
            Доступно создание, редактирование и перенос событий.
          </p>
        </div>
        <div className="user-box">
          <span>{profile?.full_name || profile?.email || user.email || 'Пользователь'}</span>
          <button type="button" onClick={handleSignOut}>Выйти</button>
        </div>
      </header>

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')}>×</button>
        </div>
      )}

      <CalendarToolbar
        view={view}
        currentDate={currentDate}
        canCreate={canMutate}
        isMyBookingsOnly={isMyBookingsOnly}
        onViewChange={setView}
        onCurrentDateChange={setCurrentDate}
        onMyBookingsToggle={() => setIsMyBookingsOnly((value) => !value)}
        onPrevious={goPrevious}
        onNext={goNext}
        onToday={() => setCurrentDate(startOfDay(new Date()))}
        onCreate={() => openCreateModal(new Date())}
      />

      {isDataLoading && <p className="loading-line">Загрузка бронирований...</p>}

      {view === 'month' ? (
        <MonthView
          currentDate={currentDate}
          bookings={visibleBookings}
          canCreate={canMutate}
          currentUserId={profile?.directory_user_id ?? ''}
          onDateSelect={(date) => {
            setCurrentDate(date);
            setView('day');
          }}
          onCreate={openCreateModal}
          onOpenBooking={requestEditBooking}
        />
      ) : (
        <TimeGridView
          visibleDays={visibleDays}
          bookings={visibleBookings}
          canMutate={canMutate}
          currentUserId={profile?.directory_user_id ?? ''}
          onCreate={openCreateModal}
          onOpenBooking={requestEditBooking}
          onMoveBooking={requestMoveBooking}
        />
      )}

      {modalDraft && (
        <BookingModal
          draft={modalDraft}
          isOwnBooking={!modalDraft.userId || canEditBookingOwner(modalDraft.userId)}
          canMutate={canEditBookingOwner(modalDraft.userId)}
          cannotMutateReason={canMutate ? 'Редактирование чужих бронирований недоступно.' : 'Изменения доступны только после верификации.'}
          onChange={setModalDraft}
          onClose={() => setModalDraft(null)}
          onSave={saveBooking}
          onDelete={modalDraft.id && canEditBookingOwner(modalDraft.userId) ? () => deleteBooking(modalDraft.id!) : undefined}
          onDeleteSeries={modalDraft.recurrenceGroupId && canEditBookingOwner(modalDraft.userId) ? () => deleteBookingSeries(modalDraft.recurrenceGroupId!) : undefined}
        />
      )}

      {bookingToEdit && (
        <EditBookingScopeModal
          onCancel={() => setBookingToEdit(null)}
          onEditCurrent={() => {
            void openEditModal(bookingToEdit);
            setBookingToEdit(null);
          }}
          onEditSeries={() => {
            void openEditModal(bookingToEdit, true);
            setBookingToEdit(null);
          }}
        />
      )}

      {pendingMove && (
        <MoveConfirmationModal
          move={pendingMove}
          onCancel={cancelMoveBooking}
          onConfirm={confirmMoveBooking}
        />
      )}
    </main>
  );
}

function UnknownUserModal({
  fullName,
  onCreate,
  onRetry,
}: {
  fullName: string;
  onCreate: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="unknown-user-title">
      <section className="booking-modal confirmation-modal">
        <div className="modal-header">
          <h2 id="unknown-user-title">Пользователь не найден</h2>
        </div>
        <p className="confirmation-text">
          Пользователь <strong>{fullName}</strong> отсутствует в списке пользователей.
        </p>
        <p className="muted">Если вы ошиблись при вводе повторите ввод, если вы еще не пользовались сервисом нажмите "Создать нового"</p>
        <div className="modal-actions confirmation-actions">
          <button type="button" onClick={onRetry}>Ввести ещё раз</button>
          <button type="button" className="primary-button" onClick={onCreate}>Создать нового</button>
        </div>
      </section>
    </div>
  );
}

function CalendarToolbar({
  view,
  currentDate,
  canCreate,
  isMyBookingsOnly,
  onViewChange,
  onCurrentDateChange,
  onMyBookingsToggle,
  onPrevious,
  onNext,
  onToday,
  onCreate,
}: {
  view: CalendarView;
  currentDate: Date;
  canCreate: boolean;
  isMyBookingsOnly: boolean;
  onViewChange: (view: CalendarView) => void;
  onCurrentDateChange: (date: Date) => void;
  onMyBookingsToggle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
  onCreate: () => void;
}) {
  const [isPeriodPickerOpen, setIsPeriodPickerOpen] = useState(false);

  function handlePeriodDateSelect(date: Date) {
    onCurrentDateChange(startOfDay(date));
    setIsPeriodPickerOpen(false);
  }

  function handlePeriodMonthSelect(year: number, month: number) {
    onCurrentDateChange(new Date(year, month, 1));
    setIsPeriodPickerOpen(false);
  }

  const todayButtonLabel = getTodayButtonLabel(view);

  return (
    <section className="calendar-toolbar">
      <div className="toolbar-main">
        <button type="button" onClick={onPrevious}>‹</button>
        <button type="button" onClick={onToday}>{todayButtonLabel}</button>
        <button type="button" onClick={onNext}>›</button>
        <div className="period-picker-field">
          <button
            type="button"
            className="period-title-button"
            onClick={() => setIsPeriodPickerOpen((value) => !value)}
          >
            {formatCalendarTitle(currentDate, view)}
          </button>
          {isPeriodPickerOpen && (
            <DatePickerPopover
              selectedDate={currentDate}
              initialMode={view === 'month' ? 'months' : 'days'}
              selectMonthOnClick={view === 'month'}
              onSelectDate={handlePeriodDateSelect}
              onSelectMonth={handlePeriodMonthSelect}
            />
          )}
        </div>
      </div>
      <div className="toolbar-actions">
        <div className="view-controls">
          <div className="my-bookings-filter">
            <button className="my-bookings-button" type="button" onClick={onMyBookingsToggle}>
              {isMyBookingsOnly ? 'Отобразить все' : 'Мои бронирования'}
            </button>
          </div>
          <select value={view} onChange={(event) => onViewChange(event.target.value as CalendarView)}>
            <option value="day">День</option>
            <option value="workWeek">Рабочая неделя</option>
            <option value="month">Месяц</option>
          </select>
        </div>
        <button className="primary-button" type="button" onClick={onCreate} disabled={!canCreate}>
          Забронировать
        </button>
      </div>
    </section>
  );
}

function TimeGridView({
  visibleDays,
  bookings,
  canMutate,
  currentUserId,
  onCreate,
  onOpenBooking,
  onMoveBooking,
}: {
  visibleDays: Date[];
  bookings: Booking[];
  canMutate: boolean;
  currentUserId: string;
  onCreate: (date: Date) => void;
  onOpenBooking: (booking: Booking) => void;
  onMoveBooking: (booking: Booking, dayOffset: number, minuteOffset: number) => void;
}) {
  const timeSlots = getVisibleTimeSlots();
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
  );
  const gridStyle = { '--days-count': visibleDays.length } as React.CSSProperties;
  const gridClassName = 'time-grid';

  function handleDragEnd(event: DragEndEvent) {
    const booking = event.active.data.current?.booking as Booking | undefined;
    if (!booking || !canMutate) {
      return;
    }

    const minuteOffset = Math.round(event.delta.y / SLOT_HEIGHT_PX) * SLOT_MINUTES;
    const dayOffset = Math.round(event.delta.x / DAY_COLUMN_WIDTH_PX);

    if (minuteOffset === 0 && dayOffset === 0) {
      return;
    }

    onMoveBooking(booking, dayOffset, minuteOffset);
  }

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
      <section className="time-grid-shell">
        <section className={gridClassName} style={gridStyle}>
          <div className="time-grid-corner" />
          {visibleDays.map((day, dayIndex) => (
            <DayHeader key={getLocalDateKey(day)} day={day} gridColumn={dayIndex + 2} />
          ))}

          <div className="time-label-column">
            {timeSlots.map((slot) => (
              <div key={slot} className="time-label">{slot}</div>
            ))}
          </div>

          {visibleDays.map((day, dayIndex) => (
            <div
              key={getLocalDateKey(day)}
              className="day-column"
              style={{ gridColumn: dayIndex + 2 }}
            >
              {timeSlots.map((slot) => {
                const slotDate = combineDateAndTime(day, slot);
                return (
                  <button
                    key={`${getLocalDateKey(day)}-${slot}`}
                    type="button"
                    className={`time-slot ${isHourEndSlot(slot) ? 'hour-end-slot' : ''}`}
                    onClick={() => onCreate(slotDate)}
                    aria-label={`Создать бронирование ${formatDate(slotDate)} ${slot}`}
                  />
                );
              })}
              {bookings
                .filter((booking) => isSameDate(new Date(booking.starts_at), day))
                .map((booking) => (
                  <DraggableBookingCard
                    key={booking.id}
                    booking={booking}
                    isOwnBooking={booking.directory_user_id === currentUserId}
                    canDrag={canMutate && booking.directory_user_id === currentUserId}
                    onOpen={onOpenBooking}
                  />
                ))}
            </div>
          ))}
        </section>
      </section>
    </DndContext>
  );
}

function DayHeader({
  day,
  gridColumn,
}: {
  day: Date;
  gridColumn: number;
}) {
  return (
    <div className="day-header" style={{ gridColumn }}>
      <span>{WEEKDAY_NAMES[getMondayBasedDayIndex(day)]}</span>
      <strong>{formatDayMonth(day)}</strong>
    </div>
  );
}

function DraggableBookingCard({
  booking,
  isOwnBooking,
  canDrag,
  onOpen,
}: {
  booking: Booking;
  isOwnBooking: boolean;
  canDrag: boolean;
  onOpen: (booking: Booking) => void;
}) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: booking.id,
    disabled: !canDrag,
    data: { booking },
  });

  const startsAt = new Date(booking.starts_at);
  const endsAt = new Date(booking.ends_at);
  const creatorName = getBookingCreatorName(booking);
  const displayTitle = isOwnBooking ? booking.title : getPrivateBookingDisplayName(creatorName);
  const top = getMinutesFromGridStart(startsAt) / SLOT_MINUTES * SLOT_HEIGHT_PX;
  const height = Math.max(SLOT_HEIGHT_PX, differenceInMinutes(endsAt, startsAt) / SLOT_MINUTES * SLOT_HEIGHT_PX - 4);

  return (
    <button
      ref={setNodeRef}
      type="button"
      className="booking-card"
      style={{
        top,
        height,
        backgroundColor: booking.color,
        color: getReadableTextColor(booking.color),
        transform: CSS.Translate.toString(transform),
      }}
      onClick={() => onOpen(booking)}
      {...attributes}
      {...listeners}
    >
      <strong>{displayTitle}</strong>
      <span>{formatTimeValue(startsAt)}–{formatTimeValue(endsAt)}</span>
    </button>
  );
}

function MonthView({
  currentDate,
  bookings,
  canCreate,
  currentUserId,
  onDateSelect,
  onCreate,
  onOpenBooking,
}: {
  currentDate: Date;
  bookings: Booking[];
  canCreate: boolean;
  currentUserId: string;
  onDateSelect: (date: Date) => void;
  onCreate: (date: Date) => void;
  onOpenBooking: (booking: Booking) => void;
}) {
  const days = getCalendarMonthDays(currentDate.getFullYear(), currentDate.getMonth());

  return (
    <section className="month-grid">
      {WEEKDAY_NAMES.map((weekday) => <div key={weekday} className="month-weekday">{weekday}</div>)}
      {days.map((day) => {
        const dayBookings = bookings.filter((booking) => isSameDate(new Date(booking.starts_at), day.date));
        return (
          <div key={day.date.toISOString()} className={`month-cell ${day.isCurrentMonth ? '' : 'muted-cell'}`}>
            <div className="month-cell-header">
              <button type="button" onClick={() => onDateSelect(day.date)} className={day.isToday ? 'today-number' : ''}>
                {day.date.getDate()}
              </button>
              {canCreate && <button type="button" onClick={() => onCreate(day.date)}>+</button>}
            </div>
            {dayBookings.slice(0, 3).map((booking) => (
              <MonthBookingButton
                key={booking.id}
                booking={booking}
                isOwnBooking={booking.directory_user_id === currentUserId}
                onOpenBooking={onOpenBooking}
              />
            ))}
            {dayBookings.length > 3 && <span className="more-bookings">+{dayBookings.length - 3}</span>}
          </div>
        );
      })}
    </section>
  );
}

function MonthBookingButton({
  booking,
  isOwnBooking,
  onOpenBooking,
}: {
  booking: Booking;
  isOwnBooking: boolean;
  onOpenBooking: (booking: Booking) => void;
}) {
  const creatorName = getBookingCreatorName(booking);
  const displayTitle = isOwnBooking ? booking.title : getPrivateBookingDisplayName(creatorName);

  return (
    <button
      type="button"
      className="month-booking"
      style={{ backgroundColor: booking.color, color: getReadableTextColor(booking.color) }}
      onClick={() => onOpenBooking(booking)}
    >
      {formatTimeValue(new Date(booking.starts_at))} {displayTitle}
    </button>
  );
}

function MoveConfirmationModal({
  move,
  onCancel,
  onConfirm,
}: {
  move: PendingBookingMove;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="booking-modal confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="move-confirmation-title">
        <div className="modal-header">
          <h2 id="move-confirmation-title">Подтвердите перенос</h2>
          <button type="button" onClick={onCancel}>×</button>
        </div>

        <p className="confirmation-text">
          Перенести встречу <strong>{move.booking.title}</strong> на{' '}
          <strong>{formatDate(move.startsAt)} {formatTimeValue(move.startsAt)}–{formatTimeValue(move.endsAt)}</strong>?
        </p>

        <div className="modal-actions confirmation-actions">
          <span />
          <button type="button" onClick={onCancel}>Отмена</button>
          <button type="button" className="primary-button" onClick={onConfirm}>Перенести</button>
        </div>
      </section>
    </div>
  );
}

function EditBookingScopeModal({
  onCancel,
  onEditCurrent,
  onEditSeries,
}: {
  onCancel: () => void;
  onEditCurrent: () => void;
  onEditSeries: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="booking-modal confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="edit-booking-scope-title">
        <div className="modal-header">
          <h2 id="edit-booking-scope-title">Редактирование бронирования</h2>
          <button type="button" onClick={onCancel} aria-label="Закрыть">×</button>
        </div>
        <p className="confirmation-text">Это бронирование входит в регулярную серию. Выберите, что нужно изменить.</p>
        <div className="modal-actions confirmation-actions edit-booking-scope-actions">
          <button type="button" className="edit-booking-scope-button edit-current-booking-button" onClick={onEditCurrent}>Редактировать текущее бронирование</button>
          <button type="button" className="primary-button edit-booking-scope-button" onClick={onEditSeries}>Редактировать серию</button>
        </div>
      </section>
    </div>
  );
}

function BookingModal({
  draft,
  isOwnBooking,
  canMutate,
  cannotMutateReason,
  onChange,
  onClose,
  onSave,
  onDelete,
  onDeleteSeries,
}: {
  draft: BookingDraft;
  isOwnBooking: boolean;
  canMutate: boolean;
  cannotMutateReason: string;
  onChange: (draft: BookingDraft) => void;
  onClose: () => void;
  onSave: (draft: BookingDraft) => Promise<string | null>;
  onDelete?: () => void;
  onDeleteSeries?: () => void;
}) {
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [isEndDatePickerOpen, setIsEndDatePickerOpen] = useState(false);
  const [isTitleInvalid, setIsTitleInvalid] = useState(false);
  const [saveError, setSaveError] = useState('');
  const timeOptions = getVisibleTimeSlots();
  const shouldShowTitleField = !draft.id || isOwnBooking;

  function handleTitleChange(value: string) {
    if (value.trim()) {
      setIsTitleInvalid(false);
    }

    setSaveError('');

    onChange({ ...draft, title: value });
  }

  function handleDraftChange(nextDraft: BookingDraft) {
    setSaveError('');
    onChange(nextDraft);
  }

  async function handleSaveClick() {
    if (!draft.title.trim()) {
      setIsTitleInvalid(true);
      setSaveError('');
      return;
    }

    const error = await onSave(draft);

    if (error) {
      setSaveError(error);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="booking-modal" role="dialog" aria-modal="true" aria-labelledby="booking-modal-title">
        <div className="modal-header">
          <h2 id="booking-modal-title">{draft.id ? draft.editEntireSeries ? 'Редактирование серии' : 'Редактирование' : 'Новое бронирование'}</h2>
          <button type="button" onClick={onClose}>×</button>
        </div>

        {draft.id && draft.creatorName && (
          <p className="booking-modal-creator">
            Создатель: <strong>{draft.creatorName}</strong>
          </p>
        )}

        {!canMutate && <p className="warning">{cannotMutateReason}</p>}

        {draft.editEntireSeries && (
          <p className="warning">Изменения даты и времени будут применены ко всей серии с сохранением интервалов между бронированиями.</p>
        )}

        {shouldShowTitleField && (
          <label>
            Название встречи
            <input
              className={isTitleInvalid ? 'input-error-highlight' : ''}
              value={draft.title}
              onChange={(event) => handleTitleChange(event.target.value)}
              placeholder="Например, планирование спринта"
              disabled={!canMutate}
              aria-invalid={isTitleInvalid}
            />
          </label>
        )}

        <label className="date-field">
          Дата начала
          <button type="button" className="date-field-button" onClick={() => setIsDatePickerOpen((value) => !value)} disabled={!canMutate}>
            {formatDate(draft.date)}
          </button>
          {isDatePickerOpen && (
            <DatePickerPopover
              selectedDate={draft.date}
              onSelectDate={(date) => {
                handleDraftChange({ ...draft, date });
                setIsDatePickerOpen(false);
              }}
            />
          )}
        </label>

        <div className="form-row">
          <label>
            Начало
            <select value={draft.startsAtTime} onChange={(event) => handleDraftChange({ ...draft, startsAtTime: event.target.value })} disabled={!canMutate}>
              {timeOptions.map((time) => <option key={time}>{time}</option>)}
            </select>
          </label>
          <label>
            Окончание
            <select value={draft.endsAtTime} onChange={(event) => handleDraftChange({ ...draft, endsAtTime: event.target.value })} disabled={!canMutate}>
              {timeOptions.map((time) => <option key={time}>{time}</option>)}
            </select>
          </label>
        </div>

        {(!draft.id || draft.editEntireSeries) && (
          <div className="recurrence-fields">
            {!draft.id && (
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={draft.isRecurring}
                  onChange={(event) => handleDraftChange({ ...draft, isRecurring: event.target.checked })}
                  disabled={!canMutate}
                />
                <span>Создать регулярное бронирование</span>
              </label>
            )}

            {(draft.isRecurring || draft.editEntireSeries) && (
              <>
                <label className="date-field">
                  Дата окончания
                  <button type="button" className="date-field-button" onClick={() => setIsEndDatePickerOpen((value) => !value)} disabled={!canMutate}>
                    {formatDate(draft.recurrenceEndDate)}
                  </button>
                  {isEndDatePickerOpen && (
                    <DatePickerPopover
                      selectedDate={draft.recurrenceEndDate}
                      onSelectDate={(recurrenceEndDate) => {
                        handleDraftChange({ ...draft, recurrenceEndDate });
                        setIsEndDatePickerOpen(false);
                      }}
                    />
                  )}
                </label>
                {!draft.editEntireSeries && (
                  <label>
                    Повторять
                    <select
                      value={draft.recurrencePattern}
                      onChange={(event) => handleDraftChange({ ...draft, recurrencePattern: event.target.value as RecurrencePattern })}
                      disabled={!canMutate}
                    >
                      <option value="workdays">Каждый рабочий день</option>
                      <option value="weekly">Раз в неделю</option>
                      <option value="biweekly">Раз в две недели</option>
                    </select>
                  </label>
                )}
              </>
            )}
          </div>
        )}

        {saveError && <p className="modal-error" role="alert">{saveError}</p>}

        <div className="color-picker" aria-label="Цвет бронирования">
          {BOOKING_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              className={draft.color === color ? 'selected-color' : ''}
              style={{ backgroundColor: color }}
              onClick={() => handleDraftChange({ ...draft, color })}
              disabled={!canMutate}
              aria-label={`Выбрать цвет ${color}`}
            />
          ))}
        </div>

        <div className="modal-actions">
          {onDelete && <button type="button" className="danger-button" onClick={onDelete} disabled={!canMutate}>Удалить</button>}
          {onDeleteSeries && <button type="button" className="danger-button" onClick={onDeleteSeries} disabled={!canMutate}>Удалить серию</button>}
          <span />
          <button type="button" onClick={onClose}>Отмена</button>
          <button type="button" className="primary-button" onClick={handleSaveClick} disabled={!canMutate}>Сохранить</button>
        </div>
      </section>
    </div>
  );
}

function DatePickerPopover({
  selectedDate,
  initialMode = 'days',
  selectMonthOnClick = false,
  onSelectDate,
  onSelectMonth,
}: {
  selectedDate: Date;
  initialMode?: DatePickerMode;
  selectMonthOnClick?: boolean;
  onSelectDate: (date: Date) => void;
  onSelectMonth?: (year: number, month: number) => void;
}) {
  const [visibleYear, setVisibleYear] = useState(selectedDate.getFullYear());
  const [visibleMonth, setVisibleMonth] = useState(selectedDate.getMonth());
  const [mode, setMode] = useState<DatePickerMode>(initialMode);
  const days = getCalendarMonthDays(visibleYear, visibleMonth);

  function handleMonthClick(month: number) {
    if (selectMonthOnClick) {
      onSelectMonth?.(visibleYear, month);
      return;
    }

    setVisibleMonth(month);
    setMode('days');
  }

  return (
    <div className="date-picker-popover">
      <div className="date-picker-header">
        <button type="button" onClick={() => {
          if (mode === 'days') {
            const previous = new Date(visibleYear, visibleMonth - 1, 1);
            setVisibleYear(previous.getFullYear());
            setVisibleMonth(previous.getMonth());
          } else {
            setVisibleYear((year) => year - 1);
          }
        }}>‹</button>
        <button type="button" className="date-picker-title" onClick={() => setMode(mode === 'days' ? 'months' : 'days')}>
          {mode === 'days' ? `${MONTH_NAMES[visibleMonth]} ${visibleYear}` : visibleYear}
        </button>
        <button type="button" onClick={() => {
          if (mode === 'days') {
            const next = new Date(visibleYear, visibleMonth + 1, 1);
            setVisibleYear(next.getFullYear());
            setVisibleMonth(next.getMonth());
          } else {
            setVisibleYear((year) => year + 1);
          }
        }}>›</button>
      </div>

      {mode === 'days' ? (
        <>
          <div className="date-picker-weekdays">{WEEKDAY_NAMES.map((day) => <span key={day}>{day}</span>)}</div>
          <div className="date-picker-days">
            {days.map((day) => (
              <button
                key={day.date.toISOString()}
                type="button"
                className={[
                  'date-picker-day',
                  !day.isCurrentMonth ? 'is-muted' : '',
                  day.isToday ? 'is-today' : '',
                  isSameDate(day.date, selectedDate) ? 'is-selected' : '',
                ].join(' ')}
                onClick={() => onSelectDate(day.date)}
              >
                {day.date.getDate()}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="date-picker-months">
          {MONTH_NAMES.map((month, index) => (
            <button
              key={month}
              type="button"
              className={`date-picker-month ${index === visibleMonth ? 'is-selected' : ''}`}
              onClick={() => handleMonthClick(index)}
            >
              {month}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function validateDraft(draft: BookingDraft) {
  const startsAt = combineDateAndTime(draft.date, draft.startsAtTime);
  const endsAt = combineDateAndTime(draft.date, draft.endsAtTime);
  if (!draft.title.trim()) {
    return 'Введите название встречи.';
  }
  if (endsAt <= startsAt) {
    return 'Время окончания должно быть позже времени начала.';
  }
  if ((draft.isRecurring || draft.editEntireSeries) && draft.recurrenceEndDate < draft.date) {
    return 'Дата окончания не может быть раньше даты начала.';
  }
  if (!BOOKING_COLORS.includes(draft.color as (typeof BOOKING_COLORS)[number])) {
    return 'Выберите цвет из палитры.';
  }
  return null;
}

function getAuthErrorMessage(error: AuthError) {
  if (error.message.includes('Invalid login credentials')) {
    return 'Неверный email или пароль.';
  }
  if (error.message.includes('Anonymous sign-ins are disabled')) {
    return 'Анонимная регистрация отключена. Включите Anonymous sign-ins в настройках Supabase Auth.';
  }
  return error.message;
}

function getDirectoryLookupErrorMessage(error: { code?: string; message: string }) {
  if (error.code === 'PGRST202' || error.message.includes('find_directory_user')) {
    return 'Функция проверки пользователей ещё не настроена в Supabase. Выполните полный SQL из supabase/schema.sql в SQL Editor и повторите попытку.';
  }
  if (error.code === '42501') {
    return 'Supabase не разрешает проверку пользователей. Выполните полный SQL из supabase/schema.sql, чтобы выдать права функции.';
  }
  return `Не удалось проверить пользователя: ${error.message}`;
}

function getBookingSaveErrorMessage(error: { code?: string; message: string }, isNewRecurringBooking: boolean) {
  if (error.code === '23514' && error.message.includes('recurrence_pattern')) {
    return 'В Supabase не применено обновление для периодичности «Раз в две недели». Выполните актуальный SQL из supabase/schema.sql в SQL Editor.';
  }

  return isNewRecurringBooking
    ? 'Не удалось сохранить серию: нет прав или одно из повторений пересекается с другим бронированием.'
    : 'Не удалось сохранить: нет прав или время пересекается с другим бронированием.';
}

function startOfDay(date: Date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function getRecurringBookingDates(startDate: Date, endDate: Date, pattern: RecurrencePattern) {
  const lastDate = startOfDay(endDate);

  if (pattern === 'weekly' || pattern === 'biweekly') {
    const dates: Date[] = [];
    let currentDate = startOfDay(startDate);
    const intervalDays = pattern === 'biweekly' ? 14 : 7;

    while (currentDate <= lastDate) {
      dates.push(currentDate);
      currentDate = addDays(currentDate, intervalDays);
    }

    return dates;
  }

  const dates: Date[] = [];
  let currentDate = startOfDay(startDate);

  while (currentDate <= lastDate) {
    const dayIndex = getMondayBasedDayIndex(currentDate);

    if (dayIndex < 5) {
      dates.push(currentDate);
    }

    currentDate = addDays(currentDate, 1);
  }

  return dates;
}

function getAdditionalRecurringBookingDates(lastDate: Date, endDate: Date, pattern: RecurrencePattern) {
  return getRecurringBookingDates(lastDate, endDate, pattern)
    .filter((date) => date > startOfDay(lastDate));
}

function inferRecurrencePattern(dates: Date[]): RecurrencePattern {
  if (dates.length < 2) {
    return 'weekly';
  }

  const intervals = dates.slice(1).map((date, index) =>
    Math.round((startOfDay(date).getTime() - startOfDay(dates[index]).getTime()) / 86_400_000),
  );

  if (intervals.every((interval) => interval === 14)) {
    return 'biweekly';
  }

  return intervals.every((interval) => interval === 7) ? 'weekly' : 'workdays';
}

function addMinutes(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60_000);
}

function startOfWeek(date: Date) {
  return addDays(startOfDay(date), -getMondayBasedDayIndex(date));
}

function getMondayBasedDayIndex(date: Date) {
  const day = date.getDay();
  return day === 0 ? 6 : day - 1;
}

function getVisibleDays(date: Date, view: CalendarView) {
  if (view === 'day') {
    return [startOfDay(date)];
  }
  if (view === 'workWeek') {
    const weekStart = startOfWeek(date);
    return Array.from({ length: 5 }, (_, index) => addDays(weekStart, index));
  }
  return [startOfDay(date)];
}

function getTodayButtonLabel(view: CalendarView) {
  if (view === 'month') {
    return 'Текущий месяц';
  }

  if (view === 'workWeek') {
    return 'Текущая неделя';
  }

  return 'Сегодня';
}

function getVisibleRange(date: Date, view: CalendarView) {
  if (view === 'month') {
    const start = new Date(date.getFullYear(), date.getMonth(), 1);
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 1);
    return { start, end };
  }
  const days = getVisibleDays(date, view);
  return { start: days[0], end: addDays(days[days.length - 1], 1) };
}

function addCalendarStep(date: Date, view: CalendarView, direction: number) {
  if (view === 'month') {
    return new Date(date.getFullYear(), date.getMonth() + direction, 1);
  }
  if (view === 'day') {
    return addDays(date, direction);
  }
  return addDays(date, direction * 7);
}

function getVisibleTimeSlots() {
  const slots: string[] = [];
  for (let hour = DAY_START_HOUR; hour < DAY_END_HOUR; hour += 1) {
    slots.push(`${String(hour).padStart(2, '0')}:00`);
    slots.push(`${String(hour).padStart(2, '0')}:30`);
  }
  return slots;
}

function isHourEndSlot(time: string) {
  return time.endsWith(':30');
}

function combineDateAndTime(date: Date, time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  const result = new Date(date);
  result.setHours(hours, minutes, 0, 0);
  return result;
}

function roundToNearestHalfHour(date: Date) {
  const result = new Date(date);
  const minutes = result.getMinutes();
  const roundedMinutes = minutes < 15 ? 0 : minutes < 45 ? 30 : 60;
  result.setMinutes(roundedMinutes, 0, 0);
  return result;
}

function differenceInMinutes(a: Date, b: Date) {
  return Math.round((a.getTime() - b.getTime()) / 60_000);
}

function getMinutesFromGridStart(date: Date) {
  return Math.max(0, date.getHours() * 60 + date.getMinutes() - DAY_START_HOUR * 60);
}

function getCalendarMonthDays(year: number, month: number) {
  const firstDay = new Date(year, month, 1);
  const mondayIndex = getMondayBasedDayIndex(firstDay);
  const gridStart = new Date(year, month, 1 - mondayIndex);

  return Array.from({ length: 42 }, (_, index) => {
    const date = addDays(gridStart, index);
    return {
      date,
      isCurrentMonth: date.getMonth() === month,
      isToday: isSameDate(date, new Date()),
    };
  });
}

function getLocalDateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function isSameDate(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}

function getBookingCreatorName(booking: Booking) {
  const profile = Array.isArray(booking.profiles) ? booking.profiles[0] : booking.profiles;
  return profile?.full_name?.trim() || null;
}

function getPrivateBookingDisplayName(creatorName: string | null) {
  return creatorName || 'Создатель встречи';
}

function hexToRgb(hex: string) {
  const normalized = hex.replace('#', '');
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  };
}

function toLinearChannel(value: number) {
  const channel = value / 255;
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function getReadableTextColor(backgroundColor: string) {
  const { r, g, b } = hexToRgb(backgroundColor);
  const luminance = 0.2126 * toLinearChannel(r) + 0.7152 * toLinearChannel(g) + 0.0722 * toLinearChannel(b);
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;
  return whiteContrast >= blackContrast ? '#FFFFFF' : '#111827';
}

function formatTimeValue(date: Date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
}

function formatDayMonth(date: Date) {
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(date);
}

function formatCalendarTitle(date: Date, view: CalendarView) {
  if (view === 'month') {
    return new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(date);
  }
  if (view === 'day') {
    return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  }
  const days = getVisibleDays(date, view);
  return `${formatDayMonth(days[0])} — ${formatDayMonth(days[days.length - 1])}`;
}

export default App;
