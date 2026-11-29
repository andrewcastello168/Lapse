import { describe, it, expect } from 'vitest';
import {
  eventDetails,
  eventInstant,
  eventOccurrence,
  eventOccurrences,
  eventSummary,
  eventReminders,
  nextEventReminder,
  validateEventOffsets,
  type EventInput,
  type EventItem,
} from './events.js';
import { plainText, notificationContent } from './notification-content.js';
import { localReminderPlan } from '../notifications/item-reminder-plan.js';
const build = (input: Partial<EventInput> = {}, repeats = true): EventItem => ({
  id: 'item',
  user_id: 'owner',
  mi_id: null,
  mc_id: 3,
  item_name: 'Meeting',
  item_kind: 'EVENT',
  expiry_type: repeats ? 'RECURRING' : 'ONCE',
  expiry_date: null,
  recurrence_years: 0,
  recurrence_months: 0,
  recurrence_days: 7,
  schedule_revision: 1,
  event: eventDetails({
    startDate: '2025-02-03',
    startTime: '09:00',
    endDate: '2025-02-03',
    endTime: '10:00',
    timezone: 'Asia/Jakarta',
    allDay: false,
    ...input,
  }),
});
describe('anchored event schedules', () => {
  it('finds current and next weekly occurrences years after the immutable anchor', () => {
    const item = build(),
      copy = structuredClone(item),
      now = Date.parse('2027-02-01T02:30:00Z');
    const summary = eventSummary(item, now);
    expect(summary.event_status).toBe('ONGOING');
    expect(summary.current_occurrences[0].startsAt).toBe(
      '2027-02-01T02:00:00.000Z',
    );
    expect(summary.next_occurrence?.startDate).toBe('2027-02-08');
    expect(item).toEqual(copy);
  });
  it('once-only events end and never produce another occurrence', () => {
    const item = build({}, false),
      summary = eventSummary(item, Date.parse('2027-01-01T00:00:00Z'));
    expect(summary.event_status).toBe('ENDED');
    expect(summary.next_occurrence).toBeNull();
    expect(eventOccurrences(item, '2027-01-01', '2027-12-31')).toEqual([]);
    expect(
      nextEventReminder(
        item,
        [{ unit: 'MINUTE', value: 15 }],
        Date.parse('2027-01-01'),
      ),
    ).toBeNull();
  });
  it('treats omitted end as a point event at the exact boundary', () => {
    const item = build({ endDate: null, endTime: null }, false),
      at = Date.parse('2025-02-03T02:00:00Z');
    expect(eventSummary(item, at - 1).event_status).toBe('UPCOMING');
    expect(eventSummary(item, at).event_status).toBe('ENDED');
  });
  it('preserves month-end and leap-day anchors', () => {
    const item = build({ startDate: '2024-01-31', endDate: '2024-01-31' });
    item.recurrence_days = 0;
    item.recurrence_months = 1;
    expect(eventOccurrence(item, 1)?.startDate).toBe('2024-02-29');
    expect(eventOccurrence(item, 2)?.startDate).toBe('2024-03-31');
    item.event.start_date = '2024-02-29';
    item.recurrence_months = 0;
    item.recurrence_years = 1;
    expect(eventOccurrence(item, 1)?.startDate).toBe('2025-02-28');
    expect(eventOccurrence(item, 4)?.startDate).toBe('2028-02-29');
  });
  it('rejects nonexistent initial clocks and handles ambiguous clocks explicitly', () => {
    expect(() =>
      eventDetails({
        startDate: '2026-03-08',
        startTime: '02:30',
        timezone: 'America/New_York',
        allDay: false,
      }),
    ).toThrow('does not exist');
    expect(
      eventInstant('2026-11-01', '01:30', 'America/New_York', 'EARLIER'),
    ).toBe('2026-11-01T05:30:00.000Z');
    expect(
      eventInstant('2026-11-01', '01:30', 'America/New_York', 'LATER'),
    ).toBe('2026-11-01T06:30:00.000Z');
  });
  it('shifts future gaps forward while preserving elapsed duration', () => {
    const item = build({
      startDate: '2026-03-01',
      startTime: '02:30',
      endDate: '2026-03-01',
      endTime: '03:30',
      timezone: 'America/New_York',
    });
    const row = eventOccurrence(item, 1)!;
    expect(row.startsAt).toBe('2026-03-08T07:30:00.000Z');
    expect(Date.parse(row.endsAt!) - Date.parse(row.startsAt)).toBe(3600000);
  });
  it('supports non-hour DST transitions and fractional timezone offsets', () => {
    expect(eventInstant('2026-10-04', '02:15', 'Australia/Lord_Howe')).toBe(
      '2026-10-03T15:45:00.000Z',
    );
    expect(eventInstant('2026-01-01', '09:00', 'Asia/Kathmandu')).toBe(
      '2026-01-01T03:15:00.000Z',
    );
  });
  it('skips a deleted civil day without shifting the anchor', () => {
    const item = build({
      startDate: '2011-12-29',
      startTime: '09:00',
      endDate: null,
      endTime: null,
      timezone: 'Pacific/Apia',
    });
    item.recurrence_days = 1;
    expect(eventOccurrence(item, 1)).toBeNull();
    expect(
      eventOccurrences(item, '2011-12-29', '2011-12-31').map(
        (r) => r.startDate,
      ),
    ).toEqual(['2011-12-29', '2011-12-31']);
  });
  it('uses civil all-day spans through the spring change', () => {
    const item = build(
      {
        startDate: '2026-03-08',
        startTime: null,
        endDate: null,
        endTime: null,
        timezone: 'America/New_York',
        allDay: true,
      },
      false,
    );
    const row = eventOccurrence(item, 0)!;
    expect(item.event.duration_days).toBe(1);
    expect(Date.parse(row.endsAt!) - Date.parse(row.startsAt)).toBe(
      23 * 3600000,
    );
  });
  it('returns all overlapping current occurrences', () => {
    const item = build({
      startDate: '2026-01-01',
      endDate: '2026-01-03',
      allDay: true,
      startTime: null,
      endTime: null,
    });
    item.recurrence_days = 1;
    expect(
      eventSummary(item, Date.parse('2026-01-10T03:00:00Z'))
        .current_occurrences,
    ).toHaveLength(3);
  });
  it('rejects reversed, incomplete, excessive durations and unsafe URLs', () => {
    expect(() => build({ endTime: null })).toThrow('both');
    expect(() => build({ endTime: '08:00' })).toThrow('after start');
    expect(() => build({ meetingUrl: 'javascript:alert(1)' })).toThrow('HTTPS');
    expect(() =>
      build({ meetingUrl: 'https://user:pass@example.test' }),
    ).toThrow('credentials');
    expect(() => build({ timezone: 'Invalid/Zone' })).toThrow();
    expect(() =>
      build({
        allDay: true,
        startTime: null,
        endTime: null,
        endDate: '2027-02-04',
      }),
    ).toThrow('366');
  });
});
describe('event reminder plans and private content', () => {
  it('calculates minute offsets with matching local and remote custom messages', () => {
    const item = build({}, false);
    item.notification_message = 'Bring your documents';
    const start = Date.parse('2025-02-03T02:00:00Z'),
      offsets = [
        { unit: 'MINUTE' as const, value: 30 },
        { unit: 'MINUTE' as const, value: 5 },
      ];
    const remote = eventReminders(item, offsets, start - 3600000, start),
      local = eventReminders(item, offsets, start - 3600000, start, 'local');
    expect(remote.map((r) => r.scheduledAt)).toEqual([
      '2025-02-03T01:30:00.000Z',
      '2025-02-03T01:55:00.000Z',
    ]);
    expect(local).toEqual(remote);
    expect(remote[0].body).toBe('Bring your documents');
    expect(nextEventReminder(item, offsets, start - 3600000)).toBe(
      remote[0].scheduledAt,
    );
  });
  it('uses all-day reminder clock in the event zone, ignoring account delivery hour', () => {
    const item = build(
      {
        allDay: true,
        startTime: null,
        endTime: null,
        endDate: null,
        reminderTime: '09:30',
      },
      false,
    );
    const plans = eventReminders(
      item,
      [{ unit: 'DAY', value: 1 }],
      Date.parse('2025-02-01'),
      Date.parse('2025-02-03'),
    );
    expect(plans[0].scheduledAt).toBe('2025-02-02T02:30:00.000Z');
  });
  it('subtracts minute and hour reminders from the actual event start', () => {
    const item = build(
      { startTime: '21:05', endDate: null, endTime: null },
      false,
    );
    const plans = eventReminders(
      item,
      [
        { unit: 'MINUTE', value: 5 },
        { unit: 'MINUTE', value: 60 },
      ],
      Date.parse('2025-02-03T13:00:00Z'),
      Date.parse('2025-02-03T14:05:00Z'),
    );
    expect(plans.map(({ scheduledAt }) => scheduledAt)).toEqual([
      '2025-02-03T13:05:00.000Z',
      '2025-02-03T14:00:00.000Z',
    ]);
  });
  it('bounds catch-up instead of sending stale minute reminders', () => {
    const item = build({}, false),
      start = Date.parse('2025-02-03T02:00:00Z');
    const p = eventReminders(
      item,
      [{ unit: 'MINUTE', value: 30 }],
      start - 3600000,
      start,
    )[0];
    expect(p.expiresAt).toBe('2025-02-03T01:40:00.000Z');
  });
  it('validates offset units, count, range and uniqueness', () => {
    expect(() =>
      validateEventOffsets([{ unit: 'DAY', value: 1 }], false),
    ).toThrow();
    expect(() =>
      validateEventOffsets([{ unit: 'MINUTE', value: -1 }], false),
    ).toThrow();
    expect(() =>
      validateEventOffsets(
        [
          { unit: 'MINUTE', value: 5 },
          { unit: 'MINUTE', value: 5 },
        ],
        false,
      ),
    ).toThrow();
  });
  it('never includes notes in a notification and enforces UTF-8 limits', () => {
    const item = {
      item_name: 'Passport',
      notes: 'PRIVATE',
      notification_message: null,
    };
    expect(
      JSON.stringify(notificationContent(item, '2027-01-01', 0, 'remote')),
    ).not.toContain('PRIVATE');
    expect(plainText(' \r\n A\r\nB ', 4000)).toBe('A\nB');
    expect(plainText('  ', 4000)).toBeNull();
    expect(() => plainText('x'.repeat(301), 300, 1200)).toThrow();
    expect(() => plainText('bad\u0000text', 4000)).toThrow();
  });
  it('honors item overrides even when account offsets do not contain them', () => {
    const item = {
      id: 'i',
      user_id: 'u',
      mi_id: null,
      mc_id: 3,
      item_name: 'Passport',
      expiry_type: 'ONCE' as const,
      expiry_date: '2027-01-10',
      notification_message: 'Custom',
    };
    const pref = { enabled: true, offsets: [7], hour: 9, timezone: 'UTC' };
    const now = Date.parse('2027-01-01');
    expect(
      localReminderPlan(item, pref, { mode: 'DISABLED', offsets: [] }, now),
    ).toEqual([]);
    const plan = localReminderPlan(
      item,
      pref,
      { mode: 'OVERRIDE', offsets: [1, 0] },
      now,
    );
    expect(plan.map((p) => p.offset)).toEqual([1, 0]);
    expect(plan.every((p) => p.body === 'Custom')).toBe(true);
  });
});
