// Read-only scheduler prerequisites. Never print credentials, tokens, Vault
// plaintext, Cron command text or decrypted secret digests.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { connect } from '../src/database/connection.mjs';
import { deliveryPlan } from '../src/expiration/calendar.ts';
const origin = process.env.EXPO_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const ref = new URL(origin).hostname.split('.')[0];
if (!/^[a-z0-9]{20}$/.test(ref)) throw new Error('Expected hosted project');
const result = spawnSync(
  'pnpm.cmd',
  ['dlx', 'supabase', 'secrets', 'list', `--remote=${ref}`, '--output', 'json'],
  {
    shell: true,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  },
);
let secrets = null;
try {
  if (result.status === 0) secrets = JSON.parse(result.stdout);
} catch {
  /* No raw CLI output. */
}
const edgeDigest = (name) => {
  const found = Array.isArray(secrets)
    ? secrets.find((row) => row.name === name)
    : null;
  return found?.digest ?? found?.value;
};
const hash = (value) => createHash('sha256').update(value).digest('hex');
const canonicalSql = (value) =>
  value
    .replace(/'(?:''|[^'])*'|[^']+/g, (part) =>
      part.startsWith("'") ? part : part.replace(/\s+/g, '').toLowerCase(),
    )
    .replace(/;$/, '');
const expectedHourlySql = `SELECT net.http_post(
  url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'lapse_notifications_url'),
  headers := jsonb_build_object('Content-Type', 'application/json',
    'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'lapse_notifications_cron_secret')),
  body := '{"action":"dispatch"}'::jsonb, timeout_milliseconds := 120000
)`;
const at = process.argv.find((value) => value.startsWith('--at='))?.slice(5);
const previewTime = at ? Date.parse(at) : Date.now();
if (!Number.isFinite(previewTime))
  throw new Error('Use an ISO timestamp for --at');
console.log('Edge scheduler settings:', {
  metadataAvailable: result.status === 0 && Array.isArray(secrets),
  scheduledPushDisabled: edgeDigest('SCHEDULED_PUSH_ENABLED') === hash('false'),
  cronSecretConfigured: !!edgeDigest('CRON_SECRET'),
});
const db = connect();
try {
  await db.transaction(async (trx) => {
    await trx.raw('SET TRANSACTION READ ONLY');
    await trx.raw("SET LOCAL statement_timeout = '10000ms'");
    const extensions = await trx('pg_extension as e')
      .join('pg_namespace as n', 'n.oid', 'e.extnamespace')
      .select(
        'e.extname as name',
        'e.extversion as version',
        'n.nspname as schema',
      )
      .whereIn('e.extname', ['pg_cron', 'pg_net', 'supabase_vault']);
    console.log('Scheduler extensions:', extensions);
    if (await trx.schema.withSchema('cron').hasTable('job')) {
      const jobs = await trx('cron.job')
        .select('jobid', 'jobname', 'schedule', 'active')
        .where('jobname', 'like', 'lapse%')
        .orderBy('jobid');
      console.log('Lapse Cron jobs (commands omitted):', jobs);
      const hourly = await trx('cron.job')
        .where('jobname', 'lapse-notifications-hourly')
        .select(
          'jobid',
          'schedule',
          'active',
          'username',
          'database',
          'nodename',
          'nodeport',
          'command',
        )
        .first();
      if (hourly) {
        const settings = (
          await trx.raw(
            "SELECT current_database() AS database,current_setting('cron.timezone',true) AS timezone",
          )
        ).rows[0];
        const commandMatches = [
          expectedHourlySql,
          expectedHourlySql + ' AS request_id',
        ].some((value) => canonicalSql(hourly.command) === canonicalSql(value));
        const checks = {
          scheduleMatches: hourly.schedule === '0 * * * *',
          inactive: hourly.active === false,
          runsAsPostgres: hourly.username === 'postgres',
          databaseMatches: hourly.database === settings.database,
          exactVaultBackedRequestMatches: commandMatches,
        };
        console.log('Hourly job configuration (command/credentials omitted):', {
          jobId: hourly.jobid,
          database: hourly.database,
          username: hourly.username,
          nodeName: hourly.nodename,
          nodePort: hourly.nodeport,
          cronTimezone: settings.timezone,
          checks,
          recordedRuns: Number(
            (
              await trx('cron.job_run_details')
                .where('jobid', hourly.jobid)
                .count('* as count')
                .first()
            ).count,
          ),
        });
        if (Object.values(checks).some((passed) => !passed))
          process.exitCode = 1;
      }
      console.log(
        'All active Cron jobs:',
        Number(
          (
            await trx('cron.job')
              .where('active', true)
              .count('* as count')
              .first()
          ).count,
        ),
      );
    } else console.log('Cron catalog installed:', false);
    if (await trx.schema.withSchema('vault').hasTable('secrets')) {
      const rows = await trx('vault.secrets')
        .select('name')
        .count('* as count')
        .whereIn('name', [
          'lapse_notifications_cron_secret',
          'lapse_notifications_url',
        ])
        .groupBy('name');
      console.log('Expected Vault entries (values omitted):', rows);
      const copies = rows.find(
        (row) => row.name === 'lapse_notifications_cron_secret',
      );
      if (Number(copies?.count) === 1 && edgeDigest('CRON_SECRET')) {
        const value = await trx('vault.decrypted_secrets')
          .select(
            trx.raw(
              "encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex') AS digest",
            ),
          )
          .where('name', 'lapse_notifications_cron_secret')
          .first();
        console.log(
          'Vault/Edge Cron secret digest matches:',
          value?.digest === edgeDigest('CRON_SECRET'),
        );
      }
      const urls = rows.find((row) => row.name === 'lapse_notifications_url');
      if (Number(urls?.count) === 1) {
        const value = await trx('vault.decrypted_secrets')
          .select(
            trx.raw('decrypted_secret = ? AS matches', [
              origin.replace(/\/$/, '') + '/functions/v1/notifications',
            ]),
          )
          .where('name', 'lapse_notifications_url')
          .first();
        console.log(
          'Vault URL matches current function:',
          value?.matches === true,
        );
      }
    } else console.log('Vault catalog installed:', false);
    const protectedObjects = await trx.raw(`
      SELECT n.nspname AS schema,c.relname AS object,r.rolname AS role,
        has_schema_privilege(r.oid,n.oid,'USAGE') AND
        (has_table_privilege(r.oid,c.oid,'SELECT') OR has_any_column_privilege(r.oid,c.oid,'SELECT')) AS can_read
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN pg_roles r
      WHERE r.rolname IN ('anon','authenticated') AND
        ((n.nspname='vault' AND c.relname IN ('secrets','decrypted_secrets')) OR
         (n.nspname='net' AND c.relname IN ('http_request_queue','_http_response')))
      ORDER BY n.nspname,c.relname,r.rolname`);
    console.log(
      'Client SQL read privileges (Vault must be false; managed net PUBLIC grants require private REST/NOLOGIN checks):',
      protectedObjects.rows,
    );
    const devices =
      await trx.raw(`SELECT count(*)::int AS eligible_devices,count(DISTINCT d.user_id)::int AS eligible_accounts
      FROM public.notification_devices d JOIN public.master_users u ON u.id=d.user_id
      WHERE d.enabled AND u.is_active AND d.token_version=u.token_version`);
    console.log('Registered device eligibility:', devices.rows[0]);
    const preferences = await trx('notification_preferences')
      .count('* as count')
      .where('enabled', true)
      .first();
    console.log(
      'Enabled reminder preference accounts:',
      Number(preferences.count),
    );
    console.log(
      'Manual test attempt states:',
      await trx('notification_attempts')
        .select('state')
        .count('* as count')
        .where('reminder_id', 'like', '%:test:%')
        .groupBy('state'),
    );
    const accounts = await trx('notification_preferences as p')
      .join('master_users as u', 'u.id', 'p.user_id')
      .where('p.enabled', true)
      .where('u.is_active', true)
      .whereExists(
        trx('notification_devices as d')
          .select(trx.raw('1'))
          .whereRaw(
            'd.user_id=p.user_id AND d.enabled AND d.token_version=u.token_version',
          ),
      )
      .select('p.*');
    const due = [];
    for (const pref of accounts) {
      // PostgREST returns DATE strings; pg otherwise parses DATE into local Date objects.
      const items = await trx('user_items')
        .where('user_id', pref.user_id)
        .select(
          '*',
          trx.raw('expiry_date::text AS expiry_date'),
          trx.raw('renewed_through::text AS renewed_through'),
        );
      const overrides = await trx('notification_item_preferences').where(
        'user_id',
        pref.user_id,
      );
      console.log('Eligible account check time:', {
        userId: pref.user_id,
        nextCheckAt: pref.next_check_at,
        enabled: pref.enabled,
        hour: pref.hour,
        timezone: pref.timezone,
        offsets: pref.offsets,
      });
      for (const item of items) {
        const override = overrides.find((row) => row.item_id === item.id);
        const plan = deliveryPlan(
          [{ ...item, item_name: 'Item' }],
          {
            ...pref,
            enabled: pref.enabled && override?.mode !== 'DISABLED',
            offsets:
              override?.mode === 'OVERRIDE' ? override.offsets : pref.offsets,
          },
          previewTime,
        );
        for (const event of plan) {
          const id = `${pref.user_id}:${item.id}:${event.occurrence}:${event.offset}`;
          const attempts = await trx('notification_attempts')
            .where('reminder_id', id)
            .select('state', 'attempt_count');
          due.push({
            userId: pref.user_id,
            itemId: item.id,
            occurrence: event.occurrence,
            offset: event.offset,
            instant: event.instant,
            attempts,
          });
        }
      }
    }
    console.log('Read-only due-window preview:', {
      at: new Date(previewTime).toISOString(),
      candidates: due,
      note: 'Not a claim or send; next_check_at, cursor, device caps and later edits still apply.',
    });
  });
} catch (error) {
  console.error('Read-only scheduler audit failed:', error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
