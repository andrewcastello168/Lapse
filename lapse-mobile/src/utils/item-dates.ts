// Presentation and form/calendar validation only. All expiration, recurrence,
// status and reminder calculations are owned by the API.
export type Interval = { years: number; months: number; days: number };
export function dateInZone(zone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}
export function dateOnly(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function parseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  return Number.isFinite(date.getTime()) && dateOnly(date) === value
    ? date
    : null;
}
export function formatDate(value?: string | null, locale?: string): string {
  const date = value ? parseDate(value.slice(0, 10)) : null;
  return date
    ? date.toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";
}
export function formatTime(date: Date, timeZone?: string, locale?: string) {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(date);
  return parts
    .map((part, index) =>
      part.type === "literal" &&
      parts[index - 1]?.type === "hour" &&
      parts[index + 1]?.type === "minute"
        ? ":"
        : part.value,
    )
    .join("");
}

export function clockDate(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  const date = new Date(2000, 0, 15, hour || 0, minute || 0);
  return date;
}

export const hourClock = (hour: number) =>
  `${String(hour).padStart(2, "0")}:00`;

export function formatDateTime(instant: string, zone?: string) {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return "";
  const dateLabel = date.toLocaleDateString(undefined, {
    timeZone: zone,
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return dateLabel + " · " + formatTime(date, zone);
}
export function intervalLabel(interval: Interval) {
  return (["years", "months", "days"] as const)
    .filter((unit) => interval[unit] > 0)
    .map(
      (unit) =>
        `${interval[unit]} ${interval[unit] === 1 ? unit.slice(0, -1) : unit}`,
    )
    .join(", ");
}
