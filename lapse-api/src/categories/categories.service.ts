import { Injectable, Inject } from '@nestjs/common';
import { withImages } from '../catalog-images.js';
import type { Knex } from 'knex';

import { DATABASE } from '../database/database.js';

@Injectable()
export class CategoriesService {
  constructor(
    @Inject(DATABASE)
    private readonly db: Knex,
  ) {}

  async findAll(kind: 'EXPIRATION' | 'EVENT' | 'ALL' = 'EXPIRATION') {
    const rows = await this.db<{
      id: number;
      name: string;
      image_path: string | null;
    }>('master_categories')
      .select('id', 'name', 'image_path')
      .where('is_active', true)
      .whereExists(
        this.db('master_category_item_types as t')
          .select('t.mc_id')
          .whereRaw('t.mc_id=master_categories.id')
          .modify((query) => {
            if (kind !== 'ALL') query.where('t.item_kind', kind);
          })
          .where('t.is_active', true),
      )
      .orderByRaw('CASE WHEN lower(btrim(name)) = ? THEN 1 ELSE 0 END', [
        'others',
      ])
      .orderBy('id');
    return Promise.all(rows.map((row) => withImages(row, this.db)));
  }
}
