const tables = [
  'lapse_integration_clients',
  'lapse_integration_subjects',
  'lapse_integration_grants',
  'lapse_integration_codes',
  'lapse_integration_families',
  'lapse_integration_refresh',
  'lapse_integration_interactions',
  'lapse_integration_audit',
  'lapse_integration_rate_limits',
];

const id = (table, db) =>
  table.uuid('id').primary().defaultTo(db.raw('gen_random_uuid()'));
const created = (table, db) =>
  table
    .timestamp('created_at', { useTz: true })
    .notNullable()
    .defaultTo(db.fn.now());
const timestamp = (table, name) => table.timestamp(name, { useTz: true });
const owner = (table) =>
  table
    .uuid('user_id')
    .notNullable()
    .references('id')
    .inTable('public.master_users')
    .onDelete('CASCADE');
const client = (table) =>
  table
    .string('client_id', 80)
    .notNullable()
    .references('id')
    .inTable('public.lapse_integration_clients')
    .onDelete('RESTRICT');
const grant = (table) =>
  table
    .uuid('grant_id')
    .notNullable()
    .references('id')
    .inTable('public.lapse_integration_grants')
    .onDelete('CASCADE');

exports.up = async function up(db) {
  const schema = () => db.schema.withSchema('public');
  await schema().createTable(tables[0], (table) => {
    table.string('id', 80).primary();
    table.string('name', 120).notNullable();
    table.string('secret_digest', 64).notNullable();
    table.string('redirect_uri', 512).notNullable();
    table.uuid('revision').notNullable().defaultTo(db.raw('gen_random_uuid()'));
    table.boolean('active').notNullable().defaultTo(true);
    created(table, db);
  });
  await schema().createTable(tables[1], (table) => {
    id(table, db);
    owner(table);
    client(table);
    table.unique(['user_id', 'client_id']);
    table.unique(['id', 'user_id', 'client_id']);
    created(table, db);
  });
  await schema().createTable(tables[2], (table) => {
    id(table, db);
    owner(table);
    client(table);
    table.uuid('subject_id').notNullable();
    table
      .foreign(['subject_id', 'user_id', 'client_id'])
      .references(['id', 'user_id', 'client_id'])
      .inTable('public.lapse_integration_subjects')
      .onDelete('CASCADE');
    table.integer('account_version').notNullable();
    table.string('scope', 24).notNullable();
    table.check("scope = 'items:read'");
    timestamp(table, 'expires_at').notNullable();
    timestamp(table, 'revoked_at');
    created(table, db);
    table.index(['user_id', 'created_at']);
    table.index('expires_at');
  });
  await db.raw(
    'create unique index lapse_integration_one_grant on public.lapse_integration_grants(user_id, client_id) where revoked_at is null',
  );
  await schema().createTable(tables[3], (table) => {
    table.string('digest', 64).primary();
    owner(table);
    client(table);
    table.integer('account_version').notNullable();
    table.string('redirect_uri', 512).notNullable();
    table.uuid('client_revision').notNullable();
    table.string('challenge', 43).notNullable();
    table.string('scope', 24).notNullable().checkIn(['items:read']);
    table
      .uuid('issued_grant_id')
      .references('id')
      .inTable('public.lapse_integration_grants')
      .onDelete('SET NULL');
    timestamp(table, 'expires_at').notNullable();
    timestamp(table, 'used_at');
    created(table, db);
    table.index('expires_at');
  });
  await schema().createTable(tables[4], (table) => {
    id(table, db);
    grant(table);
    timestamp(table, 'expires_at').notNullable();
    timestamp(table, 'revoked_at');
    created(table, db);
    table.unique('grant_id');
    table.index('expires_at');
  });
  await schema().createTable(tables[5], (table) => {
    table.string('digest', 64).primary();
    table
      .uuid('family_id')
      .notNullable()
      .references('id')
      .inTable('public.lapse_integration_families')
      .onDelete('CASCADE');
    timestamp(table, 'used_at');
    created(table, db);
    table.index('family_id');
  });
  await schema().createTable(tables[6], (table) => {
    id(table, db);
    table.string('cookie_digest', 64).notNullable().unique();
    table.string('purpose', 12).notNullable().checkIn(['authorize', 'manage']);
    table.jsonb('authorization').nullable();
    table
      .uuid('user_id')
      .references('id')
      .inTable('public.master_users')
      .onDelete('CASCADE');
    table.integer('account_version');
    timestamp(table, 'expires_at').notNullable();
    created(table, db);
    table.index('expires_at');
  });
  await schema().createTable(tables[7], (table) => {
    id(table, db);
    owner(table);
    client(table);
    table.string('event', 32).notNullable();
    created(table, db);
    table.index('created_at');
    table.index(['user_id', 'created_at']);
  });
  await schema().createTable(tables[8], (table) => {
    table.string('bucket', 64).primary();
    table.integer('hits').notNullable();
    timestamp(table, 'expires_at').notNullable();
    table.index('expires_at');
  });

  for (const table of tables) {
    await db.raw('alter table public.?? enable row level security', [table]);
    await db.raw('revoke all on table public.?? from public', [table]);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      if (await db('pg_roles').where({ rolname: role }).first('rolname')) {
        await db.raw('revoke all on table public.?? from ??', [table, role]);
      }
    }
  }

  await db.raw(
    'create index lapse_integration_owner_cursor on public.user_items(user_id, id)',
  );
  await db.raw(`
    create function public.lapse_revoke_integration_grants() returns trigger
    language plpgsql security definer set search_path = pg_catalog as $$
    begin
      with revoked as (
        update public.lapse_integration_grants
        set revoked_at = clock_timestamp() where user_id = new.id and revoked_at is null
        returning user_id, client_id
      )
      insert into public.lapse_integration_audit(user_id, client_id, event)
      select user_id, client_id, 'account_changed' from revoked;
      update public.lapse_integration_families
      set revoked_at = clock_timestamp() where revoked_at is null and grant_id in (
        select id from public.lapse_integration_grants where user_id = new.id
      );
      return new;
    end
    $$;
    revoke all on function public.lapse_revoke_integration_grants() from public;
    create trigger lapse_integration_account_changed
    after update of is_active, token_version on public.master_users for each row
    when ((old.is_active and not new.is_active) or old.token_version is distinct from new.token_version)
    execute function public.lapse_revoke_integration_grants();
  `);
};

exports.down = async function down(db) {
  await db.raw('drop index public.lapse_integration_owner_cursor');
  await db.raw(
    'drop trigger lapse_integration_account_changed on public.master_users',
  );
  await db.raw('drop function public.lapse_revoke_integration_grants()');
  for (const table of [...tables].reverse())
    await db.schema.withSchema('public').dropTable(table);
};
