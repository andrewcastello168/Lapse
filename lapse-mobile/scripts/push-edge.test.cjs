const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm"),
  ts = require("typescript"),
  path = require("node:path"),
  crypto = require("node:crypto").webcrypto;
const cache = new Map();
function load(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  cache.set(file, exports);
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    require: (name) =>
      name.startsWith(".")
        ? load(path.resolve(path.dirname(file), name.replace(/\.js$/, ".ts")))
        : require("node:module").createRequire(
            path.resolve(__dirname, "../../lapse-api/package.json"),
          )(name),
    Response,
    Request,
    AbortSignal,
    fetch,
    crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    atob,
    JSON,
  });
  return exports;
}
const { createNotificationsHandler: create, verifyJwt } = load(
  path.resolve(__dirname, "../../supabase/functions/notifications/handler.ts"),
);
const user = "6ee52d37-2bd4-4bba-b44e-656ebd6274d3",
  deviceId = "e237606a-f7f4-4f20-aa4a-1e68bc7321c3",
  requestId = "41a17043-a80e-4bd8-851e-be07353bfe60";
const env = {
  supabaseUrl: "https://project.example.test",
  serviceKey: "edge-only-service-key",
  jwtSecret: "existing-custom-auth-secret",
};
async function jwt(
  payload = { sub: user, ver: 0, exp: Date.now() / 1000 + 900 },
  secret = env.jwtSecret,
) {
  const header = Buffer.from(
      JSON.stringify({ alg: "HS256", typ: "JWT" }),
    ).toString("base64url"),
    body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(header + "." + body),
  );
  return (
    header + "." + body + "." + Buffer.from(signature).toString("base64url")
  );
}
async function request(body = { action: "test", deviceId, requestId }) {
  return new Request(
    "https://project.example.test/functions/v1/notifications",
    {
      method: "POST",
      headers: { authorization: "Bearer " + (await jwt()) },
      body: JSON.stringify(body),
    },
  );
}
const auth = (url) =>
  url.includes("/master_users?")
    ? Response.json([{ id: user, token_version: 0 }])
    : url.includes("/notification_devices?")
      ? Response.json([{ id: deviceId }])
      : null;
test("missing Edge secrets and database outages are service errors, not sign-in errors", async () => {
  const req = await request({ action: "preferences" });
  assert.equal((await create({ ...env, jwtSecret: "" })(req)).status, 503);
  const handler = create(env, async () =>
    Response.json({ code: "unavailable" }, { status: 503 }),
  );
  assert.equal(
    (await handler(await request({ action: "preferences" }))).status,
    503,
  );
});
test("preferences persist before device registration while scheduling remains disabled", async () => {
  let write;
  const handler = create(env, async (url, init) => {
    if (auth(url)) return auth(url);
    write = { url, ...init };
    return Response.json([]);
  });
  const value = {
    enabled: true,
    offsets: [0, 14],
    hour: 17,
    timezone: "Asia/Kathmandu",
  };
  assert.equal(
    (
      await handler(
        await request({ action: "save-preferences", preferences: value }),
      )
    ).status,
    200,
  );
  assert.equal(write.method, "POST");
  assert.ok(write.url.includes("/rpc/lapse_save_reminder_preferences"));
  assert.equal(JSON.parse(write.body).p_user, user);
  assert.deepEqual(JSON.parse(write.body).p_preferences.offsets, [0, 14]);
  assert.equal(
    (await (await handler(await request({ action: "preferences" }))).json())
      .configured,
    false,
  );
});
test("device registration preserves verified owner/version and does not enable scheduling", async () => {
  let registered;
  let handoffRevoked = false;
  const handler = create(env, async (url, init) => {
    if (url.includes("/master_users?")) return auth(url);
    if (url.includes("/rpc/lapse_push_handoff")) {
      assert.equal(JSON.parse(init.body).p_ready, false);
      handoffRevoked = true;
      return Response.json(true);
    }
    assert.ok(url.includes("/rpc/lapse_push_register"));
    assert.equal(handoffRevoked, true);
    registered = JSON.parse(init.body);
    return Response.json(true);
  });
  const result = await handler(
    await request({
      action: "register",
      deviceId,
      token: "ExpoPushToken[owned]",
      enabled: true,
      preferences: {
        enabled: true,
        offsets: [7, 1, 0],
        hour: 9,
        timezone: "UTC",
      },
    }),
  );
  assert.equal(result.status, 200);
  assert.equal((await result.json()).configured, false);
  assert.equal(registered.p_user, user);
  assert.equal(registered.p_version, 0);
});
test("device sign-out disables only the owned installation", async () => {
  const writes = [];
  const handler = create(env, async (url, init) => {
    if (url.includes("/master_users?")) return auth(url);
    writes.push([new URL(url), init]);
    return Response.json([]);
  });
  const result = await handler(
    await request({ action: "unregister", deviceId }),
  );
  assert.equal(result.status, 200);
  assert.equal(writes.length, 1);
  const [[url, init]] = writes;
  assert.equal(url.pathname, "/rest/v1/notification_devices");
  assert.equal(url.searchParams.get("id"), "eq." + deviceId);
  assert.equal(url.searchParams.get("user_id"), "eq." + user);
  assert.equal(init.method, "PATCH");
  assert.deepEqual(JSON.parse(init.body), { enabled: false });
});
test("Edge verifies existing custom JWT signature, expiry and revocation before provider work", async () => {
  await assert.rejects(
    verifyJwt(await jwt(undefined, "wrong-secret"), env.jwtSecret),
  );
  await assert.rejects(
    verifyJwt(await jwt({ sub: user, ver: 0, exp: 1 }), env.jwtSecret),
  );
  let calls = 0;
  const handler = create(env, async () => {
    calls++;
    return Response.json([{ id: user, token_version: 1 }]);
  });
  assert.equal((await handler(await request())).status, 401);
  assert.equal(calls, 1);
  assert.equal(
    (
      await handler(
        new Request("https://example.test", { method: "POST", body: "null" }),
      )
    ).status,
    400,
  );
});
test("persisted replay claims never send another Expo request", async () => {
  let sends = 0;
  const handler = create(env, async (url) => {
    if (auth(url)) return auth(url);
    if (url.includes("exp.host")) sends++;
    return Response.json([
      { id: "claim", deviceId, state: "accepted", replayed: true },
    ]);
  });
  const response = await handler(await request());
  assert.equal((await response.json()).replayed, true);
  assert.equal(sends, 0);
});
test("Edge sends only the owned claimed token and records acceptance separately", async () => {
  let sent, recorded;
  const handler = create(env, async (url, init) => {
    if (auth(url)) return auth(url);
    if (url.includes("lapse_push_claim"))
      return Response.json([
        {
          id: user + ":test:" + requestId,
          deviceId,
          token: "ExpoPushToken[owned]",
          title: "Test",
          body: "Test",
          itemId: "",
          test: true,
        },
      ]);
    if (url.includes("exp.host")) {
      sent = JSON.parse(init.body);
      return Response.json({ data: [{ status: "ok", id: "ticket" }] });
    }
    recorded = JSON.parse(init.body);
    return Response.json(true);
  });
  const result = await handler(await request());
  assert.equal((await result.json()).state, "accepted");
  assert.equal(sent[0].to, "ExpoPushToken[owned]");
  assert.equal(sent[0].channelId, "renewals");
  assert.equal(recorded.p_rows[0].ticket, "ticket");
});
test("unknown provider acceptance is recorded once and never blindly resent", async () => {
  let sends = 0,
    recorded;
  const handler = create(env, async (url, init) => {
    if (auth(url)) return auth(url);
    if (url.includes("lapse_push_claim"))
      return Response.json([
        {
          id: "claim",
          deviceId,
          token: "ExpoPushToken[owned]",
          title: "Test",
          body: "Test",
          test: true,
        },
      ]);
    if (url.includes("exp.host")) {
      sends++;
      throw new Error("lost connection");
    }
    recorded = JSON.parse(init.body);
    return Response.json(true);
  });
  await handler(await request());
  assert.equal(sends, 1);
  assert.equal(recorded.p_rows[0].state, "unknown");
});
test("scheduling defaults off and requires a separate Cron secret", async () => {
  let calls = 0;
  const handler = create({ ...env, cronSecret: "cron-secret" }, async () => {
    calls++;
  });
  const response = await handler(
    new Request("https://example.test", {
      method: "POST",
      headers: { authorization: "Bearer cron-secret" },
      body: JSON.stringify({ action: "dispatch" }),
    }),
  );
  assert.equal(response.status, 409);
  assert.equal(calls, 0);
});
test("Edge worker runs with Node offline and derives a later occurrence from the unchanged anchor", async () => {
  const item = {
    id: deviceId,
    mi_id: null,
    mc_id: 1,
    item_name: "Monthly",
    expiry_type: "RECURRING",
    expiry_date: "2026-11-25",
    recurrence_years: 0,
    recurrence_months: 1,
    recurrence_days: 0,
    renewal_mode: "AUTOMATIC",
    renewed_through: null,
  };
  let batches = 0,
    claimed;
  const urls = [];
  const handler = create(
    { ...env, scheduledEnabled: true, cronSecret: "cron-secret" },
    async (url, init) => {
      urls.push(url);
      if (url.includes("/notification_attempts?")) return Response.json([]);
      if (url.includes("lapse_push_batch"))
        return Response.json(
          batches++
            ? null
            : {
                preferences: {
                  user_id: user,
                  enabled: true,
                  offsets: [0],
                  hour: 9,
                  timezone: "UTC",
                  item_cursor: null,
                },
                items: [item],
                devices: [{ id: deviceId }],
                overrides: [],
                lease: "lease",
              },
        );
      if (url.includes("lapse_push_claim")) {
        claimed = JSON.parse(init.body);
        return Response.json([]);
      }
      return Response.json(true);
    },
    () => Date.parse("2027-01-25T09:30:00Z"),
  );
  const response = await handler(
    new Request("https://example.test", {
      method: "POST",
      headers: { authorization: "Bearer cron-secret" },
      body: JSON.stringify({ action: "dispatch" }),
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(claimed.p_rows[0].occurrence, "2027-01-25");
  assert.equal(claimed.p_rows[0].itemSnapshot.expiry_date, "2026-11-25");
  assert.equal(item.expiry_date, "2026-11-25");
  assert.ok(
    urls.every(
      (url) =>
        url.startsWith(env.supabaseUrl) || url.startsWith("https://exp.host"),
    ),
  );
  assert.ok(!urls.some((url) => url.includes("/user_items")));
});

test("feature capability stays local until the minute-delivery release gate is enabled", async () => {
  const handler = create({ ...env, scheduledEnabled: true }, async (url) => {
    if (url.includes("/master_users?"))
      return Response.json([{ id: user, token_version: 0 }]);
    return Response.json([]);
  });
  const response = await handler(
    await request({ action: "preferences", protocolVersion: 2 }),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).configured, false);
});

test("scheduled handoff is gated, owned, and never advertises scheduling to old clients", async () => {
  const calls = [];
  const transport = async (url, init) => {
    if (url.includes("/master_users?"))
      return Response.json([{ id: user, token_version: 0 }]);
    if (url.includes("lapse_push_handoff")) {
      calls.push(JSON.parse(init.body));
      return Response.json(true);
    }
    return Response.json([]);
  };
  const data = { action: "handoff", protocolVersion: 2, deviceId, ready: true };
  const disabled = create({ ...env, scheduledEnabled: true }, transport);
  assert.equal((await disabled(await request(data))).status, 409);
  assert.equal(calls.length, 0);
  const handler = create(
    { ...env, scheduledEnabled: true, eventSchedulingEnabled: true },
    transport,
  );
  const oldClient = await handler(await request({ action: "preferences" }));
  assert.equal((await oldClient.json()).configured, false);
  const handoff = await handler(await request({ ...data, userId: requestId }));
  assert.equal(handoff.status, 200);
  assert.deepEqual(calls, [
    {
      p_user: user,
      p_device: deviceId,
      p_version: 0,
      p_ready: true,
    },
  ]);
});

test("event worker calculates minute reminders offline from Node, submits claimed content and advances one pointer", async () => {
  const item = {
    id: deviceId,
    user_id: user,
    mi_id: null,
    mc_id: 3,
    item_name: "Weekly meeting",
    item_kind: "EVENT",
    expiry_type: "RECURRING",
    expiry_date: null,
    recurrence_years: 0,
    recurrence_months: 0,
    recurrence_days: 7,
    schedule_revision: 2,
    notification_message: "Bring ID",
    event: {
      start_date: "2025-02-03",
      start_time: "09:00:00",
      timezone: "UTC",
      all_day: false,
      duration_seconds: 3600,
      duration_days: null,
      all_day_reminder_time: null,
      fold_policy: "EARLIER",
      location: null,
      meeting_url: null,
    },
  };
  const instant = Date.parse("2027-01-25T08:55:00Z");
  let batches = 0,
    claim,
    finish,
    sent;
  const urls = [];
  const handler = create(
    {
      ...env,
      cronSecret: "cron-secret",
      scheduledEnabled: true,
      eventSchedulingEnabled: true,
    },
    async (url, init) => {
      urls.push(url);
      if (url.includes("/notification_attempts?")) return Response.json([]);
      if (url.includes("lapse_event_batch"))
        return Response.json(
          batches++
            ? null
            : {
                item,
                preferences: {
                  enabled: true,
                  offsets: [7],
                  hour: 9,
                  timezone: "Asia/Jakarta",
                },
                rules: {
                  mode: "OVERRIDE",
                  offsets: [],
                  event_offsets: [{ unit: "MINUTE", value: 5 }],
                },
                devices: [{ id: deviceId }],
                moreDevices: false,
                cutoff: new Date(instant).toISOString(),
                lease: requestId,
                generation: 3,
              },
        );
      if (url.includes("lapse_event_claim")) {
        claim = JSON.parse(init.body);
        const row = claim.p_rows[0];
        return Response.json([
          {
            id: row.id,
            itemId: item.id,
            deviceId,
            token: "ExpoPushToken[test]",
            title: row.title,
            body: row.body,
          },
        ]);
      }
      if (url.includes("lapse_event_finish")) finish = JSON.parse(init.body);
      if (url.includes("lapse_push_batch")) return Response.json(null);
      if (url.includes("/push/send")) {
        sent = JSON.parse(init.body);
        return Response.json({ data: [{ status: "ok", id: "ticket" }] });
      }
      return Response.json(true);
    },
    () => instant,
  );
  const response = await handler(
    new Request("https://example.test", {
      method: "POST",
      headers: { authorization: "Bearer cron-secret" },
      body: JSON.stringify({ action: "dispatch", protocolVersion: 2 }),
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(claim.p_rows.length, 1);
  assert.equal(claim.p_rows[0].scheduledAt, new Date(instant).toISOString());
  assert.equal(sent[0].body, "Bring ID");
  assert.equal(finish.p_next, "2027-02-01T08:55:00.000Z");
  assert.equal(item.event.start_date, "2025-02-03");
  assert.ok(
    urls.every(
      (url) =>
        url.startsWith(env.supabaseUrl) || url.startsWith("https://exp.host"),
    ),
  );
});

test("Edge preference writes cannot override the JWT owner or persist arbitrary nested fields", async () => {
  let persisted;
  const handler = create(env, async (url, init) => {
    if (url.includes("/master_users?"))
      return Response.json([{ id: user, token_version: 0 }]);
    persisted = JSON.parse(init.body);
    return Response.json([]);
  });
  const response = await handler(
    await request({
      action: "save-preferences",
      preferences: {
        enabled: true,
        offsets: [7],
        hour: 9,
        timezone: "UTC",
        user_id: deviceId,
        event_timed_offsets_minutes: [-1],
        unexpected: "private",
      },
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(persisted.p_user, user);
  assert.equal(persisted.p_preferences.unexpected, undefined);
  assert.equal(persisted.p_preferences.event_timed_offsets_minutes, undefined);
});
