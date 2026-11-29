import { CalendarError } from './calendar.ts';

const noticeDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
export function notificationDate(date: string) {
  return noticeDate.format(new Date(`${date}T00:00:00Z`));
}

export function plainText(
  value: string | null | undefined,
  limit: number,
  bytes?: number,
): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') throw new CalendarError('Enter plain text');
  const text = value.replace(/\r\n?/g, '\n').trim();
  // Deliberately reject PostgreSQL-incompatible and invisible control characters.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))
    throw new CalendarError('Remove unsupported control characters');
  if (
    Array.from(text).length > limit ||
    (bytes !== undefined && new TextEncoder().encode(text).length > bytes)
  )
    throw new CalendarError(`Use at most ${limit} characters`);
  return text || null;
}

export function notificationContent(
  item: { item_name: string; notification_message?: string | null },
  occurrence: string,
  offset: number,
  transport: 'local' | 'remote',
  event = false,
) {
  const title = event
    ? item.item_name
    : item.item_name +
      (transport === 'local' || offset !== 0
        ? ' is coming up'
        : ' is due today');
  const body =
    plainText(item.notification_message, 300, 1200) ??
    (event
      ? occurrence
      : `Due ${notificationDate(occurrence)}` +
        (transport !== 'local'
          ? ''
          : offset === 0
            ? ' · Today'
            : ` · ${offset} ${offset === 1 ? 'day' : 'days'} to go`));
  // Deliberately select these fields. Private notes/location/URLs never enter a push.
  return { title, body };
}
