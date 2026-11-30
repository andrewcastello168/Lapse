import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Knex } from 'knex';
import { DATABASE } from '../database/database.js';
import { parseDate, timezone } from '../expiration/calendar.js';
import { eventTimeline } from '../expiration/events.js';
import { CreateTrackedItemDto } from '../user-items/dto/tracked-item.dto.js';
import { RenewUserItemDto } from '../user-items/dto/renew-user-item.dto.js';
import {
  httpsRequest,
  integrationPeer,
  privateHeaders,
  uuid,
  type ItemScope,
} from './config.js';
import { strings } from './http.js';
import { asEvent, formatItem, ownedItems } from './item-views.js';
import {
  etag,
  IntegrationMutations,
  IntegrationUpdateDto,
  type Operation,
  type ResourceIdentity,
} from './mutations.js';
import {
  IntegrationOAuth,
  oauthError,
  type Identity,
} from './oauth.service.js';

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

function kindFor(
  value: string | undefined,
  expanded: boolean,
  allowAll = true,
) {
  const kind = value ?? (expanded && allowAll ? 'ALL' : 'EXPIRATION');
  if (
    kind === 'EXPIRATION' ||
    (expanded && (kind === 'EVENT' || (allowAll && kind === 'ALL')))
  )
    return kind;
  throw invalid();
}

@Controller('integrations/v1')
export class IntegrationResources {
  constructor(
    @Inject(DATABASE) private readonly db: Knex,
    private readonly oauth: IntegrationOAuth,
    private readonly mutations: IntegrationMutations,
  ) {}

  private async authorize(
    req: Request,
    res: Response,
    scope: ItemScope | null = 'items:read',
  ): Promise<ResourceIdentity> {
    privateHeaders(res);
    if (!httpsRequest(req, this.oauth.settings)) throw invalid();
    const peer = integrationPeer(req, this.oauth.settings);
    await this.oauth.rate(res, 'resources-peer:' + peer, 1200);
    const token = /^Bearer ([^\s]+)$/iu.exec(
      req.get('authorization') ?? '',
    )?.[1];
    const identity = token ? await this.oauth.identity(token) : null;
    if (!identity || !token) {
      res.set(
        'WWW-Authenticate',
        'Bearer realm="Lapse integrations", error="invalid_token"',
      );
      throw oauthError('invalid_token', 401);
    }
    await this.oauth.rate(res, 'resources:' + identity.subject, 120);
    if (scope && !identity.scopes.includes(scope)) {
      res.set(
        'WWW-Authenticate',
        `Bearer realm="Lapse integrations", error="insufficient_scope", scope="${scope}"`,
      );
      throw oauthError('insufficient_scope', 403);
    }
    return { ...identity, token };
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

  @Get('identity')
  async identity(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { subject } = await this.authorize(req, res, null);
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
      'kind',
    ]);
    const zone = this.zone(query.timezone, req.get('x-timezone'), identity);
    const dates = windowFor(query.from, query.to);
    const limit = pageLimit(query.limit);
    const category = positive(query.categoryId, 2147483647);
    if (query.cursor !== undefined && !uuid.test(query.cursor)) throw invalid();
    const expanded = identity.resourceVersion === 2;
    const kind = kindFor(query.kind, expanded);
    const candidates = ownedItems(this.db, identity.userId, expanded).orderBy(
      'i.id',
    );
    if (kind !== 'ALL') candidates.where('i.item_kind', kind);
    if (query.cursor) candidates.where('i.id', '>', query.cursor);
    if (category) candidates.where('i.mc_id', category);
    if (dates)
      candidates.where((builder) =>
        builder
          .where('i.item_kind', 'EVENT')
          .orWhereRaw(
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
    const items: ReturnType<typeof formatItem>[] = [];
    let processed = 0;
    for (const row of rows.slice(0, count)) {
      processed++;
      if (
        dates &&
        row.item_kind === 'EVENT' &&
        !eventTimeline(asEvent(row), dates.from, dates.to, zone).length
      )
        continue;
      const item = formatItem(row, zone, expanded, dates?.from);
      if (
        !dates ||
        row.item_kind === 'EVENT' ||
        ('effectiveExpiryDate' in item &&
          item.effectiveExpiryDate &&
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
    const expanded = identity.resourceVersion === 2;
    const row = await ownedItems(this.db, identity.userId, expanded)
      .where('i.id', id)
      .first();
    if (!row) throw new NotFoundException('Item not found');
    const item = formatItem(row, zone, expanded);
    res.set('ETag', etag(item.version));
    return item;
  }

  private async mutate(req: Request, res: Response, operation: Operation) {
    const identity = await this.authorize(
      req,
      res,
      IntegrationMutations.scope(operation.action),
    );
    await this.oauth.rate(res, 'writes:' + identity.subject, 30);
    strings(req.query, []);
    const result = await this.mutations.execute(
      identity,
      operation,
      req.get('idempotency-key'),
      req.get('if-match'),
    );
    if (result.replayed) res.set('Idempotency-Replayed', 'true');
    if (result.status === 204) {
      res.status(204).end();
      return;
    }
    res.set('ETag', etag(result.body.version));
    if (result.status === 201)
      res.set('Location', '/integrations/v1/items/' + result.body.id);
    res.status(result.status).json(result.body);
  }

  @Post('items')
  create(
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: CreateTrackedItemDto,
  ) {
    return this.mutate(req, res, { action: 'create', body });
  }

  @Patch('items/:id')
  update(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id') id: string,
    @Body() body: IntegrationUpdateDto,
  ) {
    return this.mutate(req, res, { action: 'update', id, body });
  }

  @Delete('items/:id')
  remove(@Req() req: Request, @Res() res: Response, @Param('id') id: string) {
    return this.mutate(req, res, { action: 'delete', id });
  }

  @Post('items/:id/renew')
  renew(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id') id: string,
    @Body() body: RenewUserItemDto,
  ) {
    return this.mutate(req, res, { action: 'renew', id, body });
  }

  @Get('categories')
  async categories(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const identity = await this.authorize(req, res);
    const query = strings(req.query, ['limit', 'cursor', 'kind']);
    const kind = kindFor(query.kind, identity.resourceVersion === 2);
    const limit = pageLimit(query.limit);
    const cursor = positive(query.cursor, 2147483647);
    const list = this.db('master_categories as c')
      .where('c.is_active', true)
      .whereExists(
        this.db('master_category_item_types as t')
          .select(this.db.raw('1'))
          .whereRaw('t.mc_id = c.id')
          .where('t.is_active', true)
          .modify((types) => {
            if (kind !== 'ALL') types.where('t.item_kind', kind);
          }),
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
    const identity = await this.authorize(req, res);
    const query = strings(req.query, ['limit', 'cursor', 'categoryId', 'kind']);
    const kind = kindFor(query.kind, identity.resourceVersion === 2, false);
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
        't.item_kind': kind,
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
