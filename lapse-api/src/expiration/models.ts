import type { Schedule } from './calendar.js';
export type UserItemRow = Schedule & {
  id: string;
  user_id: string;
  mi_id: string | number | null;
  mc_id: number;
  item_name: string;
  notes?: string | null;
  notification_message?: string | null;
  item_kind?: 'EXPIRATION' | 'EVENT';
  version?: number | string;
  schedule_revision?: number;
  image_path?: string | null;
  category_image_path?: string | null;
  category_name?: string;
  updated_at?: Date;
  created_at?: Date;
};
