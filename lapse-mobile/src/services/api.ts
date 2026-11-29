import type {
  AuthSession,
  Category,
  MasterItem,
  Reminder,
  SessionUser,
  TimelinePage,
  UserItem,
  ItemInput,
  TrackedItem,
  EventItem,
  EventItemInput,
} from "@/types/models";
import { clearSession, writeSession } from "@/utils/storage";
import { apiEndpoint as baseUrl } from "./api-endpoint";
let session: AuthSession | null = null;
let selectedTimezone =
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
let generation = 0;
let refreshPromise: Promise<void> | null = null;
const listeners = new Set<(value: AuthSession | null) => void>();
const changes = new Set<
  (change: { itemId?: string; cancelReminders?: boolean }) => void
>();
const reads = new Map<string, { promise: Promise<unknown>; expires: number }>();
function invalidateReads(itemsOnly = false) {
  for (const key of reads.keys())
    if (
      !itemsOnly ||
      (!key.includes("/categories") &&
        !key.includes("/catalog") &&
        !key.includes("/items?"))
    )
      reads.delete(key);
}
export const refreshItemReads = () => invalidateReads(true);
export const setApiTimezone = (value: string) => {
  selectedTimezone = value;
};
export const subscribeSession = (
  listener: (value: AuthSession | null) => void,
) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const subscribeItems = (
  listener: (change: { itemId?: string; cancelReminders?: boolean }) => void,
) => {
  changes.add(listener);
  return () => {
    changes.delete(listener);
  };
};
export function setSession(value: AuthSession | null) {
  if (value?.user.id !== session?.user.id) invalidateReads();
  if (
    value?.user.id !== session?.user.id ||
    value?.accessToken !== session?.accessToken ||
    value?.refreshToken !== session?.refreshToken
  )
    generation++;
  session = value;
  listeners.forEach((fn) => fn(value));
}
export const getSession = () => session;
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
async function refresh() {
  if (refreshPromise) return refreshPromise;
  const current = session;
  const version = generation;
  if (!current) throw new ApiError("Sign in to continue", 401);
  refreshPromise = (async () => {
    try {
      const tokens = await request<{
        accessToken: string;
        refreshToken: string;
      }>(
        "/auth/refresh",
        {
          method: "POST",
          body: JSON.stringify({ refreshToken: current.refreshToken }),
        },
        false,
      );
      if (generation !== version) return;
      session = { ...session!, ...tokens };
      await writeSession(session);
      listeners.forEach((fn) => fn(session));
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        generation === version
      ) {
        setSession(null);
        await clearSession();
      }
      throw error;
    }
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}
function request<T>(
  path: string,
  init: RequestInit = {},
  retry = true,
  origin = baseUrl,
  timeoutMs = 8000,
): Promise<T> {
  const cacheable =
    retry &&
    !!session &&
    origin === baseUrl &&
    (init.method ?? "GET") === "GET" &&
    !path.startsWith("/auth/");
  if (!cacheable) return transport<T>(path, init, retry, origin, timeoutMs);
  const zone =
    (init.headers as Record<string, string> | undefined)?.["X-Timezone"] ??
    selectedTimezone;
  const key = JSON.stringify([session?.user.id, zone, path]);
  const now = Date.now();
  const existing = reads.get(key);
  if (existing && existing.expires > now) return existing.promise as Promise<T>;
  const entry = {
    promise: transport<T>(path, init, retry, origin, timeoutMs),
    expires: Infinity,
  };
  reads.set(key, entry);
  void entry.promise.then(
    () => {
      entry.expires =
        Date.now() +
        (/^\/(categories|items\?|v2\/catalog)/.test(path) ? 600000 : 45000);
      if (reads.size > 200) {
        const oldest = reads.keys().next().value;
        if (oldest !== undefined) reads.delete(oldest);
      }
    },
    () => {
      if (reads.get(key) === entry) reads.delete(key);
    },
  );
  return entry.promise;
}
async function transport<T>(
  path: string,
  init: RequestInit = {},
  retry = true,
  origin = baseUrl,
  timeoutMs = 8000,
): Promise<T> {
  if (!origin)
    throw new ApiError("Unable to connect to the server. Please try again.", 0);
  const token = session?.accessToken;
  const version = generation;
  const send = async () => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          const response = await fetch(`${origin}${path}`, {
            ...init,
            signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              "X-Timezone": selectedTimezone,
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
              ...init.headers,
            },
          });
          // Keep response body reads inside the timeout too.
          const body: unknown = await response.json().catch(() => null);
          return {
            status: response.status,
            ok: response.ok,
            json: async () => body,
          };
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(
              new ApiError(
                "Unable to connect to the server. Please try again.",
                0,
              ),
            );
          }, timeoutMs);
        }),
      ]);
    } catch {
      throw new ApiError(
        "Unable to connect to the server. Please try again.",
        0,
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  // Retry a safe GET once. Never replay a credential, refresh or mutation POST
  // after an ambiguous transport failure; retrying login is an explicit user action.
  let response;
  try {
    response = await send();
  } catch (error) {
    if ((init.method ?? "GET") !== "GET" || generation !== version) throw error;
    response = await send();
  }

  if (
    response.status === 401 &&
    retry &&
    session?.refreshToken &&
    !path.startsWith("/auth/login") &&
    !path.startsWith("/auth/signup")
  ) {
    if (generation !== version)
      throw new ApiError("Your session changed. Please try again", 401);
    if (session.accessToken === token) await refresh();
    return request<T>(path, init, false, origin, timeoutMs);
  }
  if (!response.ok) {
    const body = ((await response.json().catch(() => null)) ?? {}) as {
      message?: string | string[];
    };
    throw new ApiError(
      response.status >= 500
        ? path === "/auth/forgot-password"
          ? "Password reset email is unavailable right now. Please try again later."
          : "Service temporarily unavailable. Please try again later"
        : Array.isArray(body.message)
          ? body.message.join(", ")
          : (body.message ?? "Request failed"),
      response.status,
    );
  }
  return response.json() as Promise<T>;
}
async function mutation<T>(path: string, method: string, body?: unknown) {
  const owner = session?.user.id;
  const result = await request<T>(path, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (session?.user.id !== owner) return result;
  refreshItemReads();
  const parts = path.split("/").filter(Boolean);
  const itemId =
    parts[0] === "v2"
      ? (parts[2] ?? (result as { id?: string })?.id)
      : (parts[1] ?? (result as { id?: string })?.id);
  changes.forEach((fn) =>
    fn({
      itemId,
      cancelReminders:
        method === "DELETE" ||
        (body as { mode?: string } | undefined)?.mode === "DISABLED",
    }),
  );
  return result;
}
const edgeOrigin = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? "").replace(
  /\/$/,
  "",
);
export const notificationRequest = <T>(
  action: string,
  body: Record<string, unknown> = {},
  timeoutMs = 8000,
) =>
  request<T>(
    "/functions/v1/notifications",
    { method: "POST", body: JSON.stringify({ action, ...body }) },
    true,
    edgeOrigin,
    timeoutMs,
  );
let preferenceWrite: Promise<unknown> = Promise.resolve();
function saveNotificationPreferences(body: {
  enabled: boolean;
  offsets: number[];
  hour: number;
  timezone: string;
  eventTimedOffsetsMinutes?: number[];
  eventAllDayOffsetsDays?: number[];
}) {
  const owner = session?.user.id;
  const snapshot = { ...body, offsets: [...body.offsets] };
  const next = preferenceWrite
    .catch(() => {})
    .then(() => {
      if (!owner || session?.user.id !== owner)
        throw new ApiError("Your session changed. Please try again", 401);
      return notificationRequest("save-preferences", { preferences: snapshot });
    });
  preferenceWrite = next;
  return next;
}
export const api = {
  notificationPreferences: () =>
    notificationRequest<{
      configured: boolean;
      initialized: boolean;
      enabled: boolean;
      offsets: number[];
      hour: number;
      timezone: string;
      event_timed_offsets_minutes?: number[];
      event_all_day_offsets_days?: number[];
    }>("preferences", { protocolVersion: 2 }),
  saveNotificationPreferences,
  registerDevice: (body: {
    id: string;
    token: string;
    enabled: boolean;
    preferences: {
      enabled: boolean;
      offsets: number[];
      hour: number;
      timezone: string;
    };
  }) =>
    notificationRequest<{
      registered: boolean;
      configured: boolean;
      protocolVersion?: number;
    }>("register", {
      deviceId: body.id,
      protocolVersion: 2,
      token: body.token,
      enabled: body.enabled,
      preferences: body.preferences,
    }),
  removeDevice: (id: string) =>
    notificationRequest("unregister", { deviceId: id }),
  setScheduledHandoff: (deviceId: string, ready: boolean) =>
    notificationRequest<{ ready: boolean }>("handoff", {
      deviceId,
      protocolVersion: 2,
      ready,
    }),
  notificationInbox: () =>
    notificationRequest<{
      unread: number;
      data: {
        id: string;
        item_id: string | null;
        title: string;
        body: string;
        created_at: string;
        read_at: string | null;
      }[];
    }>("inbox"),
  readNotification: (id?: string) =>
    notificationRequest("read", id ? { id } : {}),
  itemNotificationPreferences: (id: string) =>
    request<{ mode: string; offsets: number[] }>(`/notifications/items/${id}`),
  saveItemNotificationPreferences: (
    id: string,
    body: { mode: string; offsets: number[] },
  ) =>
    mutation(`/notifications/items/${id}`, "PATCH", {
      mode: body.mode,
      offsets: body.offsets,
    }),
  signup: (body: { name: string; email: string; password: string }) =>
    request<{ message: string; user: SessionUser }>(
      "/auth/signup",
      { method: "POST", body: JSON.stringify(body) },
      false,
    ),
  login: (body: { email: string; password: string }) =>
    request<AuthSession>(
      "/auth/login",
      { method: "POST", body: JSON.stringify(body) },
      false,
    ),
  logout: () =>
    session
      ? request(
          "/auth/logout",
          {
            method: "POST",
            body: JSON.stringify({ refreshToken: session.refreshToken }),
          },
          false,
        )
      : Promise.resolve(),
  forgotPassword: (email: string) =>
    request<{ message: string }>(
      "/auth/forgot-password",
      { method: "POST", body: JSON.stringify({ email }) },
      false,
      baseUrl,
      30000,
    ),
  resetPassword: (token: string, password: string) =>
    request<{ message: string }>(
      "/auth/reset-password",
      { method: "POST", body: JSON.stringify({ token, password }) },
      false,
    ),
  me: () => request<SessionUser>("/auth/me"),
  profile: (body: { name?: string; timezone?: string }) =>
    request<SessionUser>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ message: string }>("/auth/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  trackedItems: async (timezone?: string) => {
    const data: TrackedItem[] = [];
    let more = true;
    while (more) {
      const page = await request<{ data: TrackedItem[]; hasMore: boolean }>(
        `/v2/user-items?limit=1000&offset=${data.length}`,
        { headers: timezone ? { "X-Timezone": timezone } : {} },
      );
      data.push(...page.data);
      more = page.hasMore;
      if (more && !page.data.length)
        throw new ApiError("Unable to load more items", 500);
    }
    return data;
  },
  trackedItem: (id: string, timezone?: string) =>
    request<TrackedItem>(`/v2/user-items/${encodeURIComponent(id)}`, {
      headers: timezone ? { "X-Timezone": timezone } : {},
    }),
  catalogCategories: async () => {
    const [a, b] = await Promise.all([
      request<Category[]>("/categories"),
      request<Category[]>("/v2/catalog?kind=EVENT"),
    ]);
    return [...new Map([...a, ...b].map((c) => [String(c.id), c])).values()];
  },
  eventCategories: () => request<Category[]>("/v2/catalog?kind=EVENT"),
  eventTemplates: (categoryId: number | string) =>
    request<MasterItem[]>(`/v2/catalog?kind=EVENT&categoryId=${categoryId}`),
  createEvent: (body: EventItemInput) =>
    mutation<EventItem>("/v2/user-items", "POST", body),
  updateEvent: (id: string, body: Partial<EventItemInput>) =>
    mutation<EventItem>(
      `/v2/user-items/${encodeURIComponent(id)}`,
      "PATCH",
      body,
    ),
  deleteTrackedItem: (id: string) =>
    mutation<{ deleted: boolean }>(
      `/v2/user-items/${encodeURIComponent(id)}`,
      "DELETE",
    ),
  eventReminderPreferences: (id: string) =>
    request<{
      mode: string;
      event_offsets: { unit: "DAY" | "MINUTE"; value: number }[];
    }>(`/v2/user-items/${id}/reminders`),
  saveEventReminderPreferences: (
    id: string,
    body: {
      mode: string;
      eventOffsets: { unit: "DAY" | "MINUTE"; value: number }[];
    },
  ) => mutation(`/v2/user-items/${id}/reminders`, "PATCH", body),
  localReminders: (
    offsets: number[],
    hour: number,
    timezone: string,
    eventMinutes?: number[],
    allDayDays?: number[],
  ) =>
    request<{ data: Reminder[] }>(
      `/v2/reminders?offsets=${offsets.join(",")}&hour=${hour}${eventMinutes ? "&eventMinutes=" + eventMinutes.join(",") : ""}${allDayDays ? "&allDayDays=" + allDayDays.join(",") : ""}`,
      { headers: { "X-Timezone": timezone } },
    ),
  categories: () => request<Category[]>("/categories"),
  items: (categoryId?: number | string, search?: string) =>
    request<MasterItem[]>(
      `/items?${new URLSearchParams({ ...(categoryId ? { categoryId: String(categoryId) } : {}), ...(search ? { search } : {}) })}`,
    ),
  userItems: (timezone?: string) =>
    request<UserItem[]>("/user-items", {
      headers: timezone ? { "X-Timezone": timezone } : {},
    }),
  preview: (body: Partial<ItemInput>, timezone?: string) =>
    request<
      Pick<
        UserItem,
        | "effective_expiry_date"
        | "next_scheduled_date"
        | "days_remaining"
        | "expiration_status"
        | "can_renew"
      >
    >("/user-items/preview", {
      method: "POST",
      body: JSON.stringify(body),
      headers: timezone ? { "X-Timezone": timezone } : {},
    }),
  userItem: (id: string, timezone?: string) =>
    request<UserItem>(`/user-items/${encodeURIComponent(id)}`, {
      headers: timezone ? { "X-Timezone": timezone } : {},
    }),
  createItem: (body: ItemInput) =>
    mutation<UserItem>("/user-items", "POST", body),
  updateItem: (id: string, body: Partial<ItemInput>) =>
    mutation<UserItem>(`/user-items/${encodeURIComponent(id)}`, "PATCH", body),
  deleteItem: (id: string) =>
    mutation<{ deleted: boolean }>(
      `/user-items/${encodeURIComponent(id)}`,
      "DELETE",
    ),
  renew: (id: string, expected: string, newDate: string) =>
    mutation<UserItem>(`/user-items/${encodeURIComponent(id)}/renew`, "POST", {
      expected_expiry_date: expected,
      new_expiry_date: newDate,
    }),
  timeline: async (
    from?: string,
    to?: string,
    window = "3M",
    timezone?: string,
  ) => {
    const query = new URLSearchParams(from && to ? { from, to } : { window });
    let page = await request<TimelinePage>(`/v2/timeline?${query}`, {
      headers: timezone ? { "X-Timezone": timezone } : {},
    });
    const data = [...page.data];
    while (page.hasMore) {
      query.set("offset", String(data.length));
      page = await request<TimelinePage>(`/v2/timeline?${query}`, {
        headers: timezone ? { "X-Timezone": timezone } : {},
      });
      data.push(...page.data);
    }
    return { ...page, offset: 0, data };
  },
  reminders: (offset: number, hour: number, timezone?: string) =>
    request<{ timezone: string; horizon: string; data: Reminder[] }>(
      `/reminders?offset=${offset}&hour=${hour}`,
      { headers: timezone ? { "X-Timezone": timezone } : {} },
    ),
};
