import { randomUUID } from 'node:crypto';
import { connect } from '../src/database/connection.mjs';
import {
  clientId,
  hash,
  httpsUrl,
  itemScopes,
  opaque,
} from '../dist/integrations/config.js';

async function configure(tx, command) {
  const id = process.env.LAPSE_INTEGRATION_CLIENT_ID ?? '';
  if (!clientId.test(id)) throw new Error('Invalid approved client ID');

  let values;
  if (command === 'register') {
    const name = process.env.LAPSE_INTEGRATION_CLIENT_NAME?.trim();
    const secret = process.env.LAPSE_INTEGRATION_CLIENT_SECRET ?? '';
    const redirect = httpsUrl(process.env.LAPSE_INTEGRATION_REDIRECT_URI ?? '');
    const scopes = itemScopes(
      process.env.LAPSE_INTEGRATION_CLIENT_SCOPES ?? 'items:read',
    );
    const reserved = [
      'code',
      'state',
      'iss',
      'error',
      'error_description',
      'error_uri',
    ];
    if (
      !name ||
      name.length > 120 ||
      !opaque.test(secret) ||
      !scopes ||
      reserved.some((key) => redirect.searchParams.has(key))
    ) {
      throw new Error('Invalid approved client configuration');
    }
    values = {
      name,
      secret_digest: hash(secret),
      redirect_uri: redirect.href,
      allowed_scope: scopes.join(' '),
      active: true,
    };
    // Lock registration even when this is the first configuration for the ID.
    const inserted = await tx('lapse_integration_clients')
      .insert({ id, ...values })
      .onConflict('id')
      .ignore()
      .returning('id');
    if (inserted.length) return;
  } else {
    values = { active: false };
  }

  const prior = await tx('lapse_integration_clients')
    .where({ id })
    .forNoKeyUpdate()
    .first();
  if (!prior) throw new Error('Client must exist');
  if (Object.entries(values).every(([key, value]) => prior[key] === value))
    return;
  await tx('lapse_integration_clients')
    .where({ id })
    .update({ ...values, revision: randomUUID() });

  await tx.raw(
    `with revoked as (
      update lapse_integration_grants set revoked_at = now()
      where client_id = ? and revoked_at is null returning id, user_id
    ), families as (
      update lapse_integration_families set revoked_at = now()
      where revoked_at is null and grant_id in (select id from revoked)
    ) insert into lapse_integration_audit(client_id, user_id, event)
      select ?, user_id, ? from revoked`,
    [id, id, command === 'disable' ? 'client_disabled' : 'client_changed'],
  );
}

async function prune(tx) {
  const pruneTable = (table, key, window) =>
    tx(table)
      .whereIn(
        key,
        tx(table)
          .modify(window)
          .orderBy(key)
          .limit(500)
          .forUpdate()
          .skipLocked()
          .select(key),
      )
      .delete();
  const expired = (query) => query.where('expires_at', '<=', tx.fn.now());
  for (const [table, key] of [
    ['codes', 'digest'],
    ['interactions', 'id'],
    ['rate_limits', 'bucket'],
  ]) {
    await pruneTable('lapse_integration_' + table, key, expired);
  }
  await pruneTable('lapse_integration_grants', 'id', (query) =>
    query.whereRaw(
      "expires_at < now() - interval '7 days' or revoked_at < now() - interval '7 days'",
    ),
  );
  await pruneTable('lapse_integration_audit', 'id', (query) =>
    query.whereRaw("created_at < now() - interval '90 days'"),
  );
}

const command = process.argv[2];
if (!['register', 'disable', 'prune'].includes(command)) {
  console.error(
    'Usage: node --env-file=.env scripts/integration-admin.mjs register|disable|prune',
  );
  process.exitCode = 2;
} else {
  const db = connect();
  try {
    await db.transaction((tx) =>
      command === 'prune' ? prune(tx) : configure(tx, command),
    );
    console.log('Integration administration completed.');
  } catch {
    console.error(
      'Integration administration failed. Check configuration, migration state and database permissions.',
    );
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}
