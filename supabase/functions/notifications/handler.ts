import { notificationContent } from "../../../lapse-api/src/expiration/notification-content.ts";
import {
  eventReminders,
  type EventItem,
} from "../../../lapse-api/src/expiration/events.ts";
import {
  effectiveEventOffsets,
  nextDue,
  type EventPreferences,
  type ReminderRules,
} from "../../../lapse-api/src/notifications/item-reminder-plan.ts";
import {
  deliveryPlan,
  timezone,
  type CalendarItem,
  type DeliveryPreferences,
} from "../../../lapse-api/src/expiration/calendar.ts";
export type Env = {
  supabaseUrl: string;
  serviceKey: string;
  jwtSecret: string;
  cronSecret?: string;
  scheduledEnabled?: boolean;
  eventSchedulingEnabled?: boolean;
  expoAccessToken?: string;
};
type Claim = {
  id: string;
  deviceId: string;
  token?: string;
  title: string;
  body: string;
  itemId: string;
  test?: boolean;
  state?: string;
  replayed?: boolean;
};
type Result = {
  id: string;
  deviceId: string;
  state: string;
  ticket?: string;
  invalidToken?: boolean;
};
type Batch = {
  preferences: DeliveryPreferences & {
    user_id: string;
    item_cursor: string | null;
  };
  items: (CalendarItem & { notification_message?: string | null })[];
  devices: { id: string }[];
  overrides: { item_id: string; mode: string; offsets: number[] }[];
  lease: string;
};
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function preferences(value: unknown): EventPreferences {
  const p = value as
    | (Partial<DeliveryPreferences> & {
        eventTimedOffsetsMinutes?: number[];
        eventAllDayOffsetsDays?: number[];
      })
    | null;
  const offsets = (values: number[] | undefined, max: number) =>
    Array.isArray(values) &&
    values.length <= 10 &&
    new Set(values).size === values.length &&
    values.every((n) => Number.isInteger(n) && n >= 0 && n <= max);
  if (
    !p ||
    typeof p.enabled !== "boolean" ||
    !offsets(p.offsets, 365) ||
    (p.eventTimedOffsetsMinutes !== undefined &&
      !offsets(p.eventTimedOffsetsMinutes, 525600)) ||
    (p.eventAllDayOffsetsDays !== undefined &&
      !offsets(p.eventAllDayOffsetsDays, 365)) ||
    !Number.isInteger(p.hour) ||
    p.hour! < 0 ||
    p.hour! > 23 ||
    typeof p.timezone !== "string"
  )
    throw new Error("invalid preferences");
  timezone(p.timezone);
  // Select writable fields explicitly. Ownership always comes from the JWT.
  return {
    enabled: p.enabled,
    offsets: [...p.offsets!],
    hour: p.hour!,
    timezone: p.timezone,
    ...(p.eventTimedOffsetsMinutes === undefined
      ? {}
      : { event_timed_offsets_minutes: [...p.eventTimedOffsetsMinutes] }),
    ...(p.eventAllDayOffsetsDays === undefined
      ? {}
      : { event_all_day_offsets_days: [...p.eventAllDayOffsetsDays] }),
  };
}
export async function verifyJwt(
  token: string,
  secret: string,
  now = Date.now(),
): Promise<{ sub: string; ver: number }> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("invalid token");
  const decode = (value: string) =>
    Uint8Array.from(
      atob(value.replaceAll("-", "+").replaceAll("_", "/")),
      (c) => c.charCodeAt(0),
    );
  const header = JSON.parse(new TextDecoder().decode(decode(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(decode(parts[1])));
  if (
    header.alg !== "HS256" ||
    !uuid.test(payload.sub ?? "") ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= now / 1000 ||
    (payload.nbf !== undefined &&
      (!Number.isFinite(payload.nbf) || payload.nbf > now / 1000)) ||
    !Number.isInteger(payload.ver ?? 0)
  )
    throw new Error("invalid token");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      "HMAC",
      key,
      decode(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1]),
    ))
  )
    throw new Error("invalid token");
  return { sub: payload.sub, ver: payload.ver ?? 0 };
}
export function createNotificationsHandler(
  env: Env,
  transport: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  const db = async <T>(
    path: string,
    method = "GET",
    body?: unknown,
    prefer = "return=representation",
  ): Promise<T> => {
    const response = await transport(`${env.supabaseUrl}/rest/v1/${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        apikey: env.serviceKey,
        Authorization: `Bearer ${env.serviceKey}`,
        Prefer: prefer,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      const error = (await response.json().catch(() => ({}))) as {
        code?: string;
      };
      throw new Error(
        error.code === "P0002" ? "test cooldown" : "database unavailable",
      );
    }
    return (await response.json()) as T;
  };
  const rpc = <T>(name: string, body: unknown) =>
    db<T>("rpc/" + name, "POST", body);
  const results = (rows: Result[]) =>
    rpc("lapse_push_results", { p_rows: rows });
  const deliver = async (claims: Claim[]) => {
    const pending = claims.filter((c) => c.token && !c.replayed);
    if (!pending.length) return [];
    let statuses: Result[] = pending.map((c) => ({
      id: c.id,
      deviceId: c.deviceId,
      state: "unknown",
    }));
    try {
      const response = await transport("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(env.expoAccessToken
            ? { Authorization: `Bearer ${env.expoAccessToken}` }
            : {}),
        },
        body: JSON.stringify(
          pending.map((c) => ({
            to: c.token,
            title: c.title,
            body: c.body,
            channelId: "renewals",
            sound: "default",
            data: {
              lapse: true,
              test: !!c.test,
              reminderId: c.id,
              itemId: c.itemId,
            },
          })),
        ),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await response.json()) as {
        data?: { status: string; id?: string; details?: { error?: string } }[];
      };
      statuses = pending.map((c, i) => {
        const ticket = data.data?.[i];
        return {
          id: c.id,
          deviceId: c.deviceId,
          state:
            ticket?.status === "ok"
              ? "accepted"
              : !c.test &&
                  (response.status === 429 ||
                    ticket?.details?.error === "MessageRateExceeded")
                ? "retry"
                : ticket?.status === "error"
                  ? "failed"
                  : "unknown",
          ticket: ticket?.id,
          invalidToken: ticket?.details?.error === "DeviceNotRegistered",
        };
      });
    } catch {
      /* Unknown acceptance is never automatically resent. Persistent claims remain. */
    }
    await results(statuses);
    return statuses;
  };
  const receipts = async () => {
    const stale = await db<{ reminder_id: string; device_id: string }[]>(
      `notification_attempts?state=eq.claimed&updated_at=lt.${encodeURIComponent(new Date(Date.now() - 120000).toISOString())}&select=reminder_id,device_id&limit=100`,
    );
    if (stale.length)
      await results(
        stale.map((r) => ({
          id: r.reminder_id,
          deviceId: r.device_id,
          state: "unknown",
        })),
      );
    const before = new Date(Date.now() - 15 * 60000).toISOString();
    const rows = await db<
      {
        reminder_id: string;
        device_id: string;
        ticket: string;
        updated_at: string;
      }[]
    >(
      `notification_attempts?state=eq.accepted&updated_at=lt.${encodeURIComponent(before)}&or=(receipt_checked_at.is.null,receipt_checked_at.lt.${encodeURIComponent(before)})&select=reminder_id,device_id,ticket,updated_at&order=updated_at.asc&limit=100`,
    );
    const expired = rows.filter(
      (r) => Date.parse(r.updated_at) < Date.now() - 24 * 3600000,
    );
    if (expired.length)
      await results(
        expired.map((r) => ({
          id: r.reminder_id,
          deviceId: r.device_id,
          state: "receipt_unknown",
        })),
      );
    const pending = rows.filter((r) => !expired.includes(r));
    if (!pending.length) return;
    await rpc("lapse_push_receipt_checked", {
      p_rows: pending.map((r) => ({
        id: r.reminder_id,
        deviceId: r.device_id,
      })),
    });
    try {
      const response = await transport(
        "https://exp.host/--/api/v2/push/getReceipts",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(env.expoAccessToken
              ? { Authorization: `Bearer ${env.expoAccessToken}` }
              : {}),
          },
          body: JSON.stringify({ ids: pending.map((r) => r.ticket) }),
          signal: AbortSignal.timeout(6000),
        },
      );
      const { data } = (await response.json()) as {
        data?: Record<string, { status: string; details?: { error?: string } }>;
      };
      const known = pending.filter((r) => data?.[r.ticket]);
      if (known.length)
        await results(
          known.map((r) => ({
            id: r.reminder_id,
            deviceId: r.device_id,
            state: data![r.ticket].status === "ok" ? "receipt_ok" : "failed",
            invalidToken:
              data![r.ticket].details?.error === "DeviceNotRegistered",
          })),
        );
    } catch {
      /* Retry receipt polling on a future authorized run, not provider sends. */
    }
  };
  return async (request: Request): Promise<Response> => {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization,apikey,content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    const reply = (status: number, body: unknown) =>
      Response.json(body, {
        status,
        headers: { ...cors, "Cache-Control": "no-store" },
      });
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST")
      return reply(405, { message: "POST required" });
    if (
      !env.supabaseUrl.startsWith("https://") ||
      !env.serviceKey ||
      !env.jwtSecret
    )
      return reply(503, { message: "Remote notifications are not configured" });
    let body: Record<string, unknown>;
    try {
      const raw = await request.text();
      if (raw.length > 4096)
        return reply(413, { message: "Request too large" });
      body = JSON.parse(raw);
      if (!body || typeof body !== "object" || Array.isArray(body))
        throw new Error();
    } catch {
      return reply(400, { message: "Invalid request" });
    }
    const authorization = request.headers.get("authorization") ?? "";
    const configured = () =>
      body.protocolVersion === 2 &&
      !!env.scheduledEnabled &&
      !!env.eventSchedulingEnabled;
    if (body.action === "dispatch") {
      if (!env.cronSecret || authorization !== `Bearer ${env.cronSecret}`)
        return reply(401, { message: "Unauthorized" });
      if (!env.scheduledEnabled)
        return reply(409, {
          message:
            "Scheduled dispatch is disabled until physical-device verification",
        });
      if (body.protocolVersion === 2 && !env.eventSchedulingEnabled)
        return reply(409, {
          message:
            "Event dispatch is disabled until feature notification verification",
        });
      try {
        await receipts();
        let pages = 0,
          sent = 0;
        const deadline = Date.now() + 18000;
        // Event pointers are indexed and leased; each page is at most 10 devices ? 10 rules.
        if (body.protocolVersion === 2 && env.eventSchedulingEnabled) {
          while (pages < 5 && Date.now() < deadline) {
            const batch = await rpc<{
              item: EventItem;
              preferences: EventPreferences;
              rules: ReminderRules;
              devices: { id: string }[];
              moreDevices: boolean;
              cutoff: string;
              retryAt?: string | null;
              lease: string;
              generation: number;
            } | null>("lapse_event_batch", {});
            if (!batch) break;
            const offsets = effectiveEventOffsets(
              batch.item,
              batch.preferences,
              batch.rules,
            );
            const cutoff = Date.parse(batch.cutoff);
            const plan = offsets.length
              ? eventReminders(
                  batch.item,
                  offsets,
                  cutoff - 86400000,
                  cutoff,
                ).filter((p) => Date.parse(p.expiresAt) > now())
              : [];
            const rows = plan.flatMap((p) =>
              batch.devices.map((d) => ({ ...p, deviceId: d.id })),
            );
            const claims = rows.length
              ? await rpc<Claim[]>("lapse_event_claim", {
                  p_item: batch.item.id,
                  p_lease: batch.lease,
                  p_generation: batch.generation,
                  p_rows: rows,
                })
              : [];
            const status = await deliver(claims);
            sent += status.length;
            let next = nextDue(
              batch.item,
              batch.preferences,
              batch.rules,
              cutoff,
            );
            let retryAt = batch.retryAt ?? null;
            if (status.some((s) => s.state === "retry")) {
              const retry = new Date(now() + 60000).toISOString();
              if (!retryAt || retryAt > retry) retryAt = retry;
            }
            if (retryAt && (!next || next > retryAt)) next = retryAt;
            await rpc("lapse_event_finish", {
              p_item: batch.item.id,
              p_lease: batch.lease,
              p_generation: batch.generation,
              p_next: next,
              p_cursor: batch.moreDevices
                ? {
                    cutoff: batch.cutoff,
                    retryAt,
                    deviceAfter: batch.devices.at(-1)!.id,
                  }
                : null,
            });
            pages++;
          }
          await rpc("lapse_notification_cleanup", {});
        }
        while (pages < 10 && Date.now() < deadline) {
          const batch = await rpc<Batch | null>("lapse_push_batch", {});
          if (!batch) break;
          const pref = batch.preferences;
          const rows: Record<string, unknown>[] = [];
          let cursor = pref.item_cursor,
            stopped = false;
          for (const item of batch.items) {
            const override = batch.overrides.find(
              (o) => o.item_id === item.id,
            ) ?? { mode: "INHERIT", offsets: [] };
            const plan = deliveryPlan(
              [item],
              {
                ...pref,
                enabled: pref.enabled && override.mode !== "DISABLED",
                offsets:
                  override.mode === "OVERRIDE"
                    ? override.offsets
                    : pref.offsets,
              },
              now(),
            );
            if (rows.length + plan.length * batch.devices.length > 100) {
              stopped = true;
              break;
            }
            for (const event of plan)
              for (const device of batch.devices)
                rows.push({
                  kind: "reminder",
                  userId: pref.user_id,
                  deviceId: device.id,
                  itemId: item.id,
                  occurrence: event.occurrence,
                  offset: event.offset,
                  scheduledAt: event.instant,
                  ...notificationContent(
                    item,
                    event.occurrence,
                    event.offset,
                    "remote",
                  ),
                  itemSnapshot: item,
                  preferenceSnapshot: {
                    enabled: pref.enabled,
                    offsets: pref.offsets,
                    hour: pref.hour,
                    timezone: pref.timezone,
                  },
                  overrideSnapshot: {
                    mode: override.mode,
                    offsets: override.offsets,
                  },
                });
            cursor = item.id;
          }
          if (rows.length) {
            const claims = await rpc<Claim[]>("lapse_push_claim", {
              p_rows: rows,
            });
            sent += (await deliver(claims)).length;
          }
          await rpc("lapse_push_finish", {
            p_user: pref.user_id,
            p_lease: batch.lease,
            p_cursor: cursor,
            p_more: stopped || batch.items.length === 10,
          });
          pages++;
        }
        return reply(200, { pages, submitted: sent });
      } catch {
        return reply(503, {
          message:
            "Notification worker could not complete; existing claims are retained",
        });
      }
    }
    if (!authorization.startsWith("Bearer "))
      return reply(401, { message: "Sign in again to manage notifications" });
    let user: { sub: string; ver: number };
    try {
      user = await verifyJwt(
        authorization.replace(/^Bearer /, ""),
        env.jwtSecret,
      );
    } catch {
      return reply(401, { message: "Sign in again to manage notifications" });
    }
    try {
      const accounts = await db<{ id: string; token_version: number }[]>(
        `master_users?id=eq.${user.sub}&is_active=eq.true&select=id,token_version&limit=1`,
      );
      if (accounts[0]?.token_version !== user.ver)
        return reply(401, { message: "Sign in again to manage notifications" });
      const deviceId = String(body.deviceId ?? "");
      if (body.action === "register") {
        if (
          !uuid.test(deviceId) ||
          typeof body.enabled !== "boolean" ||
          typeof body.token !== "string" ||
          !/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(
            body.token,
          )
        )
          return reply(400, { message: "Invalid device registration" });
        let pref: DeliveryPreferences;
        try {
          pref = preferences(body.preferences);
        } catch {
          return reply(400, { message: "Invalid notification preferences" });
        }
        if (body.protocolVersion !== undefined && body.protocolVersion !== 2)
          return reply(400, { message: "Unsupported notification protocol" });
        if (body.protocolVersion !== 2)
          await rpc("lapse_push_handoff", {
            p_user: user.sub,
            p_device: deviceId,
            p_version: user.ver,
            p_ready: false,
          });
        await rpc(
          body.protocolVersion === 2
            ? "lapse_push_register_v2"
            : "lapse_push_register",
          {
            p_user: user.sub,
            p_device: deviceId,
            p_token: body.token,
            p_enabled: body.enabled,
            p_preferences: pref,
            p_version: user.ver,
          },
        );
        return reply(200, {
          registered: true,
          protocolVersion: body.protocolVersion === 2 ? 2 : 1,
          configured: configured(),
        });
      }
      if (body.action === "handoff") {
        if (
          body.protocolVersion !== 2 ||
          !uuid.test(deviceId) ||
          typeof body.ready !== "boolean"
        )
          return reply(400, { message: "Invalid notification handoff" });
        if (body.ready && !configured())
          return reply(409, {
            message: "Scheduled notifications are unavailable",
          });
        const updated = await rpc<boolean>("lapse_push_handoff", {
          p_user: user.sub,
          p_device: deviceId,
          p_version: user.ver,
          p_ready: body.ready,
        });
        return updated
          ? reply(200, { ready: body.ready })
          : reply(404, {
              message:
                "Register this device before enabling scheduled notifications",
            });
      }
      if (body.action === "unregister") {
        if (!uuid.test(deviceId))
          return reply(400, { message: "Invalid device" });
        await db(
          `notification_devices?id=eq.${deviceId}&user_id=eq.${user.sub}`,
          "PATCH",
          { enabled: false },
        );
        return reply(200, { deleted: true });
      }
      if (body.action === "preferences") {
        const rows = await db<DeliveryPreferences[]>(
          `notification_preferences?user_id=eq.${user.sub}&limit=1`,
        );
        return reply(200, {
          configured: configured(),
          initialized: !!rows[0],
          ...(rows[0] ?? {
            enabled: true,
            offsets: body.protocolVersion === 2 ? [1] : [7, 1, 0],
            hour: 9,
            timezone: "UTC",
            event_timed_offsets_minutes: [15],
            event_all_day_offsets_days: [0],
          }),
        });
      }
      if (body.action === "save-preferences") {
        let pref: DeliveryPreferences;
        try {
          pref = preferences(body.preferences);
        } catch {
          return reply(400, { message: "Invalid notification preferences" });
        }
        await rpc("lapse_save_reminder_preferences", {
          p_user: user.sub,
          p_preferences: pref,
        });
        return reply(200, { saved: true });
      }
      if (body.action === "inbox") {
        const data = await db<{ read_at: string | null }[]>(
          `notification_inbox?user_id=eq.${user.sub}&order=created_at.desc&limit=200`,
        );
        return reply(200, {
          data,
          unread: data.filter((r) => !r.read_at).length,
        });
      }
      if (body.action === "read") {
        const id = body.id;
        if (
          id !== undefined &&
          (typeof id !== "string" ||
            !(
              id.startsWith(user.sub + ":") ||
              id.startsWith("evt:" + user.sub + ":")
            ) ||
            id.length > 255)
        )
          return reply(400, { message: "Invalid notification" });
        await db(
          `notification_inbox?user_id=eq.${user.sub}&read_at=is.null${id ? "&id=eq." + encodeURIComponent(String(id)) : ""}`,
          "PATCH",
          { read_at: new Date().toISOString() },
        );
        return reply(200, { read: true });
      }
      if (
        body.action !== "test" ||
        !uuid.test(deviceId) ||
        !uuid.test(String(body.requestId ?? ""))
      )
        return reply(400, { message: "Invalid notification action" });
      const devices = await db<{ id: string }[]>(
        `notification_devices?id=eq.${deviceId}&user_id=eq.${user.sub}&enabled=eq.true&token_version=eq.${user.ver}&select=id&limit=1`,
      );
      if (!devices.length)
        return reply(404, {
          message: "Register this device before sending a test push",
        });
      const claims = await rpc<Claim[]>("lapse_push_claim", {
        p_rows: [
          {
            kind: "test",
            userId: user.sub,
            userVersion: user.ver,
            deviceId,
            requestId: body.requestId,
            title: "lapse. test notification",
            body: "Remote push reached your Android device.",
          },
        ],
      });
      if (claims[0]?.replayed)
        return reply(200, {
          state: claims[0].state,
          replayed: true,
          message: "This request was already processed and will not be resent",
        });
      const statuses = await deliver(claims);
      const state = statuses[0]?.state ?? "unknown";
      return reply(state === "failed" ? 502 : 200, {
        state,
        message:
          state === "accepted"
            ? "Expo accepted the test push. Check your Android device; acceptance does not confirm receipt."
            : state === "failed"
              ? "The push provider rejected the test. Check registration and FCM credentials."
              : "The send result is unknown. Check the device before submitting a new test.",
      });
    } catch (error) {
      return reply(
        error instanceof Error && error.message === "test cooldown" ? 429 : 503,
        {
          message:
            error instanceof Error && error.message === "test cooldown"
              ? "Wait 60 seconds before another test"
              : "Remote notifications are temporarily unavailable. Check Edge secrets and notification migrations.",
        },
      );
    }
  };
}
