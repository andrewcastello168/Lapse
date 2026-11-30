export type ExpiryType = "ONCE" | "NEVER" | "RECURRING";
export type RenewalMode = "AUTOMATIC" | "MANUAL";
export type ExpirationStatus =
  "NO_EXPIRY" | "OVERDUE" | "DUE_TODAY" | "EXPIRING_SOON" | "UPCOMING";
export type Category = {
  id: number | string;
  name: string;
  image_path?: string | null;
  image_url?: string | null;
};
export type MasterItem = Category & {
  defaults?: {
    repeatMode?: "ONCE" | "RECURRING";
    recurrenceYears?: number;
    allDay?: boolean;
    durationMinutes?: number;
  };
  expiry_date?: string | null;
  mc_id: number | string;
  category_image_url?: string | null;
  expiry_type?: ExpiryType;
  recurrence_years?: number | null;
  recurrence_months?: number | null;
  recurrence_days?: number | null;
  renewal_mode?: RenewalMode | null;
};
export type UserItem = {
  item_kind?: "EXPIRATION";
  notes?: string | null;
  notification_message?: string | null;
  version?: number | string;
  id: string;
  user_id?: string;
  mi_id?: number | string | null;
  mc_id: number | string;
  item_name: string;
  expiry_type: ExpiryType;
  expiry_date: string | null;
  recurrence_years: number | null;
  recurrence_months: number | null;
  recurrence_days: number | null;
  renewal_mode: RenewalMode | null;
  renewed_through: string | null;
  effective_expiry_date: string | null;
  next_scheduled_date: string | null;
  days_remaining: number | null;
  expiration_status: ExpirationStatus;
  can_renew: boolean;
  image_url?: string | null;
  category_image_url?: string | null;
  image_path?: string | null;
  category_image_path?: string | null;
  category_name?: string;
};
export type TimelineOccurrence = {
  endDate?: string;
  itemKind?: "EXPIRATION" | "EVENT";
  startsAt?: string;
  endsAt?: string | null;
  allDay?: boolean;
  timezone?: string;
  occurrenceKey?: string;
  userItemId: string;
  masterItemId?: string | number | null;
  categoryId: string | number;
  itemName: string;
  expiryType: ExpiryType;
  occurrenceDate: string;
  projected: boolean;
  renewalMode?: RenewalMode | null;
  image_url?: string | null;
  category_image_url?: string | null;
};
export type TimelinePage = {
  from: string;
  to: string;
  total: number;
  itemCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  data: TimelineOccurrence[];
};
export type Reminder = {
  title?: string;
  body?: string;
  id: string;
  itemId: string;
  itemName: string;
  occurrenceDate: string;
  offset: number;
  scheduledAt: string;
};
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  timezone?: string | null;
};
export type AuthSession = {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
};
export type ItemInput = {
  notes?: string | null;
  notificationMessage?: string | null;
  expectedVersion?: number;
  miId?: number | string;
  mcId?: number | string;
  itemName?: string;
  expiryType: ExpiryType;
  expiryDate?: string;
  recurrenceYears?: number;
  recurrenceMonths?: number;
  recurrenceDays?: number;
  renewalMode?: RenewalMode;
  resetConfirmation?: boolean;
  expectedRenewedThrough?: string;
  reminderTimes?: number[];
};
export type EventInput = {
  startDate: string;
  startTime?: string | null;
  endDate?: string | null;
  endTime?: string | null;
  timezone: string;
  allDay: boolean;
  reminderTime?: string | null;
  foldPolicy?: "EARLIER" | "LATER";
  location?: string | null;
  meetingUrl?: string | null;
};
export type EventOccurrence = {
  index: number;
  occurrenceKey: string;
  startDate: string;
  endDate: string;
  startsAt: string;
  endsAt: string | null;
  status: "UPCOMING" | "ONGOING" | "ENDED";
};
export type EventItem = Pick<
  UserItem,
  | "id"
  | "user_id"
  | "mi_id"
  | "mc_id"
  | "item_name"
  | "notes"
  | "notification_message"
  | "image_url"
  | "category_image_url"
  | "category_name"
  | "recurrence_years"
  | "recurrence_months"
  | "recurrence_days"
> & {
  item_kind: "EVENT";
  version: string | number;
  schedule_revision: number;
  reminder_times?: number[] | null;
  expiry_type: "ONCE" | "RECURRING";
  event: {
    start_date: string;
    start_time: string | null;
    timezone: string;
    all_day: boolean;
    duration_seconds: number | null;
    duration_days: number | null;
    all_day_reminder_time: string | null;
    fold_policy: "EARLIER" | "LATER";
    location: string | null;
    meeting_url: string | null;
  };
  event_status: "UPCOMING" | "ONGOING" | "ENDED";
  current_occurrences: EventOccurrence[];
  next_occurrence: EventOccurrence | null;
  original_occurrence: EventOccurrence | null;
  anchor_occurrence: EventOccurrence | null;
};
export type TrackedItem = UserItem | EventItem;
export const isEvent = (item: TrackedItem): item is EventItem =>
  item.item_kind === "EVENT";
export const needsAttention = (item: TrackedItem): boolean =>
  !isEvent(item) &&
  ["OVERDUE", "DUE_TODAY", "EXPIRING_SOON"].includes(item.expiration_status);
export type EventItemInput = {
  itemKind: "EVENT";
  miId?: number | string;
  mcId?: number | string;
  itemName?: string;
  repeatMode: "ONCE" | "RECURRING";
  recurrenceYears?: number;
  recurrenceMonths?: number;
  recurrenceDays?: number;
  event: EventInput;
  notes?: string | null;
  notificationMessage?: string | null;
  expectedVersion?: number;
  reminderTimes?: number[] | null;
};
