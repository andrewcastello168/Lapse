// One event domain implementation shared by NestJS and Supabase Edge.
import { Temporal } from '@js-temporal/polyfill';
import {
  addDays,
  CalendarError,
  firstIndex,
  intervalOf,
  occurrence,
  parseDate,
  todayInZone,
  timezone,
  type CalendarItem,
} from './calendar.ts';
import {
  notificationContent,
  notificationDate,
  plainText,
} from './notification-content.ts';

export type EventDetails = {
  start_date: string;
  start_time: string | null;
  timezone: string;
  all_day: boolean;
  duration_seconds: number | null;
  duration_days: number | null;
  all_day_reminder_time: string | null;
  fold_policy: 'EARLIER' | 'LATER';
  location: string | null;
  meeting_url: string | null;
};
export type EventItem = CalendarItem & {
  item_kind: 'EVENT';
  event: EventDetails;
  schedule_revision: number;
  notification_message?: string | null;
};
export type EventInput = {
  startDate: string;
  startTime?: string | null;
  endDate?: string | null;
  endTime?: string | null;
  allDay: boolean;
  timezone: string;
  reminderTime?: string | null;
  foldPolicy?: 'EARLIER' | 'LATER';
  location?: string | null;
  meetingUrl?: string | null;
};
export type EventOffset = { unit: 'MINUTE' | 'DAY'; value: number };
export type EventOccurrence = {
  index: number;
  occurrenceKey: string;
  startDate: string;
  endDate: string;
  startsAt: string;
  endsAt: string | null;
  status: 'UPCOMING' | 'ONGOING' | 'ENDED';
};
const iso = (value: Temporal.ZonedDateTime) =>
  value.toInstant().toString({ smallestUnit: 'millisecond' });
const clock = (value: string) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value))
    throw new CalendarError('Choose a valid time (HH:mm)');
  return value.slice(0, 5);
};

export function eventInstant(
  date: string,
  time: string,
  zone: string,
  fold: 'EARLIER' | 'LATER' = 'EARLIER',
  initial = false,
): string | null {
  parseDate(date);
  timezone(zone);
  const wall = Temporal.PlainDateTime.from(`${date}T${clock(time)}`);
  const early = wall.toZonedDateTime(zone, { disambiguation: 'earlier' });
  const late = wall.toZonedDateTime(zone, { disambiguation: 'later' });
  const valid =
    early.toPlainDateTime().equals(wall) || late.toPlainDateTime().equals(wall);
  if (!valid && initial)
    throw new CalendarError(
      'This local time does not exist because the clocks change. Choose another time.',
    );
  // A completely skipped date contributes no occurrence. Other gaps shift forward.
  if (!valid && late.toPlainDate().toString() !== date) return null;
  return iso(valid ? (fold === 'LATER' ? late : early) : late);
}

export function eventDetails(input: EventInput): EventDetails {
  parseDate(input.startDate);
  timezone(input.timezone);
  if (input.startDate < '0001-01-01')
    throw new CalendarError('Choose a date in years 0001–9999');
  if (typeof input.allDay !== 'boolean')
    throw new CalendarError('Choose whether this is an all-day event');
  const fold = input.foldPolicy ?? 'EARLIER';
  if (!['EARLIER', 'LATER'].includes(fold))
    throw new CalendarError('Choose a valid clock-change preference');
  const location = plainText(input.location, 255);
  const meetingUrl = plainText(input.meetingUrl, 2048);
  if (meetingUrl) {
    let url: URL;
    try {
      url = new URL(meetingUrl);
    } catch {
      throw new CalendarError('Enter a valid HTTPS meeting URL');
    }
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new CalendarError(
        'Use an HTTPS meeting URL without embedded credentials',
      );
  }
  let durationSeconds: number | null = null,
    durationDays: number | null = null;
  if (input.allDay) {
    if (input.startTime || input.endTime)
      throw new CalendarError(
        'All-day events do not have a start or end clock',
      );
    if (input.endDate) parseDate(input.endDate);
    // The API's all-day endDate is inclusive, matching the consumer form.
    durationDays = input.endDate
      ? Temporal.PlainDate.from(input.startDate).until(
          Temporal.PlainDate.from(input.endDate),
        ).days + 1
      : 1;
    if (durationDays < 1 || durationDays > 366)
      throw new CalendarError('Use an all-day span of 1–366 days');
    if (!eventInstant(input.startDate, '00:00', input.timezone, fold))
      throw new CalendarError('Choose an existing calendar date');
    // Validate that the exclusive end stays inside the supported calendar range.
    parseDate(addDays(input.startDate, durationDays));
  } else {
    if (!input.startTime) throw new CalendarError('Choose a start time');
    const start = eventInstant(
      input.startDate,
      input.startTime,
      input.timezone,
      fold,
      true,
    );
    if (!start) throw new CalendarError('Choose an existing calendar date');
    if (!!input.endDate !== !!input.endTime)
      throw new CalendarError(
        'Choose both an end date and end time, or leave both empty',
      );
    if (input.endDate && input.endTime) {
      const end = eventInstant(
        input.endDate,
        input.endTime,
        input.timezone,
        fold,
        true,
      );
      durationSeconds = (Date.parse(end!) - Date.parse(start)) / 1000;
      if (durationSeconds <= 0 || durationSeconds > 366 * 86400)
        throw new CalendarError('End must be after start, within 366 days');
    }
  }
  return {
    start_date: input.startDate,
    start_time: input.allDay ? null : clock(input.startTime!),
    timezone: input.timezone,
    all_day: input.allDay,
    duration_seconds: durationSeconds,
    duration_days: durationDays,
    all_day_reminder_time: input.allDay
      ? clock(input.reminderTime ?? '09:00')
      : null,
    fold_policy: fold,
    location,
    meeting_url: meetingUrl,
  };
}

export function eventOccurrence(
  item: EventItem,
  index: number,
  now = Date.now(),
): EventOccurrence | null {
  if (index < 0 || (item.expiry_type === 'ONCE' && index !== 0)) return null;
  const e = item.event;
  let date: string;
  try {
    date =
      item.expiry_type === 'ONCE'
        ? e.start_date
        : occurrence(e.start_date, intervalOf(item), index);
  } catch {
    return null;
  }
  const start = eventInstant(
    date,
    e.all_day ? '00:00' : e.start_time!,
    e.timezone,
    e.fold_policy,
  );
  if (!start) return null;
  const end = e.all_day
    ? iso(
        Temporal.PlainDate.from(
          addDays(date, e.duration_days!),
        ).toZonedDateTime({ timeZone: e.timezone, plainTime: '00:00' }),
      )
    : e.duration_seconds == null
      ? null
      : new Date(Date.parse(start) + e.duration_seconds * 1000).toISOString();
  const endDate = e.all_day
    ? addDays(date, e.duration_days! - 1)
    : end
      ? todayInZone(e.timezone, new Date(end))
      : date;
  return {
    index,
    occurrenceKey: `${item.schedule_revision}:${index}`,
    startDate: date,
    endDate,
    startsAt: start,
    endsAt: end,
    status:
      now < Date.parse(start)
        ? 'UPCOMING'
        : end && now < Date.parse(end)
          ? 'ONGOING'
          : 'ENDED',
  };
}

function startingIndex(item: EventItem, from: string) {
  return item.expiry_type === 'ONCE'
    ? 0
    : firstIndex(item.event.start_date, intervalOf(item), from);
}
function* iterateEventOccurrences(
  item: EventItem,
  from: string,
  to: string,
  now = Date.now(),
  overlap = true,
) {
  parseDate(from);
  parseDate(to);
  const lookback = !overlap
    ? 0
    : item.event.all_day
      ? item.event.duration_days!
      : Math.ceil((item.event.duration_seconds ?? 0) / 86400) + 1;
  let inspected = 0;
  for (let n = startingIndex(item, addDays(from, -lookback)); ; n++) {
    if (++inspected > 10000)
      throw new CalendarError('Choose a shorter event range');
    const row = eventOccurrence(item, n, now);
    if (!row) {
      if (item.expiry_type === 'ONCE') break;
      try {
        if (occurrence(item.event.start_date, intervalOf(item), n) > to) break;
      } catch {
        break;
      }
      continue;
    }
    if (row.startDate > to) break;
    if (row.endDate >= from) yield row;
    if (item.expiry_type === 'ONCE') break;
  }
}
export function eventOccurrences(
  item: EventItem,
  from: string,
  to: string,
  now = Date.now(),
  overlap = true,
) {
  return Array.from(iterateEventOccurrences(item, from, to, now, overlap));
}

export function eventTimeline(
  item: EventItem,
  from: string,
  to: string,
  zone: string,
) {
  return eventOccurrences(item, addDays(from, -2), addDays(to, 2))
    .map((event) => ({
      event,
      date: item.event.all_day
        ? event.startDate
        : todayInZone(zone, new Date(event.startsAt)),
      end: item.event.all_day
        ? event.endDate
        : todayInZone(
            zone,
            new Date(
              Date.parse(event.endsAt ?? event.startsAt) -
                (event.endsAt ? 1 : 0),
            ),
          ),
    }))
    .filter(({ date, end }) => date <= to && end >= from);
}

export function eventSummary(item: EventItem, now = Date.now()) {
  const today = todayInZone(item.event.timezone, new Date(now));
  const current = eventOccurrences(item, today, today, now).filter(
    (r) => r.status === 'ONGOING',
  );
  let next: EventOccurrence | null = null;
  // No walking from the original anchor, including schedules decades in the past.
  for (
    let n = startingIndex(item, today), checks = 0;
    checks < 4;
    n++, checks++
  ) {
    const row = eventOccurrence(item, n, now);
    if (row && Date.parse(row.startsAt) > now) {
      next = row;
      break;
    }
    if (item.expiry_type === 'ONCE') break;
  }
  const original =
    item.expiry_type === 'ONCE' ? eventOccurrence(item, 0, now) : null;
  return {
    event_status: current.length ? 'ONGOING' : next ? 'UPCOMING' : 'ENDED',
    current_occurrences: current,
    next_occurrence: next,
    original_occurrence: original,
  };
}

export function validateEventOffsets(values: EventOffset[], allDay: boolean) {
  const unit = allDay ? 'DAY' : 'MINUTE',
    max = allDay ? 365 : 525600;
  if (
    !Array.isArray(values) ||
    !values.length ||
    values.length > 10 ||
    values.some(
      (o) =>
        !o ||
        Object.keys(o).length !== 2 ||
        o.unit !== unit ||
        !Number.isInteger(o.value) ||
        o.value < 0 ||
        o.value > max,
    ) ||
    new Set(values.map((o) => `${o.unit}:${o.value}`)).size !== values.length
  )
    throw new CalendarError(
      `Choose 1–10 unique ${allDay ? 'day' : 'minute'} offsets between 0 and ${max}`,
    );
  return values;
}

export function eventReminderKey(
  item: EventItem,
  row: EventOccurrence,
  offset: EventOffset,
) {
  return `evt:${item.user_id}:${item.id}:${item.schedule_revision}:${row.index}:${offset.unit}:${offset.value}`;
}

export function eventReminders(
  item: EventItem,
  offsets: EventOffset[],
  fromMs: number,
  toMs: number,
  transport: 'local' | 'remote' = 'remote',
  perOffsetLimit = Infinity,
) {
  if (!offsets.length) return [];
  validateEventOffsets(offsets, item.event.all_day);
  const plans: {
    id: string;
    index: number;
    offset: EventOffset;
    scheduledAt: string;
    expiresAt: string;
    occurrence: EventOccurrence;
    title: string;
    body: string;
  }[] = [];
  for (const offset of offsets) {
    // Search only the occurrence range implied by this offset; no year of materialization.
    const shift =
      offset.unit === 'MINUTE' ? offset.value * 60000 : offset.value * 86400000;
    const localFrom = todayInZone(
      item.event.timezone,
      new Date(fromMs + shift - 2 * 86400000),
    );
    const localTo = todayInZone(
      item.event.timezone,
      new Date(toMs + shift + 2 * 86400000),
    );
    let selected = 0;
    for (const row of iterateEventOccurrences(
      item,
      localFrom,
      localTo,
      fromMs,
      false,
    )) {
      const scheduledAt =
        offset.unit === 'MINUTE'
          ? new Date(Date.parse(row.startsAt) - shift).toISOString()
          : eventInstant(
              addDays(row.startDate, -offset.value),
              item.event.all_day_reminder_time!,
              item.event.timezone,
              item.event.fold_policy,
            );
      if (
        !scheduledAt ||
        Date.parse(scheduledAt) < fromMs ||
        Date.parse(scheduledAt) > toMs
      )
        continue;
      const expires = item.event.all_day
        ? Math.min(Date.parse(row.endsAt!), Date.parse(scheduledAt) + 86400000)
        : Math.min(
            row.endsAt ? Date.parse(row.endsAt) : Infinity,
            Date.parse(scheduledAt) + 10 * 60000,
          );
      if (expires < fromMs) continue;
      const label = `${notificationDate(row.startDate)} · ${item.event.all_day ? 'All day' : item.event.start_time!.slice(0, 5)}`;
      plans.push({
        id: eventReminderKey(item, row, offset),
        index: row.index,
        offset,
        scheduledAt,
        expiresAt: new Date(expires).toISOString(),
        occurrence: row,
        ...notificationContent(item, label, offset.value, transport, true),
      });
      if (++selected >= perOffsetLimit) break;
    }
  }
  return plans.sort(
    (a, b) =>
      a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id),
  );
}

export function nextEventReminder(
  item: EventItem,
  offsets: EventOffset[],
  after: number,
) {
  let best: string | null = null;
  // One next occurrence per rule, not an expanded future horizon.
  for (const offset of validateEventOffsets(offsets, item.event.all_day)) {
    const shift =
      offset.unit === 'MINUTE' ? offset.value * 60000 : offset.value * 86400000;
    const date = todayInZone(
      item.event.timezone,
      new Date(after + shift - 2 * 86400000),
    );
    for (
      let n = startingIndex(item, date), checks = 0;
      checks < 8;
      n++, checks++
    ) {
      const row = eventOccurrence(item, n, after);
      if (!row) {
        if (item.expiry_type === 'ONCE') break;
        continue;
      }
      const due =
        offset.unit === 'MINUTE'
          ? new Date(Date.parse(row.startsAt) - shift).toISOString()
          : eventInstant(
              addDays(row.startDate, -offset.value),
              item.event.all_day_reminder_time!,
              item.event.timezone,
              item.event.fold_policy,
            );
      if (due && Date.parse(due) > after) {
        if (!best || due < best) best = due;
        break;
      }
      if (item.expiry_type === 'ONCE') break;
    }
  }
  return best;
}
