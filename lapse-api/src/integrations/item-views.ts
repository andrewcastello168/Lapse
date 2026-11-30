import type { Knex } from 'knex';
import { derived, nextOccurrence } from '../expiration/calendar.js';
import {
  eventOccurrence,
  eventSummary,
  type EventDetails,
  type EventItem,
} from '../expiration/events.js';
import type { UserItemRow } from '../expiration/models.js';
import { hash } from './config.js';

export type ItemKind = 'EXPIRATION' | 'EVENT';
export type ItemRow = UserItemRow & {
  item_kind: ItemKind;
  category_name: string | null;
  event?: EventDetails | null;
  reminder_times?: number[] | null;
};

export function ownedItems(db: Knex, owner: string, expanded: boolean) {
  const query = db<ItemRow>('user_items as i')
    .leftJoin('master_categories as c', 'c.id', 'i.mc_id')
    .where('i.user_id', owner)
    .select<ItemRow[]>(
      'i.id',
      'i.user_id',
      'i.item_kind',
      'i.item_name',
      'i.mc_id',
      'i.expiry_type',
      'i.expiry_date',
      'i.recurrence_years',
      'i.recurrence_months',
      'i.recurrence_days',
      'i.renewal_mode',
      'i.renewed_through',
      'i.updated_at',
      'i.version',
      'i.schedule_revision',
      { category_name: 'c.name' },
    );
  if (!expanded) return query.where('i.item_kind', 'EXPIRATION');
  return query
    .leftJoin('user_item_events as e', 'e.item_id', 'i.id')
    .leftJoin('notification_item_preferences as p', (join) =>
      join.on('p.item_id', 'i.id').andOn('p.user_id', 'i.user_id'),
    )
    .select<ItemRow[]>(
      'i.mi_id',
      'i.notes',
      'i.notification_message',
      db.raw(`
      case when e.item_id is not null then to_jsonb(e) - 'item_id' - 'item_kind' end as event,
      case
        when p.mode = 'DISABLED' then '[]'::jsonb
        when p.mode = 'OVERRIDE' and i.item_kind = 'EXPIRATION' then p.offsets
        when p.mode = 'OVERRIDE' then
          (select jsonb_agg((offset_item->>'value')::int order by (offset_item->>'value')::int)
           from jsonb_array_elements(p.event_offsets) as offset_item)
        else null
      end as reminder_times
    `),
    );
}

export function reminderTimes(row: ItemRow) {
  return row.reminder_times?.slice().sort((a, b) => a - b) ?? null;
}

export function itemVersion(row: ItemRow, expanded: boolean) {
  const fields: unknown[] = [
    row.id,
    row.item_name,
    row.mc_id,
    row.expiry_type,
    row.expiry_date,
    row.renewal_mode,
    row.recurrence_years,
    row.recurrence_months,
    row.recurrence_days,
    row.renewed_through,
    row.updated_at,
    row.version,
    row.schedule_revision,
  ];
  if (expanded)
    fields.push(
      row.item_kind,
      row.notes,
      row.notification_message,
      reminderTimes(row),
      row.event,
    );
  return hash(JSON.stringify(fields));
}

export function asEvent(row: ItemRow): EventItem {
  if (row.item_kind !== 'EVENT' || !row.event)
    throw new Error('Event detail missing');
  return {
    ...row,
    item_kind: 'EVENT',
    event: row.event,
    schedule_revision: row.schedule_revision ?? 1,
  };
}

export function formatItem(
  row: ItemRow,
  zone: string,
  expanded: boolean,
  from?: string,
) {
  const base = {
    id: row.id,
    name: row.item_name,
    categoryId: row.mc_id,
    category: row.category_name,
    version: itemVersion(row, expanded),
  };
  const options = {
    itemKind: row.item_kind,
    masterItemId: row.mi_id == null ? null : Number(row.mi_id),
    recurrenceYears: row.recurrence_years,
    recurrenceMonths: row.recurrence_months,
    recurrenceDays: row.recurrence_days,
    notes: row.notes ?? null,
    notificationMessage: row.notification_message ?? null,
    reminderTimes: reminderTimes(row),
  };
  if (row.item_kind === 'EVENT') {
    const item = asEvent(row);
    const schedule = item.event;
    const state = eventSummary(item);
    return {
      ...base,
      ...options,
      itemKind: 'EVENT' as const,
      repeatMode: row.expiry_type,
      event: {
        startDate: schedule.start_date,
        startTime: schedule.start_time?.slice(0, 5) ?? null,
        allDay: schedule.all_day,
        timezone: schedule.timezone,
        reminderTime: schedule.all_day_reminder_time?.slice(0, 5) ?? null,
        foldPolicy: schedule.fold_policy,
        location: schedule.location,
        meetingUrl: schedule.meeting_url,
        durationSeconds: schedule.duration_seconds,
        durationDays: schedule.duration_days,
      },
      eventStatus: state.event_status,
      currentOccurrences: state.current_occurrences,
      nextOccurrence: state.next_occurrence,
      anchorOccurrence: eventOccurrence(item, 0),
    };
  }
  const state = derived(row, zone);
  const automatic =
    row.expiry_type === 'RECURRING' && row.renewal_mode !== 'MANUAL';
  const legacy = {
    ...base,
    expiryType: row.expiry_type,
    effectiveExpiryDate:
      from && automatic
        ? nextOccurrence(row, from)
        : state.effective_expiry_date,
    renewalMode: row.renewal_mode ?? null,
    canRenew: state.can_renew,
  };
  return expanded
    ? {
        ...legacy,
        ...options,
        itemKind: 'EXPIRATION' as const,
        expiryDate: row.expiry_date,
        renewedThrough: row.renewed_through,
        expirationStatus: state.expiration_status,
      }
    : legacy;
}
