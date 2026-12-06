const test = require("node:test");
const assert = require("node:assert/strict");
const {
  notificationSetupState,
  deliveryPreference,
} = require("../src/utils/preferences.ts");

test("notification setup waits for the first reading and asks only when useful", () => {
  assert.equal(notificationSetupState(false), "checking");
  assert.equal(notificationSetupState(false, "undetermined"), "required");
  assert.equal(notificationSetupState(false, "denied"), "required");
  assert.equal(notificationSetupState(false, "granted"), "complete");
  assert.equal(notificationSetupState(false, "unsupported"), "complete");
});

test("completed setup stays complete after restart or an OS permission change", () => {
  for (const permission of [undefined, "granted", "denied", "undetermined"]) {
    assert.equal(notificationSetupState(true, permission), "complete");
  }
});

test("a pending opt-out or opt-in wins over an older server preference", () => {
  assert.equal(
    deliveryPreference(
      { remindersEnabled: false, reminderChoicePending: true },
      true,
    ),
    false,
  );
  assert.equal(
    deliveryPreference(
      { remindersEnabled: true, reminderChoicePending: true },
      false,
    ),
    true,
  );
});

test("existing server choices are restored when no local change is pending", () => {
  assert.equal(
    deliveryPreference(
      { remindersEnabled: true, reminderChoicePending: false },
      false,
    ),
    false,
  );
});
