const scopes = ['items:read', 'items:create', 'items:update', 'items:delete'];
const checkedScopes = (column) =>
  `${column} <> '' and ${column} = concat_ws(' ', ${scopes
    .map(
      (scope) =>
        `case when '${scope}' = any(string_to_array(${column}, ' ')) then '${scope}' end`,
    )
    .join(', ')})`;

async function dropLegacyScopeCheck(db, table) {
  const result = await db.raw(
    `select conname from pg_catalog.pg_constraint
      where conrelid = ?::regclass and contype = 'c' and conkey =
        array[(select attnum from pg_catalog.pg_attribute where attrelid = ?::regclass and attname = 'scope')]`,
    [`public.${table}`, `public.${table}`],
  );
  if (result.rows.length !== 1)
    throw new Error('Unexpected legacy OAuth scope constraint');
  await db.raw('alter table public.?? drop constraint ??', [
    table,
    result.rows[0].conname,
  ]);
}

exports.up = async function up(db) {
  for (const table of ['lapse_integration_grants', 'lapse_integration_codes']) {
    await dropLegacyScopeCheck(db, table);
    await db.raw(
      `alter table public.?? alter column scope type varchar(128),
      add constraint lapse_item_scopes check (${checkedScopes('scope')}),
      add column resource_version smallint not null default 1 check (resource_version in (1, 2)),
      add constraint lapse_legacy_read_only check (resource_version = 2 or scope = 'items:read')`,
      [table],
    );
  }
  await db.raw(`alter table public.lapse_integration_clients add column allowed_scope varchar(128)
    not null default 'items:read' check (${checkedScopes('allowed_scope')})`);
  await db.raw(`alter table public.lapse_integration_refresh add column scope varchar(128)
    check (${checkedScopes('scope')})`);
  await db.raw(
    'alter table public.lapse_integration_audit add column item_id uuid',
  );
  await db.raw(`
    create table public.lapse_integration_item_requests (
      user_id uuid not null references public.master_users(id) on delete cascade,
      client_id varchar(80) not null references public.lapse_integration_clients(id) on delete restrict,
      key_digest char(64) not null,
      request_digest char(64) not null,
      response jsonb,
      created_at timestamptz not null default now(),
      primary key(user_id, client_id, key_digest)
    );
    alter table public.lapse_integration_item_requests enable row level security;
    revoke all on table public.lapse_integration_item_requests from public;
  `);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    if (await db('pg_roles').where({ rolname: role }).first('rolname'))
      await db.raw(
        'revoke all on table public.lapse_integration_item_requests from ??',
        [role],
      );
  }
};

exports.down = async function down(db) {
  for (const table of ['lapse_integration_grants', 'lapse_integration_codes']) {
    if (await db(table).whereNot('scope', 'items:read').first())
      throw new Error(
        'Remove write grants and outstanding write codes before rollback',
      );
  }
  if (await db('lapse_integration_item_requests').first())
    throw new Error(
      'Integration request history must be retained for retry safety',
    );
  await db.schema
    .withSchema('public')
    .dropTable('lapse_integration_item_requests');
  await db.raw(
    'alter table public.lapse_integration_refresh drop column scope',
  );
  await db.raw(
    'alter table public.lapse_integration_audit drop column item_id',
  );
  await db.raw(
    'alter table public.lapse_integration_clients drop column allowed_scope',
  );
  for (const table of ['lapse_integration_grants', 'lapse_integration_codes'])
    await db.raw(
      `alter table public.?? drop constraint lapse_item_scopes,
      drop constraint lapse_legacy_read_only, drop column resource_version,
      alter column scope type varchar(24), add check (scope = 'items:read')`,
      [table],
    );
};
