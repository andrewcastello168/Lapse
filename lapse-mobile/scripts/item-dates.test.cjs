const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  parseDate,
  formatDate,
  intervalLabel,
  dateInZone,
  formatTime,
} = require("../src/utils/item-dates.ts");
test("forms validate calendar dates and leap dates", () => {
  for (const value of ["2026-02-30", "2026-13-01", "2027-02-29", "invalid", ""])
    assert.equal(parseDate(value), null);
  assert.ok(parseDate("2028-02-29"));
});
test("date and interval presentation does not calculate expiration", () => {
  assert.equal(formatDate("2026-11-07", "en-GB"), "7 Nov 2026");
  assert.equal(formatDate("2026-11-07", "en-US"), "Nov 7, 2026");
  assert.equal(
    intervalLabel({ years: 1, months: 1, days: 2 }),
    "1 year, 1 month, 2 days",
  );
});
test("display respects locale clock conventions and uses a clean separator", () => {
  const instant = new Date("2026-12-10T14:05:00Z");
  assert.equal(formatTime(instant, "Asia/Jakarta", "id-ID"), "21:05");
  assert.match(formatTime(instant, "Asia/Jakarta", "en-US"), /^9:05\sPM$/);
});
test("calendar opens on the selected timezone's date across midnight", () => {
  const now = new Date("2026-12-01T00:15:00Z");
  assert.equal(dateInZone("America/Los_Angeles", now), "2026-11-30");
  assert.equal(dateInZone("Asia/Bangkok", now), "2026-12-01");
});
