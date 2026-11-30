import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Knex } from 'knex';
import { DATABASE } from '../database/database.js';
import {
  derived,
  nextOccurrence,
  parseDate,
  timezone,
} from '../expiration/calendar.js';
import type { UserItemRow } from '../expiration/models.js';
import {
  hash,
  httpsRequest,
  integrationPeer,
  privateHeaders,
  uuid,
} from './config.js';
import { strings } from './http.js';
import {
  IntegrationOAuth,
  oauthError,
  type Identity,
} from './oauth.service.js';

type Item = Pick<
  UserItemRow,
  | 'id'
  | 'item_name'
  | 'mc_id'
  | 'expiry_type'
  | 'expiry_date'
  | 'recurrence_years'
  | 'recurrence_months'
  | 'recurrence_days'
  | 'renewal_mode'
  | 'renewed_through'
  | 'updated_at'
  | 'version'
  | 'schedule_revision'
> & {
  category_name: string | null;
};

const pageSize = 20;
const scanSize = 200;
const invalid = () => oauthError('invalid_request');
function pageLimit(value: string | undefined) {
  if (value === undefined) return pageSize;
  if (!/^[1-9]\d?$/u.test(value) || Number(value) > pageSize) throw invalid();
  return Number(value);
}

function positive(value: string | undefined, max = Number.MAX_SAFE_INTEGER) {
  if (value === undefined) return undefined;
  if (
    !/^[1-9]\d{0,15}$/u.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) > max
  )
    throw invalid();
  return Number(value);
}

function windowFor(from?: string, to?: string) {
  if (from === undefined && to === undefined) return null;
  if (
    !from ||
    !to ||
    from < '0001-01-01' ||
    to < from ||
    +parseDate(to) - +parseDate(from) > 92 * 86400000
  )
    throw invalid();
  return { from, to };
}

function format(row: Item, zone: string, from?: string) {
  const state = derived(row, zone);
  const automatic =
    row.expiry_type === 'RECURRING' && row.renewal_mode !== 'MANUAL';
  const effective =
    from && automatic ? nextOccurrence(row, from) : state.effective_expiry_date;
  return {
    id: row.id,
    name: row.item_name,
    categoryId: row.mc_id,
    category: row.category_name,
    expiryType: row.expiry_type,
    effectiveExpiryDate: effective,
    renewalMode: row.renewal_mode ?? null,
    canRenew: state.can_renew,
    version: hash(
      JSON.stringify([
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
      ]),
    ),
  };
}

@Controller('integrations/v1')
export class IntegrationResources {
  constructor(
    @Inject(DATABASE) private readonly db: Knex,
    private readonly oauth: IntegrationOAuth,
  ) {}

  private async authorize(req: Request, res: Response): Promise<Identity> {
    privateHeaders(res);
    if (!httpsRequest(req, this.oauth.settings)) throw invalid();
    const peer = integrationPeer(req, this.oauth.settings);
    await this.oauth.rate('resources-peer:' + peer, 1200);
    const token = /^Bearer ([^\s]+)$/iu.exec(
      req.get('authorization') ?? '',
    )?.[1];
    const identity = token ? await this.oauth.identity(token) : null;
    if (!identity) {
      res.set(
        'WWW-Authenticate',
        'Bearer realm="Lapse integrations", error="invalid_token"',
      );
      throw oauthError('invalid_token', 401);
    }
    await this.oauth.rate('resources:' + identity.subject, 120);
    return identity;
  }

  private zone(
    asked: string | undefined,
    header: string | undefined,
    identity: Identity,
  ) {
    if (asked && header && asked !== header) throw invalid();
    const value = asked ?? header ?? identity.timezone ?? 'UTC';
    if (value.length > 100) throw invalid();
    return timezone(value);
  }

  private itemsFor(userId: string) {
    return (
      this.db('user_items as i')
        .leftJoin('master_categories as c', 'c.id', 'i.mc_id')
        // Events share user_items on the current Android API. This grant covers
        // expiration rows only, including owned lookups by ID.
        .where({ 'i.user_id': userId, 'i.item_kind': 'EXPIRATION' })
        .select<Item[]>(
          'i.id',
          'i.item_name',
          'i.mc_id',
          'i.expiry_type',
          'i.expiry_date',
          'i.renewal_mode',
          'i.recurrence_years',
          'i.recurrence_months',
          'i.recurrence_days',
          'i.renewed_through',
          'i.updated_at',
          'i.version',
          'i.schedule_revision',
          { category_name: 'c.name' },
        )
    );
  }

  @Get('identity')
  async identity(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { subject } = await this.authorize(req, res);
    strings(req.query, []);
    return { subject, issuer: this.oauth.settings.issuer };
  }

  @Get('items')
  async items(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const identity = await this.authorize(req, res);
    const query = strings(req.query, [
      'limit',
      'cursor',
      'from',
      'to',
      'timezone',
      'categoryId',
    ]);
    const zone = this.zone(query.timezone, req.get('x-timezone'), identity);
    const dates = windowFor(query.from, query.to);
    const limit = pageLimit(query.limit);
    const category = positive(query.categoryId, 2147483647);
    if (query.cursor !== undefined && !uuid.test(query.cursor)) throw invalid();
    const candidates = this.itemsFor(identity.userId).orderBy('i.id');
    if (query.cursor) candidates.where('i.id', '>', query.cursor);
    if (category) candidates.where('i.mc_id', category);
    if (dates)
      candidates.where((builder) =>
        builder
          .whereRaw(
            "i.expiry_type in ('ONCE','RECURRING') and (i.expiry_type = 'ONCE' or i.renewal_mode = 'MANUAL') and coalesce(i.renewed_through,i.expiry_date) between ? and ?",
            [dates.from, dates.to],
          )
          .orWhereRaw(
            "i.expiry_type = 'RECURRING' and i.renewal_mode is distinct from 'MANUAL' and i.expiry_date <= ?",
            [dates.to],
          ),
      );
    const count = dates ? scanSize : limit;
    const rows = await candidates.limit(count + 1);
    const items: ReturnType<typeof format>[] = [];
    let processed = 0;
    for (const row of rows.slice(0, count)) {
      const item = format(row, zone, dates?.from);
      processed++;
      if (
        !dates ||
        (item.effectiveExpiryDate &&
          item.effectiveExpiryDate >= dates.from &&
          item.effectiveExpiryDate <= dates.to)
      )
        items.push(item);
      if (items.length === limit) break;
    }
    return {
      items,
      nextCursor:
        rows.length > processed && processed > 0
          ? rows[processed - 1].id
          : null,
    };
  }

  @Get('items/:id')
  async item(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id') id: string,
  ) {
    const identity = await this.authorize(req, res);
    const query = strings(req.query, ['timezone']);
    const zone = this.zone(query.timezone, req.get('x-timezone'), identity);
    if (!uuid.test(id)) throw invalid();
    const [row] = await this.itemsFor(identity.userId)
      .where('i.id', id)
      .limit(1);
    if (!row) throw new NotFoundException('Item not found');
    return format(row, zone);
  }

  @Get('categories')
  async categories(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authorize(req, res);
    const query = strings(req.query, ['limit', 'cursor']);
    const limit = pageLimit(query.limit);
    const cursor = positive(query.cursor, 2147483647);
    const list = this.db('master_categories as c')
      .where('c.is_active', true)
      .whereExists(
        this.db('master_category_item_types as t')
          .select(this.db.raw('1'))
          .whereRaw('t.mc_id = c.id')
          .where({ 't.item_kind': 'EXPIRATION', 't.is_active': true }),
      )
      .orderBy('c.id')
      .limit(limit + 1);
    if (cursor) list.where('c.id', '>', cursor);
    const rows = await list.select<{ id: number; name: string }[]>(
      'c.id',
      'c.name',
    );
    return {
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? String(rows[limit - 1].id) : null,
    };
  }

  @Get('master-items')
  async masterItems(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authorize(req, res);
    const query = strings(req.query, ['limit', 'cursor', 'categoryId']);
    const limit = pageLimit(query.limit);
    const cursor = positive(query.cursor);
    const category = positive(query.categoryId, 2147483647);
    const list = this.db('master_item_templates as t')
      .join('master_items as i', 'i.id', 't.mi_id')
      .join('master_categories as c', 'c.id', 't.mc_id')
      .join('master_category_item_types as p', (join) =>
        join
          .on('p.mc_id', '=', 't.mc_id')
          .andOn('p.item_kind', '=', 't.item_kind'),
      )
      .where({
        't.item_kind': 'EXPIRATION',
        't.is_active': true,
        'p.is_active': true,
        'i.is_active': true,
        'c.is_active': true,
      })
      .where('i.id', '<=', Number.MAX_SAFE_INTEGER)
      .orderBy('i.id')
      .limit(limit + 1);
    if (cursor) list.where('i.id', '>', cursor);
    if (category) list.where('t.mc_id', category);
    const rows = await list.select<
      { id: string | number; name: string; categoryId: number }[]
    >('i.id', 'i.name', { categoryId: 't.mc_id' });
    return {
      items: rows
        .slice(0, limit)
        .map((row) => ({ ...row, id: Number(row.id) })),
      nextCursor: rows.length > limit ? String(rows[limit - 1].id) : null,
    };
  }
}
