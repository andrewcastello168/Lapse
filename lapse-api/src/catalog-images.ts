import type { Knex } from 'knex';

type ImageRow = {
  image_path?: string | null;
  category_image_path?: string | null;
};
const bucket = 'lapse-bucket';
type ImageVersions = ReadonlyMap<string, number>;
const versionSnapshots = new WeakMap<
  Knex,
  { expiresAt: number; versions: Promise<ImageVersions> }
>();

async function readImageVersions(db: Knex): Promise<ImageVersions> {
  const paths = db('master_categories')
    .select('image_path')
    .whereNotNull('image_path')
    .union(db('master_items').select('image_path').whereNotNull('image_path'));
  const objects = await db<{ name: string; updated_at: Date }>(
    'storage.objects',
  )
    .select('name', 'updated_at')
    .where('bucket_id', bucket)
    .whereIn('name', paths);
  return new Map(
    objects.map(({ name, updated_at }) => [name, updated_at.getTime()]),
  );
}

function imageVersions(db: Knex): Promise<ImageVersions> {
  const cached = versionSnapshots.get(db);
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.versions;
  const versions = Promise.resolve()
    // Contain optional metadata failures inside a savepoint for transaction callers.
    .then(() =>
      db.isTransaction
        ? db.transaction(readImageVersions)
        : readImageVersions(db),
    )
    // Image URLs still work when Storage metadata is unavailable, including local PostgreSQL.
    .catch(() => cached?.versions ?? new Map<string, number>());
  versionSnapshots.set(db, { expiresAt: now + 60_000, versions });
  return versions;
}

export async function imageUrl(
  path?: string | null,
  version?: number,
): Promise<string | null> {
  if (!path) return null;
  const base = process.env.SUPABASE_URL?.replace(/\/$/, '');
  if (!base) throw new Error('SUPABASE_URL must be configured');
  const encoded = path
    .replace(/^\/+/, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
  if (process.env.STORAGE_BUCKET_PUBLIC !== 'false') {
    const url = `${base}/storage/v1/object/public/${bucket}/${encoded}`;
    return version === undefined ? url : `${url}?v=${version}`;
  }
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key)
    throw new Error(
      'Private storage requires authorized delivery configuration',
    );
  const response = await fetch(
    `${base}/storage/v1/object/sign/${bucket}/${encoded}`,
    {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: 3600 }),
    },
  );
  if (!response.ok) throw new Error('Unable to authorize catalog image');
  const result = (await response.json()) as { signedURL: string };
  return `${base}/storage/v1${result.signedURL}`;
}
export async function withImages<T extends ImageRow>(row: T, db?: Knex) {
  const primary = row.image_path || row.category_image_path;
  const versions =
    db && primary && process.env.STORAGE_BUCKET_PUBLIC !== 'false'
      ? await imageVersions(db)
      : undefined;
  const resolve = (path?: string | null) =>
    imageUrl(path, versions?.get(path ?? ''));
  const image = resolve(primary);
  const fallback =
    primary === row.category_image_path
      ? image
      : resolve(row.category_image_path);
  const [image_url, category_image_url] = await Promise.all([image, fallback]);
  return {
    ...row,
    image_url,
    category_image_url,
  };
}
