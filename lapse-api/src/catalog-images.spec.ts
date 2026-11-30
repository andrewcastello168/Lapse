import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { imageUrl, withImages } from './catalog-images.js';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
describe('catalog image delivery', () => {
  it('preserves exact filenames and encodes individual path segments', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('STORAGE_BUCKET_PUBLIC', 'true');
    expect(await imageUrl('master-items/Netflix Premium (ID).png')).toBe(
      'https://example.supabase.co/storage/v1/object/public/lapse-bucket/master-items/Netflix%20Premium%20(ID).png',
    );
  });
  it('uses category fallback and returns null for missing artwork', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    const result = await withImages({
      image_path: null,
      category_image_path: 'exact/category.webp',
    });
    expect(result.image_url).toBe(result.category_image_url);
    expect(await imageUrl(null)).toBeNull();
  });
  it('changes the URL only for replaced files and shares one metadata read', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('STORAGE_BUCKET_PUBLIC', 'true');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(120_000);
    const item = {
      image_path: 'master-items/meeting.png',
      category_image_path: 'master-categories/work.png',
    };
    const records = (itemVersion: number) => [
      { name: item.image_path, updated_at: new Date(itemVersion) },
      { name: item.category_image_path, updated_at: new Date(1000) },
    ];
    const read = vi
      .fn()
      .mockResolvedValueOnce(records(2000))
      .mockResolvedValueOnce(records(3000));
    const storage = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      whereIn: read,
    };
    const paths = {
      select: vi.fn().mockReturnThis(),
      whereNotNull: vi.fn().mockReturnThis(),
      union: vi.fn().mockReturnThis(),
    };
    const db = vi.fn((table: string) =>
      table === 'storage.objects' ? storage : paths,
    ) as unknown as Knex;
    const [first, category] = await Promise.all([
      withImages(item, db),
      withImages({ image_path: item.category_image_path }, db),
    ]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(first.image_url).toMatch(/meeting\.png\?v=2000$/);
    expect(first.category_image_url).toBe(category.image_url);
    vi.setSystemTime(180_001);
    const replaced = await withImages(item, db);
    expect(read).toHaveBeenCalledTimes(2);
    expect(replaced.image_url).toMatch(/meeting\.png\?v=3000$/);
    expect(replaced.category_image_url).toBe(first.category_image_url);
  });
  it('never serves assumed public URLs for a configured private bucket', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('STORAGE_BUCKET_PUBLIC', 'false');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    await expect(imageUrl('private.png')).rejects.toThrow('authorized');
  });
});
