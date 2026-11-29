// Creates a disposable database on the dedicated local test container only.
// Never loads .env, never uses DB_HOST from an inherited shell, never contacts Supabase.
import knex from 'knex';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const database = 'lapse_events_test_' + randomBytes(6).toString('hex');
const connection = {
  host: '127.0.0.1',
  port: 55432,
  user: 'postgres',
  password: 'lapse-local-tests',
  database: 'lapse_events_test',
};
const admin = knex({
  client: 'pg',
  connection,
  pool: { min: 0, max: 1 },
  acquireConnectionTimeout: 10000,
});
let created = false,
  db;
try {
  const actual = (
    await admin.raw(
      'SELECT current_database() AS name,inet_server_addr()::text AS host',
    )
  ).rows[0];
  if (actual.name !== 'lapse_events_test' || !/^[a-z0-9_]+$/.test(database))
    throw new Error('Local test target mismatch');
  await admin.raw('CREATE DATABASE ??', [database]);
  created = true;
  db = knex({
    client: 'pg',
    connection: { ...connection, database },
    pool: { min: 0, max: 1 },
  });
  await require('../test/fixtures/legacy-schema.cjs').up(db);
  const before = JSON.stringify(
    await db('user_items')
      .select(
        'id',
        'user_id',
        'expiry_date',
        'renewed_through',
        'recurrence_years',
        'recurrence_months',
        'recurrence_days',
      )
      .orderBy('id'),
  );
  const [, names] = await db.migrate.latest({
    directory: fileURLToPath(new URL('../migrations', import.meta.url)),
    loadExtensions: ['.cjs'],
  });
  const after = JSON.stringify(
    await db('user_items')
      .select(
        'id',
        'user_id',
        'expiry_date',
        'renewed_through',
        'recurrence_years',
        'recurrence_months',
        'recurrence_days',
      )
      .orderBy('id'),
  );
  if (before !== after)
    throw new Error(
      'Migrations changed original IDs, owners, anchors or confirmations',
    );
  console.log(
    'Local migrations applied:',
    names,
    'Legacy schedules preserved:',
    true,
  );
  await db.destroy();
  db = undefined;
  const env = {
    ...process.env,
    RUN_DB_TESTS: '1',
    DB_HOST: '127.0.0.1',
    DB_PORT: '55432',
    DB_NAME: database,
    DB_USER: 'postgres',
    DB_PASSWORD: 'lapse-local-tests',
    JWT_SECRET: 'local-event-test-secret-only',
    SCHEDULED_PUSH_ENABLED: 'false',
    EVENT_PUSH_ENABLED: 'false',
    REMOTE_PUSH_ENABLED: 'false',
    SUPABASE_URL: 'http://127.0.0.1:59999',
    STORAGE_BUCKET_PUBLIC: 'true',
  };
  if (process.argv[2] === '--serve') {
    Object.assign(process.env, env);
    const { serve } = await import('./local-feature-api.mjs');
    await serve();
  } else {
    const args = [
      'node_modules/vitest/vitest.mjs',
      'run',
      '--config',
      'vitest.config.e2e.ts',
      '--fileParallelism=false',
      ...process.argv.slice(2),
    ];
    const child = spawn(process.execPath, args, {
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', resolve);
    });
    process.exitCode = code ?? 1;
  }
} catch (error) {
  console.error('Local database verification failed:', error.message);
  process.exitCode = 1;
} finally {
  if (db) await db.destroy();
  if (created) {
    if (!/^lapse_events_test_[a-f0-9]{12}$/.test(database))
      throw new Error('Refusing unsafe cleanup');
    await admin.raw('DROP DATABASE ?? WITH (FORCE)', [database]);
  }
  await admin.destroy();
}
