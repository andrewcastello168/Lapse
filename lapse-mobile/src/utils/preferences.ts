export const reminderOffsetsOf = (saved: {
  reminderOffsets?: unknown;
  reminderOffset?: unknown;
}) => {
  if (Array.isArray(saved.reminderOffsets)) {
    const offsets = [
      ...new Set(
        saved.reminderOffsets.filter(
          (n): n is number =>
            typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 365,
        ),
      ),
    ];
    return offsets.slice(0, 10);
  }
  if (
    typeof saved.reminderOffset === "number" &&
    [1, 3, 7, 30].includes(saved.reminderOffset)
  )
    return [saved.reminderOffset];
  return [1];
};
export function resolveTimezone(
  saved: { timezone?: string; timezoneMode?: string },
  device: string,
  fallback = "UTC",
) {
  const mode =
    saved.timezoneMode === "manual" || (!saved.timezoneMode && saved.timezone)
      ? "manual"
      : "automatic";
  const timezone = mode === "automatic" ? device : (saved.timezone ?? fallback);
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format();
    return { timezone, mode };
  } catch {
    return { timezone: fallback, mode };
  }
}

export type NotificationPermission =
  "granted" | "undetermined" | "denied" | "unsupported";

export function notificationSetupState(
  completed: boolean,
  initialPermission?: NotificationPermission,
) {
  if (
    completed ||
    initialPermission === "granted" ||
    initialPermission === "unsupported"
  )
    return "complete";
  return initialPermission ? "required" : "checking";
}

export function deliveryPreference(
  local: { remindersEnabled: boolean; reminderChoicePending: boolean },
  remoteEnabled: boolean,
) {
  return local.reminderChoicePending ? local.remindersEnabled : remoteEnabled;
}
