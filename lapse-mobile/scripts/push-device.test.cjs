const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function loadCheck({ changeAccount = false, failedQueue = false } = {}) {
  let owner = "owner";
  const reads = [];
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
    "expo-constants": { default: { executionEnvironment: "bare" } },
    "react-native": { Platform: { OS: "android" } },
    "expo-device": { isDevice: true },
    "./api": {
      getSession: () => ({ user: { id: owner } }),
      api: { notificationPreferences: async () => ({ configured: true }) },
    },
    "@/utils/local": {
      readLocal: async (key) => {
        reads.push(key);
        return key.includes(".verified.") ? "received" : "active";
      },
    },
    "./notifications": {
      Notifications: {
        getAllScheduledNotificationsAsync: async () => {
          if (failedQueue) throw new Error("Native queue unavailable");
          if (changeAccount) owner = "other";
          return [{ identifier: "lapse:owned" }, { identifier: "another-app" }];
        },
      },
    },
  };
  // No mutation methods are provided: accidental registration/cancellation fails.
  vm.runInNewContext(source, { exports, require: (name) => modules[name] });
  return { check: exports.checkDeliveryStatus, reads };
}

test("delivery diagnostics count only Lapse reminders and read the current account markers", async () => {
  const { check, reads } = loadCheck();
  const result = await check();
  assert.equal(result.localQueueCount, 1);
  assert.equal(result.serverConfigured, true);
  assert.equal(result.receiptRecorded, true);
  assert.equal(result.handoffSaved, true);
  assert.deepEqual(reads, ["lapse.push.verified.owner", "lapse.push.v2.owner"]);
  assert.deepEqual(Object.keys(result).sort(), [
    "handoffSaved",
    "localQueueCount",
    "receiptRecorded",
    "serverConfigured",
  ]);
});

test("delivery diagnostics reject a result after account switching", async () => {
  await assert.rejects(
    loadCheck({ changeAccount: true }).check(),
    /account changed/,
  );
});

test("a native queue failure is not reported as an empty queue", async () => {
  await assert.rejects(
    loadCheck({ failedQueue: true }).check(),
    /queue unavailable/,
  );
});
