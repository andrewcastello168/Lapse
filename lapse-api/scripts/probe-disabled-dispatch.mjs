// Owner-authorized diagnostic: ONE pg_net dispatch request, only while disabled.
// Never returns Vault plaintext to Node, prints credentials/digests/headers, retries
// the enqueue, changes settings, activates Cron or calls a delivery claim RPC.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from '../src/database/connection.mjs';

const origin = process.env.EXPO_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const ref = new URL(origin).hostname.split('.')[0];
if (!/^[a-z0-9]{20}$/.test(ref)) throw new Error('Expected hosted project');
function metadata(args) {
  const result = spawnSync(
    'pnpm.cmd',
    ['dlx', 'supabase', ...args, `--remote=${ref}`, '--output', 'json'],
    {
      shell: true,
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
    },
  );
  if (result.status !== 0) throw new Error('CLI metadata unavailable');
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error('Invalid CLI metadata');
  }
}
const hash = (value) => createHash('sha256').update(value).digest('hex');
const digest = (rows, name) =>
  rows.find((row) => row.name === name)?.digest ??
  rows.find((row) => row.name === name)?.value;
const secrets = metadata(['secrets', 'list']);
if (
  !Array.isArray(secrets) ||
  digest(secrets, 'SCHEDULED_PUSH_ENABLED') !== hash('false') ||
  !digest(secrets, 'CRON_SECRET')
)
  throw new Error('Disabled scheduling metadata is required');
const keys = metadata(['projects', 'api-keys', '--reveal']);
const db = connect();
let requestId;
async function snapshot(trx) {
  const result = {};
  for (const [table, columns, ordering] of [
    [
      'notification_attempts',
      ['reminder_id', 'device_id', 'state', 'attempt_count', 'updated_at'],
      ['reminder_id', 'device_id'],
    ],
    ['notification_inbox', ['id', 'item_id', 'created_at', 'read_at'], ['id']],
    [
      'notification_preferences',
      [
        'user_id',
        'enabled',
        'offsets',
        'hour',
        'timezone',
        'next_check_at',
        'item_cursor',
      ],
      ['user_id'],
    ],
    ['user_items', ['id', 'expiry_date', 'renewed_through'], ['id']],
  ])
    result[table] = hash(
      JSON.stringify(await trx(table).select(columns).orderBy(ordering)),
    );
  return result;
}
try {
  const before = await db.transaction(async (trx) => {
    await trx.raw('SET TRANSACTION READ ONLY');
    await trx.raw("SET LOCAL statement_timeout = '10000ms'");
    const extensions = await trx('pg_extension')
      .whereIn('extname', ['pg_cron', 'pg_net', 'supabase_vault'])
      .pluck('extname');
    if (extensions.length !== 3)
      throw new Error('Scheduler extensions missing');
    const vault = await trx.raw(
      `SELECT
      count(*) FILTER (WHERE name='lapse_notifications_cron_secret')::int AS credentials,
      count(*) FILTER (WHERE name='lapse_notifications_url')::int AS urls,
      bool_and(CASE WHEN name='lapse_notifications_url' THEN decrypted_secret=?
        ELSE encode(sha256(convert_to(decrypted_secret,'UTF8')),'hex')=? END) AS matches
      FROM vault.decrypted_secrets
      WHERE name IN ('lapse_notifications_cron_secret','lapse_notifications_url')`,
      [
        origin.replace(/\/$/, '') + '/functions/v1/notifications',
        digest(secrets, 'CRON_SECRET'),
      ],
    );
    const config = vault.rows[0];
    if (
      config.credentials !== 1 ||
      config.urls !== 1 ||
      config.matches !== true
    )
      throw new Error('Vault configuration mismatch');
    const clients = await trx('pg_roles')
      .whereIn('rolname', ['anon', 'authenticated', 'service_role'])
      .select('rolname', 'rolcanlogin');
    if (clients.length !== 3 || clients.some((row) => row.rolcanlogin))
      throw new Error('Client role login boundary failed');
    const trustedLoginRoles = new Set([
      'postgres',
      'authenticator',
      'pgbouncer',
      'supabase_admin',
      'supabase_auth_admin',
      'supabase_etl_admin',
      'supabase_functions_admin',
      'supabase_read_only_user',
      'supabase_replication_admin',
      'supabase_storage_admin',
    ]);
    const logins = await trx('pg_roles')
      .where('rolcanlogin', true)
      .pluck('rolname');
    if (logins.some((role) => !trustedLoginRoles.has(role)))
      throw new Error('Review additional database login roles before probing');
    const access = await trx.raw(`SELECT count(*)::int AS exposed
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r
      WHERE n.nspname='vault' AND c.relname IN ('secrets','decrypted_secrets')
      AND r.rolname IN ('anon','authenticated') AND has_schema_privilege(r.oid,n.oid,'USAGE')
      AND (has_table_privilege(r.oid,c.oid,'SELECT') OR has_any_column_privilege(r.oid,c.oid,'SELECT'))`);
    if (access.rows[0].exposed !== 0)
      throw new Error('Client Vault read access');
    if (
      Number(
        (
          await trx('cron.job')
            .where('active', true)
            .where('jobname', 'like', 'lapse%')
            .count('* as count')
            .first()
        ).count,
      )
    )
      throw new Error('Lapse Cron must remain inactive');
    return snapshot(trx);
  });
  console.log('Database/Vault preconditions:', {
    passed: true,
    scheduledPushDisabled: true,
  });

  for (const role of ['anon', 'service_role']) {
    const entry = keys.find((row) => row.name === role);
    const key = entry?.api_key ?? entry?.value;
    if (typeof key !== 'string' || !key.startsWith('eyJ'))
      throw new Error('REST diagnostic key unavailable');
    for (const [schema, table] of [
      ['net', 'http_request_queue'],
      ['vault', 'secrets'],
      ['cron', 'job'],
    ]) {
      const response = await fetch(
        `${origin}/rest/v1/${table}?select=*&limit=0`,
        {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Accept-Profile': schema,
          },
          signal: AbortSignal.timeout(10000),
        },
      );
      const body = await response.json().catch(() => null);
      const passed = response.status === 406 && body?.code === 'PGRST106';
      console.log('Private-schema REST rejection:', {
        role,
        schema,
        status: response.status,
        code: body?.code,
        passed,
      });
      if (!passed) throw new Error('Private schema was not rejected');
    }
  }

  // Recheck cloud metadata immediately before the one authorized enqueue.
  const current = metadata(['secrets', 'list']);
  if (
    digest(current, 'SCHEDULED_PUSH_ENABLED') !== hash('false') ||
    digest(current, 'CRON_SECRET') !== digest(secrets, 'CRON_SECRET')
  )
    throw new Error('Scheduling metadata changed; no request sent');
  // Headers are assembled inside SQL and never returned or logged by this script.
  const queued = await db.raw(`SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='lapse_notifications_url'),
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' ||
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='lapse_notifications_cron_secret')),
    body := '{"action":"dispatch"}'::jsonb, timeout_milliseconds := 120000
  ) AS request_id`);
  requestId = queued.rows[0].request_id;
  console.log('Single disabled-dispatch request queued:', { requestId });
  let response;
  const deadline = Date.now() + 20000;
  while (!response && Date.now() < deadline) {
    await delay(1000);
    response = await db('net._http_response')
      .where('id', requestId)
      .select('id', 'status_code', 'timed_out', 'error_msg', 'content')
      .first();
  }
  if (!response)
    throw new Error(
      'Response pending; inspect request ID, do not enqueue again',
    );
  let body;
  try {
    body = JSON.parse(response.content);
  } catch {
    body = null;
  }
  const disabled =
    response.status_code === 409 &&
    !response.timed_out &&
    !response.error_msg &&
    body?.message ===
      'Scheduled dispatch is disabled until physical-device verification';
  console.log('Authenticated disabled-dispatch response:', {
    requestId,
    status: response.status_code,
    timedOut: !!response.timed_out,
    transportError: !!response.error_msg,
    expectedDisabledResponse: disabled,
  });
  const after = await db.transaction(async (trx) => {
    await trx.raw('SET TRANSACTION READ ONLY');
    await trx.raw("SET LOCAL statement_timeout = '10000ms'");
    return snapshot(trx);
  });
  const unchanged = Object.fromEntries(
    Object.keys(before).map((table) => [table, before[table] === after[table]]),
  );
  console.log('Application state unchanged across probe:', unchanged);
  if (!disabled || Object.values(unchanged).some((value) => !value))
    throw new Error(
      'Disabled-dispatch verification failed; inspect the recorded request, do not replay',
    );
} catch (error) {
  // Do not print database error messages: they may contain query bindings.
  console.error('Disabled-dispatch probe stopped:', {
    code: error.code ?? error.name,
    requestId,
  });
  process.exitCode = 1;
} finally {
  await db.destroy();
}
