import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE } from '../database/database.js';
import {
  eventsFor,
  addDays,
  occurrence,
  parseDate,
  todayInZone,
  zonedInstant,
} from '../expiration/calendar.js';
import { notificationContent } from '../expiration/notification-content.js';
import type { UserItemRow } from '../expiration/models.js';
import { withImages } from '../catalog-images.js';
import { QueryTimelineDto } from './query-timeline.dto.js';

export { eventsFor } from '../expiration/calendar.js';
@Injectable()
export class TimelineService {
  constructor(@Inject(DATABASE) private readonly db: Knex) {}
  private items(userId: string) {
    return this.db<UserItemRow>('user_items as ui')
      .leftJoin('master_categories as mc', 'ui.mc_id', 'mc.id')
      .leftJoin('master_items as mi', 'ui.mi_id', 'mi.id')
      .select(
        'ui.*',
        'mc.image_path as category_image_path',
        this.db.raw(
          "COALESCE(NULLIF(mi.image_path,''),mc.image_path) as image_path",
        ),
      )
      .where('ui.user_id', userId)
      .where('ui.item_kind', 'EXPIRATION');
  }
  range(query: QueryTimelineDto, zone: string) {
    if ((query.from && !query.to) || (!query.from && query.to))
      throw new BadRequestException('Provide both from and to');
    const from = query.from ?? todayInZone(zone);
    const window = query.window ?? '3M';
    const to =
      query.to ??
      (window.endsWith('D')
        ? addDays(from, Number.parseInt(window))
        : occurrence(
            from,
            { years: 0, months: Number.parseInt(window), days: 0 },
            1,
          ));
    parseDate(from);
    parseDate(to);
    if (from > to || to > occurrence(from, { years: 1, months: 0, days: 0 }, 1))
      throw new BadRequestException(
        'Timeline range must be ordered and no longer than one calendar year',
      );
    return { from, to };
  }
  async getTimeline(userId: string, query: QueryTimelineDto, zone = 'UTC') {
    const { from, to } = this.range(query, zone);
    const events = eventsFor(await this.items(userId), from, to, zone);
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 500;
    return {
      from,
      to,
      total: events.length,
      itemCount: new Set(events.map((e) => e.userItemId)).size,
      offset,
      limit,
      hasMore: offset + limit < events.length,
      data: await Promise.all(
        events
          .slice(offset, offset + limit)
          .map((row) => withImages(row, this.db)),
      ),
    };
  }
  async reminders(userId: string, offset: number, hour: number, zone: string) {
    const from = todayInZone(zone);
    const to = occurrence(from, { years: 1, months: 0, days: 0 }, 1);
    const items = await this.items(userId);
    const overrides: { item_id: string; mode: string; offsets: number[] }[] =
      await this.db('notification_item_preferences').where('user_id', userId);
    const events = eventsFor(items, from, to, zone).filter((e) => {
      const rule = overrides.find((r) => r.item_id === e.userItemId);
      return (
        rule?.mode !== 'DISABLED' &&
        (rule?.mode !== 'OVERRIDE' || rule.offsets.includes(offset))
      );
    });
    const now = Date.now();
    return {
      timezone: zone,
      generatedAt: new Date().toISOString(),
      horizon: to,
      data: events
        .map((event) => ({
          id: `${userId}:${event.userItemId}:${event.occurrenceDate}:${offset}`,
          itemId: event.userItemId,
          itemName: event.itemName,
          occurrenceDate: event.occurrenceDate,
          offset,
          ...notificationContent(
            items.find((i) => i.id === event.userItemId)!,
            event.occurrenceDate,
            offset,
            'local',
          ),
          scheduledAt: zonedInstant(
            addDays(event.occurrenceDate, -offset),
            hour,
            zone,
          ),
        }))
        .filter((reminder) => Date.parse(reminder.scheduledAt) > now)
        .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
        .slice(0, 60),
    };
  }
}
