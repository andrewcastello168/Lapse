import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE } from '../database/database.js';
import { UserItemsService } from './user-items.service.js';
import {
  CreateUserItemDto,
  ExpiryType,
  RenewalMode,
} from './dto/create-user-item.dto.js';
import {
  CreateTrackedItemDto,
  TrackedQueryDto,
  UpdateTrackedItemDto,
} from './dto/tracked-item.dto.js';
import type { UserItemRow } from '../expiration/models.js';
import { derived, firstIndex } from '../expiration/calendar.js';
import {
  eventDetails,
  validateEventOffsets,
  eventOccurrence,
  eventSummary,
  type EventDetails,
  type EventItem,
} from '../expiration/events.js';
import { plainText } from '../expiration/notification-content.js';
import { withImages } from '../catalog-images.js';
import type { RenewUserItemDto } from './dto/renew-user-item.dto.js';

export type TrackedRow = UserItemRow & {
  item_kind: 'EXPIRATION' | 'EVENT';
  event: EventDetails | null;
  schedule_revision: number;
};
@Injectable()
export class TrackedItemsService {
  constructor(
    @Inject(DATABASE) private readonly db: Knex,
    private readonly expirations: UserItemsService,
  ) {}
  inTransaction(db: Knex.Transaction) {
    return new TrackedItemsService(db, new UserItemsService(db));
  }
  private query(userId: string, includeNotes = true) {
    const columns = [
      'id',
      'user_id',
      'item_kind',
      'item_name',
      'mi_id',
      'mc_id',
      'expiry_type',
      'expiry_date',
      'recurrence_years',
      'recurrence_months',
      'recurrence_days',
      'renewal_mode',
      'renewed_through',
      'version',
      'schedule_revision',
      'notification_message',
      'created_at',
      'updated_at',
      ...(includeNotes ? ['notes'] : []),
    ];
    return this.db<TrackedRow>('user_items as ui')
      .leftJoin('user_item_events as e', 'e.item_id', 'ui.id')
      .leftJoin('master_categories as mc', 'mc.id', 'ui.mc_id')
      .leftJoin('master_items as mi', 'mi.id', 'ui.mi_id')
      .where('ui.user_id', userId)
      .select(
        ...columns.map((c) => 'ui.' + c),
        'mc.name as category_name',
        'mc.image_path as category_image_path',
        this.db.raw(
          "COALESCE(NULLIF(mi.image_path,''),mc.image_path) AS image_path",
        ),
        this.db.raw(
          "CASE WHEN e.item_id IS NULL THEN NULL ELSE to_jsonb(e)-'item_id'-'item_kind' END AS event",
        ),
      );
  }
  asEvent(row: TrackedRow): EventItem {
    if (row.item_kind !== 'EVENT' || !row.event)
      throw new BadRequestException('Event details unavailable');
    return { ...row, event: row.event, item_kind: 'EVENT' } as EventItem;
  }
  async present(row: TrackedRow, zone: string) {
    if (row.item_kind === 'EXPIRATION')
      return withImages({ ...row, ...derived(row, zone) }, this.db);
    const item = this.asEvent(row),
      summary = eventSummary(item);
    return withImages(
      {
        ...row,
        repeat_mode: row.expiry_type,
        ...summary,
        anchor_occurrence: eventOccurrence(item, 0),
      },
      this.db,
    );
  }
  async findOne(userId: string, id: string, zone = 'UTC') {
    const row = await this.query(userId)
      .leftJoin('notification_item_preferences as p', function () {
        this.on('p.item_id', 'ui.id').andOn('p.user_id', 'ui.user_id');
      })
      .select(
        this.db.raw(`CASE
        WHEN ui.item_kind = 'EVENT' AND p.mode = 'OVERRIDE' THEN
          (SELECT jsonb_agg(offset_rule->'value') FROM jsonb_array_elements(p.event_offsets) AS offset_rule)
        WHEN ui.item_kind = 'EVENT' AND p.mode = 'DISABLED' THEN '[]'::jsonb
        ELSE NULL END AS reminder_times`),
      )
      .where('ui.id', id)
      .first();
    if (!row) throw new NotFoundException('Item not found');
    return this.present(row, zone);
  }
  private async saveEventReminders(
    t: Knex.Transaction,
    userId: string,
    id: string,
    allDay: boolean,
    times: number[] | null,
  ) {
    const offsets = times?.length
      ? validateEventOffsets(
          times.map((value) => ({ unit: allDay ? 'DAY' : 'MINUTE', value })),
          allDay,
        )
      : [];
    const rule = {
      mode:
        times === null ? 'INHERIT' : offsets.length ? 'OVERRIDE' : 'DISABLED',
      event_offsets: JSON.stringify(offsets),
    };
    await t('notification_item_preferences')
      .insert({ item_id: id, user_id: userId, offsets: '[]', ...rule })
      .onConflict('item_id')
      .merge(rule);
  }
  async rows(userId: string, query: TrackedQueryDto = new TrackedQueryDto()) {
    const rows = await this.query(userId, false)
      .modify((q) => {
        if (query.kind !== 'ALL') q.where('ui.item_kind', query.kind);
        if (query.categoryId) q.where('ui.mc_id', query.categoryId);
        if (query.search)
          q.whereILike('ui.item_name', '%' + query.search + '%');
      })
      .orderBy('ui.id', 'desc')
      .limit(10001);
    if (rows.length > 10000)
      throw new BadRequestException(
        'Use a category or search to narrow this list',
      );
    return rows as TrackedRow[];
  }
  async findAll(userId: string, query: TrackedQueryDto, zone: string) {
    const rows = await this.rows(userId, query);
    const filtered = query.status
      ? rows.filter((row) =>
          row.item_kind === 'EVENT'
            ? eventSummary(this.asEvent(row)).event_status === query.status
            : derived(row, zone).expiration_status === query.status,
        )
      : rows;
    return {
      total: filtered.length,
      offset: query.offset,
      limit: query.limit,
      hasMore: query.offset + query.limit < filtered.length,
      data: await Promise.all(
        filtered
          .slice(query.offset, query.offset + query.limit)
          .map((r) => this.present(r, zone)),
      ),
    };
  }
  private repetition(
    dto: Pick<
      CreateTrackedItemDto,
      'repeatMode' | 'recurrenceYears' | 'recurrenceMonths' | 'recurrenceDays'
    >,
  ) {
    if (!['ONCE', 'RECURRING'].includes(dto.repeatMode ?? ''))
      throw new BadRequestException('Choose once or recurring');
    const recurring = dto.repeatMode === 'RECURRING';
    const values = [
      dto.recurrenceYears ?? 0,
      dto.recurrenceMonths ?? 0,
      dto.recurrenceDays ?? 0,
    ];
    if (recurring)
      firstIndex(
        '2000-01-01',
        { years: values[0], months: values[1], days: values[2] },
        '2000-01-01',
      );
    // firstIndex returns immediately at the anchor, so validate the interval explicitly.
    if (
      recurring &&
      (!values.every((n) => Number.isInteger(n) && n >= 0 && n <= 999) ||
        !values.some((n) => n > 0))
    )
      throw new BadRequestException(
        'Choose a positive recurrence interval (0–999 each)',
      );
    return {
      expiry_type: dto.repeatMode!,
      expiry_date: null,
      renewal_mode: null,
      renewed_through: null,
      recurrence_years: recurring ? values[0] : null,
      recurrence_months: recurring ? values[1] : null,
      recurrence_days: recurring ? values[2] : null,
    };
  }
  private expiration(dto: CreateTrackedItemDto): CreateUserItemDto {
    if (dto.event !== undefined || dto.repeatMode !== undefined)
      throw new BadRequestException(
        'Expiration items cannot contain event fields',
      );
    const reminders = dto.reminderTimes;
    if (reminders?.some((value) => value < 0 || value > 365))
      throw new BadRequestException(
        'Choose reminders up to one year before expiration',
      );
    return {
      miId: dto.miId,
      mcId: dto.mcId,
      itemName: dto.itemName,
      expiryDate: dto.expiryDate,
      recurrenceYears: dto.recurrenceYears,
      recurrenceMonths: dto.recurrenceMonths,
      recurrenceDays: dto.recurrenceDays,
      notes: dto.notes,
      notificationMessage: dto.notificationMessage,
      reminderTimes: reminders == null ? undefined : [...new Set(reminders)],
      expiryType: dto.expiryType as ExpiryType,
      renewalMode: dto.renewalMode as RenewalMode | undefined,
    };
  }
  private eventOnly(dto: CreateTrackedItemDto | UpdateTrackedItemDto) {
    if (
      dto.expiryType !== undefined ||
      dto.expiryDate !== undefined ||
      dto.renewalMode !== undefined ||
      ('resetConfirmation' in dto && dto.resetConfirmation !== undefined)
    )
      throw new BadRequestException(
        'Events do not have expiration or renewal fields',
      );
  }
  preview(dto: CreateTrackedItemDto, zone: string) {
    if (dto.itemKind === 'EXPIRATION')
      return this.expirations.preview(this.expiration(dto), zone);
    this.eventOnly(dto);
    if (!dto.event) throw new BadRequestException('Provide event details');
    const schedule = this.repetition(dto),
      event = eventDetails(dto.event!);
    return eventSummary({
      id: 'preview',
      mi_id: null,
      mc_id: dto.mcId ?? 3,
      item_name: dto.itemName ?? 'Event',
      ...schedule,
      item_kind: 'EVENT',
      event,
      schedule_revision: 1,
    } as EventItem);
  }
  async create(userId: string, dto: CreateTrackedItemDto, zone: string) {
    const id = await this.createRecord(userId, dto);
    return dto.itemKind === 'EXPIRATION'
      ? this.expirations.findOne(userId, id, zone)
      : this.findOne(userId, id, zone);
  }
  async createRecord(userId: string, dto: CreateTrackedItemDto) {
    if (dto.itemKind === 'EXPIRATION')
      return this.expirations.createRecord(userId, this.expiration(dto));
    this.eventOnly(dto);
    if (!dto.event) throw new BadRequestException('Provide event details');
    const schedule = this.repetition(dto),
      event = eventDetails(dto.event!);
    const notes = plainText(dto.notes, 4000),
      message = plainText(dto.notificationMessage, 300, 1200);
    return this.db.transaction(async (t) => {
      let mcId = dto.mcId,
        name = plainText(dto.itemName, 100);
      if (dto.miId != null) {
        const template = await t('master_item_templates as mt')
          .join('master_items as mi', 'mi.id', 'mt.mi_id')
          .where({
            'mt.mi_id': dto.miId,
            'mt.item_kind': 'EVENT',
            'mt.is_active': true,
            'mi.is_active': true,
          })
          .select('mt.mc_id', 'mi.name')
          .first();
        if (!template) throw new NotFoundException('Event template not found');
        mcId = template.mc_id;
        name = name ?? template.name;
      }
      if (!name) throw new BadRequestException('Enter an event name');
      const category = await t('master_category_item_types as ct')
        .join('master_categories as mc', 'mc.id', 'ct.mc_id')
        .where({
          'ct.mc_id': mcId,
          'ct.item_kind': 'EVENT',
          'ct.is_active': true,
          'mc.is_active': true,
        })
        .first();
      if (!category) throw new BadRequestException('Choose an event category');
      const [row] = await t('user_items')
        .insert({
          user_id: userId,
          item_kind: 'EVENT',
          item_name: name,
          mc_id: mcId,
          mi_id: dto.miId ?? null,
          ...schedule,
          notes,
          notification_message: message,
        })
        .returning('id');
      await t('user_item_events').insert({ item_id: row.id, ...event });
      if (dto.reminderTimes != null)
        await this.saveEventReminders(
          t,
          userId,
          row.id,
          event.all_day,
          dto.reminderTimes,
        );
      return row.id as string;
    });
  }
  async update(
    userId: string,
    id: string,
    dto: UpdateTrackedItemDto,
    zone: string,
  ) {
    const kind = await this.updateRecord(userId, id, dto);
    return kind === 'EXPIRATION'
      ? this.expirations.findOne(userId, id, zone)
      : this.findOne(userId, id, zone);
  }
  async updateRecord(userId: string, id: string, dto: UpdateTrackedItemDto) {
    const row = await this.query(userId).where('ui.id', id).first();
    if (!row) throw new NotFoundException('Item not found');
    if (dto.itemKind !== undefined && dto.itemKind !== row.item_kind)
      throw new BadRequestException('Item type cannot be changed');
    if (dto.miId !== undefined)
      throw new BadRequestException('Template identity cannot be changed');
    if (row.item_kind === 'EXPIRATION') {
      if (
        dto.event !== undefined ||
        dto.repeatMode !== undefined ||
        dto.reminderTimes !== undefined
      )
        throw new BadRequestException(
          'Use expiration item settings for expiration reminders',
        );
      await this.expirations.updateRecord(userId, id, {
        mcId: dto.mcId,
        itemName: dto.itemName,
        expiryDate: dto.expiryDate,
        recurrenceYears: dto.recurrenceYears,
        recurrenceMonths: dto.recurrenceMonths,
        recurrenceDays: dto.recurrenceDays,
        notes: dto.notes,
        notificationMessage: dto.notificationMessage,
        expectedVersion: dto.expectedVersion,
        resetConfirmation: dto.resetConfirmation,
        expectedRenewedThrough: dto.expectedRenewedThrough,
        expiryType: dto.expiryType as ExpiryType | undefined,
        renewalMode: dto.renewalMode as RenewalMode | undefined,
      });
      return 'EXPIRATION';
    }
    this.eventOnly(dto);
    if (dto.event === null)
      throw new BadRequestException('Provide event details');
    await this.db.transaction(async (t) => {
      const old = await t('user_items')
        .where({ id, user_id: userId })
        .forUpdate()
        .first();
      if (!old) throw new NotFoundException('Item not found');
      if (
        dto.expectedVersion === undefined ||
        dto.expectedVersion !== Number(old.version)
      )
        throw new ConflictException(
          'This event changed. Refresh before saving',
        );
      const prior = (await t('user_item_events')
        .where('item_id', id)
        .first()) as EventDetails;
      const event = dto.event ? eventDetails(dto.event) : prior;
      const schedule = this.repetition({
        repeatMode: dto.repeatMode ?? old.expiry_type,
        recurrenceYears: dto.recurrenceYears ?? old.recurrence_years ?? 0,
        recurrenceMonths: dto.recurrenceMonths ?? old.recurrence_months ?? 0,
        recurrenceDays: dto.recurrenceDays ?? old.recurrence_days ?? 0,
      });
      let mcId = old.mc_id;
      if (dto.mcId !== undefined) {
        if (old.mi_id)
          throw new BadRequestException('A template event keeps its category');
        const c = await t('master_category_item_types as ct')
          .join('master_categories as mc', 'mc.id', 'ct.mc_id')
          .where({
            'ct.mc_id': dto.mcId,
            'ct.item_kind': 'EVENT',
            'ct.is_active': true,
            'mc.is_active': true,
          })
          .first();
        if (!c) throw new BadRequestException('Choose an event category');
        mcId = dto.mcId;
      }
      const temporal =
        Object.entries(schedule).some(([k, v]) => old[k] !== v) ||
        ['start_date', 'start_time', 'timezone', 'all_day', 'fold_policy'].some(
          (k) => {
            const a = event[k as keyof EventDetails],
              b = prior[k as keyof EventDetails];
            return k === 'start_time'
              ? String(a).slice(0, 5) !== String(b).slice(0, 5)
              : a !== b;
          },
        );
      const name =
        dto.itemName !== undefined
          ? plainText(dto.itemName, 100)
          : old.item_name;
      if (!name) throw new BadRequestException('Enter an event name');
      await t('user_items')
        .where({ id, user_id: userId })
        .update({
          ...schedule,
          mc_id: mcId,
          item_name: name,
          ...(dto.notes !== undefined
            ? { notes: plainText(dto.notes, 4000) }
            : {}),
          ...(dto.notificationMessage !== undefined
            ? {
                notification_message: plainText(
                  dto.notificationMessage,
                  300,
                  1200,
                ),
              }
            : {}),
          version: t.raw('version+1'),
          schedule_revision: temporal
            ? Number(old.schedule_revision) + 1
            : old.schedule_revision,
          updated_at: t.fn.now(),
        });
      if (dto.event)
        await t('user_item_events').where('item_id', id).update(event);
      if (dto.reminderTimes !== undefined || prior.all_day !== event.all_day)
        await this.saveEventReminders(
          t,
          userId,
          id,
          event.all_day,
          dto.reminderTimes ?? null,
        );
    });
    return 'EVENT';
  }
  renewRecord(userId: string, id: string, dto: RenewUserItemDto) {
    return this.expirations.renewRecord(userId, id, dto);
  }
  async remove(userId: string, id: string) {
    if (!(await this.db('user_items').where({ id, user_id: userId }).del()))
      throw new NotFoundException('Item not found');
    return { deleted: true };
  }
}
