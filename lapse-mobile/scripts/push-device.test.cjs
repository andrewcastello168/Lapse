const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function loadPushDevice({
  changeAccount = false,
  failedQueue = false,
  duringRegistration,
  deferRegistration = false,
} = {}) {
  let owner = "owner";
  const reads = [];
  const registrations = [];
  const tokenRequests = [];
  const removals = [];
  let didStartRegistration;
  let finishRegistration;
  const registrationStarted = new Promise((resolve) => {
    didStartRegistration = resolve;
  });
  const registrationFinished = new Promise((resolve) => {
    finishRegistration = resolve;
  });
  const source = ts.transpileModule(
    fs.readFileSync(require.resolve("../src/services/push-device.ts"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const exports = {};
  const modules = {
    "expo-crypto": {},
    "expo-constants": {
      __esModule: true,
      default: {
        executionEnvironment: "bare",
        easConfig: { projectId: "fixture-project" },
      },
    },
    "react-native": { Platform: { OS: "android" } },
    "expo-device": { isDevice: true },
    "./api": {
      getSession: () => ({ user: { id: owner } }),
      api: {
        notificationPreferences: async () => ({ configured: true }),
        registerDevice: async (body) => {
          registrations.push({ owner, body });
          didStartRegistration();
          if (deferRegistration) await registrationFinished;
          return { registered: true, protocolVersion: 2 };
        },
        removeDevice: async (id) => removals.push({ owner, id }),
      },
    },
    "@/utils/local": {
      readLocal: async (key) => {
        reads.push(key);
        if (key === "lapse.installation") {
          if (duringRegistration === "installation") owner = "other";
          return "fixture-install";
        }
        return key.includes(".verified.") ? "received" : "active";
      },
      bounded: async (work) => work,
    },
    "./notifications": {
      Notifications: {
        getExpoPushTokenAsync: async ({ projectId }) => {
          tokenRequests.push(projectId);
          if (duringRegistration === "token") owner = "other";
          return { data: "fixture-token" };
        },
        getAllScheduledNotificationsAsync: async () => {
          if (failedQueue) throw new Error("Native queue unavailable");
          if (changeAccount) owner = "other";
          return [{ identifier: "lapse:owned" }, { identifier: "another-app" }];
        },
      },
    },
  };
  vm.runInNewContext(source, { exports, require: (name) => modules[name] });
  return {
    check: exports.checkDeliveryStatus,
    register: exports.registerPush,
    unregister: exports.unregisterPush,
    pause: exports.pausePushRegistration,
    registrationStarted,
    finishRegistration,
    removals,
    reads,
    registrations,
    tokenRequests,
  };
}

test("delivery diagnostics count only Lapse reminders and read the current account markers", async () => {
  const { check, reads, registrations } = loadPushDevice();
  const result = await check();
  assert.equal(result.localQueueCount, 1);
  assert.equal(result.serverConfigured, true);
  assert.equal(result.receiptRecorded, true);
  assert.equal(result.handoffSaved, true);
  assert.deepEqual(reads, ["lapse.push.verified.owner", "lapse.push.v2.owner"]);
  assert.deepEqual(registrations, []);
  assert.deepEqual(Object.keys(result).sort(), [
    "handoffSaved",
    "localQueueCount",
    "receiptRecorded",
    "serverConfigured",
  ]);
});

test("delivery diagnostics reject a result after account switching", async () => {
  await assert.rejects(
    loadPushDevice({ changeAccount: true }).check(),
    /account changed/,
  );
});

test("a native queue failure is not reported as an empty queue", async () => {
  await assert.rejects(
    loadPushDevice({ failedQueue: true }).check(),
    /queue unavailable/,
  );
});

test("push registration uses the current account and installation", async () => {
  const { register, registrations } = loadPushDevice();
  assert.equal(await register(true), true);
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].owner, "owner");
  assert.equal(registrations[0].body.id, "fixture-install");
  assert.equal(registrations[0].body.token, "fixture-token");
});

test("push registration aborts when the account changes while native work is pending", async () => {
  for (const duringRegistration of ["token", "installation"]) {
    const { register, registrations, tokenRequests, reads } = loadPushDevice({
      duringRegistration,
    });
    assert.equal(await register(true), false);
    assert.deepEqual(tokenRequests, ["fixture-project"]);
    assert.deepEqual(reads, ["lapse.installation"]);
    assert.deepEqual(registrations, []);
  }
});

test("sign-out waits for sent registrations and disables only the current installation", async () => {
  const device = loadPushDevice({ deferRegistration: true });
  const registering = device.register(true);
  await device.registrationStarted;
  const resume = device.pause();
  try {
    const unregistering = device.unregister();
    assert.equal(await device.register(true), false);
    assert.deepEqual(device.removals, []);
    device.finishRegistration();
    assert.equal(await registering, false);
    await unregistering;
    assert.deepEqual(device.removals, [
      { owner: "owner", id: "fixture-install" },
    ]);
  } finally {
    device.finishRegistration();
    resume();
  }
  assert.equal(await device.register(true), true);
});
