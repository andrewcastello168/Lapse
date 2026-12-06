import * as Crypto from "expo-crypto";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { isDevice } from "expo-device";
import { api, getSession, notificationRequest, ApiError } from "./api";
import { readLocal, writeLocal, bounded } from "@/utils/local";
import { Notifications } from "./notifications";
export class NotificationProtocolError extends Error {}
let registrationPauses = 0;
const pendingRegistrations = new Set<Promise<unknown>>();

export function pausePushRegistration() {
  registrationPauses++;
  return () => {
    registrationPauses--;
  };
}
export async function installationId() {
  let id = await readLocal("lapse.installation");
  if (!id) {
    id = Crypto.randomUUID();
    await writeLocal("lapse.installation", id);
  }
  return id;
}
export async function registerPush(
  enabled: boolean,
  preferences = {
    enabled: true,
    offsets: [1],
    hour: 9,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  },
) {
  if (!enabled) {
    await unregisterPush();
    return true;
  }
  if (
    registrationPauses ||
    Platform.OS === "web" ||
    !isDevice ||
    Constants.executionEnvironment === "storeClient"
  )
    return false;
  const projectId =
    Constants.easConfig?.projectId ??
    Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) return false;
  const expectedUser = getSession()?.user.id;
  if (!expectedUser) return false;
  const token = await bounded(
    Notifications.getExpoPushTokenAsync({ projectId }),
    null,
    10000,
  );
  if (!token)
    throw new Error(
      "Unable to register for push notifications. Check connectivity and the native build.",
    );
  const id = await installationId();
  if (registrationPauses || getSession()?.user.id !== expectedUser)
    return false;
  const registration = api.registerDevice({
    id,
    token: token.data,
    enabled,
    preferences,
  });
  pendingRegistrations.add(registration);
  const result = await registration.finally(() =>
    pendingRegistrations.delete(registration),
  );
  if (registrationPauses || getSession()?.user.id !== expectedUser)
    return false;
  if (result.protocolVersion !== 2) {
    // An older worker cannot deliver event reminders. Unregister before local fallback.
    await unregisterPush();
    throw new NotificationProtocolError(
      "Notification service needs the feature update. Your existing reminders are kept.",
    );
  }
  return result.registered;
}
export async function unregisterPush() {
  const expectedUser = getSession()?.user.id;
  const id = await readLocal("lapse.installation");
  if (registrationPauses) {
    // Complete any registration already sent before disabling this installation.
    await Promise.allSettled(pendingRegistrations);
  }
  if (id && expectedUser && getSession()?.user.id === expectedUser)
    await api.removeDevice(id);
}

export async function setScheduledHandoff(ready: boolean) {
  const expectedUser = getSession()?.user.id;
  const id = await readLocal("lapse.installation");
  if (!id) {
    if (ready) throw new Error("Push registration is unavailable.");
    return;
  }
  if (
    registrationPauses ||
    !expectedUser ||
    getSession()?.user.id !== expectedUser
  )
    return;
  await api.setScheduledHandoff(id, ready);
}

// Diagnostic only: never registers a device, changes preferences or cancels work.
export async function checkDeliveryStatus() {
  const owner = getSession()?.user.id;
  if (!owner) throw new Error("Sign in before checking delivery status.");
  if (
    Platform.OS === "web" ||
    !isDevice ||
    Constants.executionEnvironment === "storeClient"
  )
    throw new Error(
      "Check delivery status on your physical development build.",
    );
  const [remote, receipt, handoff, scheduled] = await Promise.all([
    api.notificationPreferences(),
    readLocal(`lapse.push.verified.${owner}`),
    readLocal(`lapse.push.v2.${owner}`),
    Notifications.getAllScheduledNotificationsAsync(),
  ]);
  if (getSession()?.user.id !== owner)
    throw new Error("Your account changed. Check delivery status again.");
  return {
    serverConfigured: remote.configured,
    receiptRecorded: receipt === "received",
    handoffSaved: handoff === "active",
    localQueueCount: scheduled.filter((row) =>
      row.identifier.startsWith("lapse:"),
    ).length,
  };
}

export async function sendTestPush() {
  if (
    Platform.OS === "web" ||
    Constants.executionEnvironment === "storeClient" ||
    !isDevice
  )
    throw new Error(
      "Remote push testing requires an Android development build on a physical device. Expo Go remains available for UI development.",
    );
  const { permission } = await import("./notifications");
  if ((await permission(true)) !== "granted")
    throw new Error(
      "Allow notifications in Android settings before sending a test push.",
    );
  if (!(await registerPush(true)))
    throw new Error(
      "Push registration is unavailable. Check the API and EAS project configuration.",
    );
  const origin = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? "").replace(
    /\/$/,
    "",
  );
  if (!origin.startsWith("https://"))
    throw new Error("Remote push test endpoint is not configured.");
  try {
    return await notificationRequest<{ message?: string; state?: string }>(
      "test",
      {
        deviceId: await installationId(),
        requestId: Crypto.randomUUID(),
      },
      25000,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 0)
      throw new Error(
        "The test result is unknown. Check your device before trying again.",
      );
    throw error;
  }
}
