// Local test baseline reconstructed from the inspected pre-Knex master schema.
// No production credentials or records. Only used by test-local-db.mjs.
exports.up = async (db) => {
  await db.raw(`DO $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
    END $$;
    CREATE TYPE public.renewal_mode AS ENUM('AUTOMATIC','MANUAL');
    CREATE TABLE master_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name varchar(100) NOT NULL,password varchar NOT NULL,
      email varchar(255),is_active boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE master_categories(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name varchar(100) UNIQUE NOT NULL,
      image_path text,is_active boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE master_items(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,mc_id integer NOT NULL REFERENCES master_categories(id),
      name varchar(100) NOT NULL,image_path text,is_active boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE user_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES master_users(id),
      item_name varchar(255) NOT NULL,expiry_type varchar(20) NOT NULL,expiry_date date,recurrence_years integer,recurrence_months integer,recurrence_days integer,
      renewal_mode public.renewal_mode,renewed_through date,mi_id bigint REFERENCES master_items(id) ON DELETE SET NULL,
      mc_id integer NOT NULL REFERENCES master_categories(id),is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_expiry_type CHECK(expiry_type IN ('ONCE','RECURRING','NEVER')),
      CONSTRAINT master_user_items_expiry_type_check CHECK(expiry_type IN ('ONCE','RECURRING','NEVER')),
      CONSTRAINT chk_expiry_rules CHECK((expiry_type='ONCE' AND expiry_date IS NOT NULL AND recurrence_years IS NULL AND recurrence_months IS NULL AND recurrence_days IS NULL)
        OR (expiry_type='NEVER' AND expiry_date IS NULL AND recurrence_years IS NULL AND recurrence_months IS NULL AND recurrence_days IS NULL)
        OR (expiry_type='RECURRING' AND expiry_date IS NOT NULL)));
    CREATE INDEX idx_master_items_mc_id ON master_items(mc_id);
    CREATE INDEX idx_user_items_user_active ON user_items(user_id,is_active);
    CREATE INDEX idx_user_items_user_expiry ON user_items(user_id,expiry_date);
    CREATE TABLE master_refresh_tokens(refresh_token_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES master_users(id),
      family_id uuid NOT NULL,token_hash text UNIQUE NOT NULL,expires_at timestamptz NOT NULL,revoked_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX idx_refresh_tokens_user_id ON master_refresh_tokens(user_id);
    CREATE INDEX idx_refresh_tokens_family_id ON master_refresh_tokens(family_id)`);
  for (const [i, name] of [
    'Identity',
    'Legal',
    'Others',
    'Subscription',
    'Vehicle',
    'Finance',
    'Insurance',
    'Membership',
    'Property',
    'Travel',
  ].entries())
    await db.raw(
      'INSERT INTO master_categories(id,name,image_path) OVERRIDING SYSTEM VALUE VALUES(?,?,?)',
      [i + 1, name, 'master-categories/' + name.toLowerCase() + '.png'],
    );
  for (const [id, mc_id, name] of [
    [3, 1, 'KTP'],
    [6, 1, 'Passport'],
    [16, 1, 'BPJS Card'],
    [38, 1, 'SIM'],
    [2, 2, 'Kontrak'],
    [27, 2, 'Izin Usaha'],
    [32, 2, 'Lisensi'],
    [34, 2, 'Perjanjian'],
    [37, 2, 'Sertifikat'],
    [1, 4, 'Disney+'],
    [4, 4, 'Netflix'],
    [8, 4, 'Spotify'],
    [10, 4, 'YouTube Premium'],
    [11, 4, 'Amazon Prime'],
    [12, 4, 'Apple Music'],
    [19, 4, 'ChatGPT Plus'],
    [23, 4, 'Google One'],
    [25, 4, 'iCloud+'],
    [5, 5, 'Pajak Kendaraan'],
    [7, 5, 'SIM'],
    [9, 5, 'STNK'],
    [18, 5, 'BPKB'],
    [30, 5, 'KIR'],
    [22, 6, 'Deposito'],
    [28, 6, 'Kartu Debit'],
    [29, 6, 'Kartu Kredit'],
    [35, 6, 'Pinjaman'],
    [13, 7, 'Asuransi Jiwa'],
    [14, 7, 'Asuransi Kendaraan'],
    [15, 7, 'Asuransi Kesehatan'],
    [17, 7, 'BPJS Kesehatan'],
    [20, 8, 'Club Membership'],
    [24, 8, 'Gym'],
    [36, 8, 'Professional Membership'],
    [26, 9, 'Izin Bangunan'],
    [31, 9, 'Kontrak Sewa'],
    [33, 9, 'PBB'],
    [39, 10, 'SIM Internasional'],
    [40, 10, 'Travel Insurance'],
    [41, 10, 'Visa'],
  ])
    await db.raw(
      'INSERT INTO master_items(id,mc_id,name) OVERRIDING SYSTEM VALUE VALUES(?,?,?)',
      [id, mc_id, name],
    );
  await db.raw(
    "SELECT setval(pg_get_serial_sequence('master_categories','id'),10,true),setval(pg_get_serial_sequence('master_items','id'),41,true)",
  );
  const user = '11111111-1111-4111-8111-111111111111';
  await db('master_users').insert({
    id: user,
    name: 'Local legacy fixture',
    email: 'legacy@example.test',
    password: 'unused-fixture-hash',
  });
  await db('user_items').insert([
    {
      id: '22222222-2222-4222-8222-222222222221',
      user_id: user,
      mc_id: 1,
      mi_id: 6,
      item_name: 'Passport',
      expiry_type: 'ONCE',
      expiry_date: '2027-01-01',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      user_id: user,
      mc_id: 1,
      mi_id: 3,
      item_name: 'KTP',
      expiry_type: 'NEVER',
    },
    {
      id: '22222222-2222-4222-8222-222222222223',
      user_id: user,
      mc_id: 5,
      mi_id: 9,
      item_name: 'STNK',
      expiry_type: 'RECURRING',
      expiry_date: '2025-02-01',
      recurrence_years: 0,
      recurrence_months: 1,
      recurrence_days: 0,
      renewal_mode: 'MANUAL',
      renewed_through: '2025-03-01',
    },
  ]);
};
