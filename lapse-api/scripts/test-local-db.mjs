// Creates a disposable database on the dedicated local test container only.
// Never loads .env, never uses DB_HOST from an inherited shell, never contacts Supabase.
import knex from 'knex';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const database = 'lapse_events_test_' + randomBytes(6).toString('hex');
const integrationDatabase =
  'lapse_events_test_' + randomBytes(6).toString('hex');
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
const created = [];
let db;
try {
  const actual = (
    await admin.raw(
      'SELECT current_database() AS name,inet_server_addr()::text AS host',
    )
  ).rows[0];
  if (actual.name !== 'lapse_events_test' || !/^[a-z0-9_]+$/.test(database))
    throw new Error('Local test target mismatch');
  await admin.raw('CREATE DATABASE ??', [database]);
  created.push(database);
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
  const migrationConfig = {
    directory: fileURLToPath(new URL('../migrations', import.meta.url)),
    loadExtensions: ['.cjs'],
  };
  const integrationMigration = '202611300001_jarvis_integration_v1.cjs';
  const itemCrudMigration = '202612010001_integration_item_crud.cjs';
  const [, names] = await db.migrate.latest(migrationConfig);
  const [, revertedCrud] = await db.migrate.down({
    ...migrationConfig,
    name: itemCrudMigration,
  });
  if (
    revertedCrud[0] !== itemCrudMigration ||
    (await db.schema.hasTable('lapse_integration_item_requests'))
  )
    throw new Error(
      'Item integration rollback did not remove only its new schema',
    );
  const [, reverted] = await db.migrate.down({
    ...migrationConfig,
    name: integrationMigration,
  });
  if (
    reverted.length !== 1 ||
    reverted[0] !== integrationMigration ||
    (await db.schema.hasTable('lapse_integration_grants')) ||
    !(await db.schema.hasTable('user_item_events'))
  )
    throw new Error('Delegated integration rollback changed the wrong schema');
  const [, reapplied] = await db.migrate.up({
    ...migrationConfig,
    name: integrationMigration,
  });
  if (
    reapplied.length !== 1 ||
    reapplied[0] !== integrationMigration ||
    !(await db.schema.hasTable('lapse_integration_grants'))
  )
    throw new Error('Delegated integration migration did not reapply');
  const [, reappliedCrud] = await db.migrate.up({
    ...migrationConfig,
    name: itemCrudMigration,
  });
  if (
    reappliedCrud[0] !== itemCrudMigration ||
    !(await db.schema.hasTable('lapse_integration_item_requests'))
  )
    throw new Error('Item integration migration did not reapply');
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
    'Integration rollback and legacy schedules preserved:',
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
    // OAuth exercises real concurrent connections and commits its fixtures.
    // Keep those fixtures out of legacy catalog and delivery assertions.
    await admin.raw('CREATE DATABASE ?? TEMPLATE ??', [
      integrationDatabase,
      database,
    ]);
    created.push(integrationDatabase);
    env.RUN_LAPSE_INTEGRATION_TESTS = '1';
    env.LAPSE_INTEGRATION_TEST_DB = integrationDatabase;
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
  for (const name of created) {
    if (!/^lapse_events_test_[a-f0-9]{12}$/.test(name))
      throw new Error('Refusing unsafe cleanup');
    await admin.raw('DROP DATABASE ?? WITH (FORCE)', [name]);
  }
  await admin.destroy();
}
