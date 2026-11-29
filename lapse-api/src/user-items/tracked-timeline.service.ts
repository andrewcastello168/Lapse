import {
  Inject,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE } from '../database/database.js';
import { TrackedItemsService } from './tracked-items.service.js';
import { TimelineService } from '../timeline/timeline.service.js';
import {
  QueryTimelineDto,
  ReminderQueryDto,
} from '../timeline/query-timeline.dto.js';
import { addDays, eventsFor, todayInZone } from '../expiration/calendar.js';
import {
  eventOccurrences,
  validateEventOffsets,
  type EventOffset,
} from '../expiration/events.js';
import { withImages } from '../catalog-images.js';
import {
  localReminderPlan,
  type EventPreferences,
  type ReminderRules,
} from '../notifications/item-reminder-plan.js';
@Injectable()
export class TrackedTimelineService {
  constructor(
    @Inject(DATABASE) private readonly db: Knex,
    private readonly items: TrackedItemsService,
    private readonly legacy: TimelineService,
  ) {}
  async catalog(kind: 'EVENT' | 'EXPIRATION', categoryId?: number) {
    if (!['EVENT', 'EXPIRATION'].includes(kind))
      throw new BadRequestException('Choose an item type');
    if (categoryId !== undefined) {
      const rows = await this.db('master_item_templates as t')
        .join('master_items as m', 'm.id', 't.mi_id')
        .join('master_categories as c', 'c.id', 't.mc_id')
        .where({
          't.item_kind': kind,
          't.mc_id': categoryId,
          't.is_active': true,
          'm.is_active': true,
          'c.is_active': true,
        })
        .select('m.*', 't.defaults', 'c.image_path as category_image_path')
        .orderBy('m.name');
      return Promise.all(rows.map(withImages));
    }
    const rows = await this.db('master_category_item_types as t')
      .join('master_categories as c', 'c.id', 't.mc_id')
      .where({ 't.item_kind': kind, 't.is_active': true, 'c.is_active': true })
      .select('c.id', 'c.name', 'c.image_path')
      .orderBy('c.id');
    return Promise.all(rows.map(withImages));
  }
  async timeline(userId: string, q: QueryTimelineDto, zone: string) {
    const { from, to } = this.legacy.range(q, zone),
      rows = await this.items.rows(userId);
    const data = [];
    for (const row of rows) {
      if (data.length > 100000)
        throw new BadRequestException('Choose a shorter timeline range');
      if (row.item_kind === 'EXPIRATION') {
        data.push(
          ...eventsFor([row], from, to, zone).map((e) => ({
            ...e,
            itemKind: 'EXPIRATION' as const,
          })),
        );
        continue;
      }
      // Expand only this requested window; translate to the viewer's date afterwards.
      for (const e of eventOccurrences(
        this.items.asEvent(row),
        addDays(from, -2),
        addDays(to, 2),
      )) {
        const date = todayInZone(zone, new Date(e.startsAt));
        const end = todayInZone(
          zone,
          new Date(Date.parse(e.endsAt ?? e.startsAt) - (e.endsAt ? 1 : 0)),
        );
        const displayDate = row.event!.all_day ? e.startDate : date;
        const displayEnd = row.event!.all_day ? e.endDate : end;
        if (displayDate > to || displayEnd < from) continue;
        data.push({
          userItemId: row.id,
          masterItemId: row.mi_id,
          categoryId: row.mc_id,
          itemName: row.item_name,
          expiryType: row.expiry_type,
          occurrenceDate: displayDate,
          endDate: displayEnd,
          itemKind: 'EVENT' as const,
          projected: e.index > 0,
          startsAt: e.startsAt,
          endsAt: e.endsAt,
          allDay: row.event!.all_day,
          timezone: row.event!.timezone,
          status: e.status,
          image_path: row.image_path,
          category_image_path: row.category_image_path,
          occurrenceKey: e.occurrenceKey,
        });
      }
    }
    if (data.length > 100000)
      throw new BadRequestException('Choose a shorter timeline range');
    data.sort(
      (a, b) =>
        a.occurrenceDate.localeCompare(b.occurrenceDate) ||
        a.userItemId.localeCompare(b.userItemId),
    );
    const offset = q.offset ?? 0,
      limit = q.limit ?? 500;
    return {
      from,
      to,
      total: data.length,
      itemCount: new Set(data.map((d) => d.userItemId)).size,
      offset,
      limit,
      hasMore: offset + limit < data.length,
      data: await Promise.all(
        data.slice(offset, offset + limit).map(withImages),
      ),
    };
  }
  async reminders(userId: string, q: ReminderQueryDto, zone: string) {
    const [rows, saved, rules] = await Promise.all([
      this.items.rows(userId),
      this.db('notification_preferences').where('user_id', userId).first(),
      this.db<{ item_id: string } & ReminderRules>(
        'notification_item_preferences',
      ).where('user_id', userId),
    ]);
    const offsets = (
      value: string | undefined,
      max: number,
      fallback: number[],
    ) => {
      const list =
        value === undefined
          ? fallback
          : value
            ? [...new Set(value.split(',').map(Number))]
            : [];
      if (list.some((n) => !Number.isInteger(n) || n < 0 || n > max))
        throw new BadRequestException('Choose a reminder within one year');
      return list;
    };
    const override = q.offsets !== undefined;
    const prefs: EventPreferences = {
      enabled: override || (saved?.enabled ?? true),
      offsets: offsets(q.offsets, 365, saved?.offsets ?? [q.offset]),
      hour: override ? q.hour : (saved?.hour ?? q.hour),
      timezone: override ? zone : (saved?.timezone ?? zone),
      event_timed_offsets_minutes: offsets(
        q.eventMinutes,
        525600,
        saved?.event_timed_offsets_minutes ?? [15],
      ),
      event_all_day_offsets_days: offsets(
        q.allDayDays,
        365,
        saved?.event_all_day_offsets_days ?? [0],
      ),
    };
    const rulesById = new Map(rules.map((rule) => [rule.item_id, rule]));
    const data = rows
      .flatMap((row) => localReminderPlan(row, prefs, rulesById.get(row.id)))
      .sort(
        (a, b) =>
          a.scheduledAt.localeCompare(b.scheduledAt) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, 60);
    return {
      timezone: prefs.timezone,
      generatedAt: new Date().toISOString(),
      data,
    };
  }
  async preferences(
    userId: string,
    id: string,
    value?: { mode: string; eventOffsets?: EventOffset[] },
  ) {
    return this.db.transaction(async (t) => {
      const row = await t('user_items as u')
        .join('user_item_events as e', 'e.item_id', 'u.id')
        .where({ 'u.id': id, 'u.user_id': userId, 'u.item_kind': 'EVENT' })
        .select('e.all_day')
        .forUpdate('u')
        .first();
      if (!row) throw new NotFoundException('Event not found');
      if (value) {
        if (!['INHERIT', 'OVERRIDE', 'DISABLED'].includes(value.mode))
          throw new BadRequestException('Choose a reminder mode');
        const offsets =
          value.mode === 'OVERRIDE'
            ? validateEventOffsets(value.eventOffsets ?? [], row.all_day)
            : [];
        await t('notification_item_preferences')
          .insert({
            item_id: id,
            user_id: userId,
            mode: value.mode,
            offsets: '[]',
            event_offsets: JSON.stringify(offsets),
          })
          .onConflict('item_id')
          .merge();
      }
      return t('notification_item_preferences')
        .where({ item_id: id, user_id: userId })
        .first();
    });
  }
}
