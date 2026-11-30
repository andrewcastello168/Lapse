import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OmitType } from '@nestjs/mapped-types';
import type { Knex } from 'knex';
import { DATABASE } from '../database/database.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TrackedItemsService } from '../user-items/tracked-items.service.js';
import {
  CreateTrackedItemDto,
  UpdateTrackedItemDto,
} from '../user-items/dto/tracked-item.dto.js';
import type { RenewUserItemDto } from '../user-items/dto/renew-user-item.dto.js';
import { hash, uuid, type ItemScope } from './config.js';
import { itemVersion, ownedItems } from './item-views.js';
import {
  IntegrationOAuth,
  oauthError,
  type Identity,
} from './oauth.service.js';

export class IntegrationUpdateDto extends OmitType(UpdateTrackedItemDto, [
  'expectedVersion',
  'itemKind',
  'miId',
] as const) {}

export type Operation =
  | { action: 'create'; body: CreateTrackedItemDto }
  | { action: 'update'; id: string; body: IntegrationUpdateDto }
  | { action: 'renew'; id: string; body: RenewUserItemDto }
  | { action: 'delete'; id: string };
type MutationResult =
  | { status: 200 | 201; body: { id: string; version: string } }
  | { status: 204 };
export type ResourceIdentity = Identity & { token: string };
const scopes: Record<Operation['action'], ItemScope> = {
  create: 'items:create',
  update: 'items:update',
  renew: 'items:update',
  delete: 'items:delete',
};
const events: Record<Operation['action'], string> = {
  create: 'item_created',
  update: 'item_updated',
  renew: 'item_renewed',
  delete: 'item_deleted',
};

export const etag = (version: string) => `"${version}"`;
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const fields = Object.entries(value).sort(([a], [b]) =>
      a.localeCompare(b, 'en'),
    );
    return Object.fromEntries(
      fields.map(([key, field]) => [key, canonical(field)]),
    );
  }
  return value;
}

@Injectable()
export class IntegrationMutations {
  constructor(
    @Inject(DATABASE) private readonly db: Knex,
    private readonly tracked: TrackedItemsService,
    private readonly notifications: NotificationsService,
    private readonly oauth: IntegrationOAuth,
  ) {}

  static scope(action: Operation['action']) {
    return scopes[action];
  }

  async execute(
    identity: ResourceIdentity,
    operation: Operation,
    idempotencyKey?: string,
    ifMatch?: string,
  ) {
    if (!/^[A-Za-z0-9._~-]{8,128}$/u.test(idempotencyKey ?? ''))
      throw oauthError('invalid_idempotency_key');
    if (
      operation.action === 'update' &&
      !Object.values(operation.body).some((value) => value !== undefined)
    )
      throw new BadRequestException(
        'Provide at least one item field to update',
      );
    if (operation.action !== 'create') {
      if (!uuid.test(operation.id)) throw oauthError('invalid_request');
      if (!ifMatch) throw oauthError('precondition_required', 428);
      if (!/^"[a-f0-9]{64}"$/u.test(ifMatch))
        throw oauthError('invalid_precondition');
    }
    if (identity.resourceVersion !== 2)
      throw oauthError('insufficient_scope', 403);
    const requestDigest = hash(
      JSON.stringify(canonical([operation, ifMatch ?? null])),
    );
    const key = {
      user_id: identity.userId,
      client_id: identity.clientId,
      key_digest: hash(idempotencyKey!),
    };

    return this.db.transaction(async (tx) => {
      // Lock authorization in the same order as token rotation and revocation.
      const confirmed = await this.oauth.identity(identity.token, tx, true);
      if (!confirmed) throw oauthError('invalid_token', 401);
      if (!confirmed.scopes.includes(scopes[operation.action]))
        throw oauthError('insufficient_scope', 403);
      await tx('lapse_integration_item_requests')
        .insert({ ...key, request_digest: requestDigest })
        .onConflict(Object.keys(key))
        .ignore();
      const request = await tx<{
        request_digest: string;
        response: MutationResult | null;
      }>('lapse_integration_item_requests')
        .where(key)
        .forUpdate()
        .first();
      if (!request) throw new Error('Missing idempotency record');
      if (request.request_digest !== requestDigest)
        throw oauthError('idempotency_conflict', 409);
      if (request.response) return { ...request.response, replayed: true };

      const tracked = this.tracked.inTransaction(tx);
      const user = confirmed.userId;
      let id: string;
      if (operation.action === 'create') {
        id = await tracked.createRecord(user, operation.body);
      } else {
        id = operation.id;
        if (
          !(await tx('user_items')
            .where({ id, user_id: user })
            .forUpdate()
            .first('id'))
        )
          throw new NotFoundException('Item not found');
        const before = await ownedItems(tx, user, true)
          .where('i.id', id)
          .first();
        if (!before) throw new NotFoundException('Item not found');
        if (etag(itemVersion(before, true)) !== ifMatch)
          throw oauthError('precondition_failed', 412);
        if (operation.action === 'delete') await tracked.remove(user, id);
        else if (operation.action === 'renew')
          await tracked.renewRecord(user, id, operation.body);
        else {
          const { reminderTimes, ...patch } = operation.body;
          const expectedVersion = Number(before.version);
          if (before.item_kind === 'EVENT')
            await tracked.updateRecord(user, id, {
              ...patch,
              reminderTimes,
              expectedVersion,
            });
          else if (Object.values(patch).some((value) => value !== undefined))
            await tracked.updateRecord(user, id, { ...patch, expectedVersion });
          if (
            before.item_kind === 'EXPIRATION' &&
            reminderTimes !== undefined
          ) {
            if (reminderTimes?.some((value) => value < 0 || value > 365))
              throw new BadRequestException(
                'Choose reminders up to one year before expiration',
              );
            await this.notifications.itemPreferences(
              user,
              id,
              {
                mode:
                  reminderTimes === null
                    ? 'INHERIT'
                    : reminderTimes.length
                      ? 'OVERRIDE'
                      : 'DISABLED',
                offsets: [...new Set(reminderTimes ?? [])],
              },
              tx,
            );
          }
        }
      }

      let response: MutationResult = { status: 204 };
      if (operation.action !== 'delete') {
        const after = await ownedItems(tx, user, true)
          .where('i.id', id)
          .first();
        if (!after) throw new Error('Missing committed item');
        response = {
          status: operation.action === 'create' ? 201 : 200,
          body: { id, version: itemVersion(after, true) },
        };
      }
      await this.oauth.audit(
        tx,
        user,
        confirmed.clientId,
        events[operation.action],
        id,
      );
      await tx('lapse_integration_item_requests')
        .where(key)
        .update({ response: JSON.stringify(response) });
      return { ...response, replayed: false };
    });
  }
}
