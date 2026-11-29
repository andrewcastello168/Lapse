import {
  addDays,
  eventsFor,
  occurrence,
  todayInZone,
  zonedInstant,
  type CalendarItem,
  type DeliveryPreferences,
} from '../expiration/calendar.ts';
import {
  eventReminders,
  nextEventReminder,
  type EventItem,
  type EventOffset,
} from '../expiration/events.ts';
import { notificationContent } from '../expiration/notification-content.ts';
export type ReminderItem = CalendarItem & {
  item_kind?: string;
  notification_message?: string | null;
  event?: EventItem['event'] | null;
  schedule_revision?: number;
};
export type ReminderRules = {
  mode: string;
  offsets: number[];
  event_offsets?: EventOffset[] | null;
};
export type EventPreferences = DeliveryPreferences & {
  event_timed_offsets_minutes?: number[];
  event_all_day_offsets_days?: number[];
};
export function effectiveEventOffsets(
  item: EventItem,
  pref: EventPreferences,
  rules?: ReminderRules,
): EventOffset[] {
  if (!pref.enabled || rules?.mode === 'DISABLED') return [];
  if (rules?.mode === 'OVERRIDE') return rules.event_offsets ?? [];
  return (
    item.event.all_day
      ? (pref.event_all_day_offsets_days ?? [0])
      : (pref.event_timed_offsets_minutes ?? [15])
  ).map((value) => ({ unit: item.event.all_day ? 'DAY' : 'MINUTE', value }));
}
export function localReminderPlan(
  item: ReminderItem,
  pref: EventPreferences,
  rules?: ReminderRules,
  now = Date.now(),
) {
  if (!pref.enabled || rules?.mode === 'DISABLED') return [];
  if (item.item_kind === 'EVENT')
    return eventReminders(
      item as EventItem,
      effectiveEventOffsets(item as EventItem, pref, rules),
      now + 1,
      now + 366 * 86400000,
      'local',
      60,
    )
      .map((p) => ({
        ...p,
        itemId: item.id,
        itemName: item.item_name,
        occurrenceDate: p.occurrence.startDate,
        offset: p.offset.value,
      }))
      .slice(0, 60);
  const offsets = rules?.mode === 'OVERRIDE' ? rules.offsets : pref.offsets;
  const from = todayInZone(pref.timezone, new Date(now));
  return eventsFor(
    [item],
    from,
    occurrence(from, { years: 1, months: 0, days: 0 }, 1),
    pref.timezone,
  )
    .flatMap((e) =>
      offsets.map((offset) => ({
        id: `${item.user_id}:${item.id}:${e.occurrenceDate}:${offset}`,
        itemId: item.id,
        itemName: item.item_name,
        occurrenceDate: e.occurrenceDate,
        offset,
        scheduledAt: zonedInstant(
          addDays(e.occurrenceDate, -offset),
          pref.hour,
          pref.timezone,
        ),
        ...notificationContent(item, e.occurrenceDate, offset, 'local'),
      })),
    )
    .filter((p) => Date.parse(p.scheduledAt) > now);
}
export function nextDue(
  item: EventItem,
  pref: EventPreferences,
  rules?: ReminderRules,
  after = Date.now(),
) {
  const offsets = effectiveEventOffsets(item, pref, rules);
  return offsets.length ? nextEventReminder(item, offsets, after) : null;
}
