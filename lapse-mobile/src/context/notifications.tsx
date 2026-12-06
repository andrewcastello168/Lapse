import Constants from "expo-constants";
import { bounded, readLocal, writeLocal } from "@/utils/local";
import {
  registerPush,
  NotificationProtocolError,
  setScheduledHandoff,
} from "@/services/push-device";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Alert, AppState, Linking, Platform } from "react-native";
import { router } from "expo-router";
import { useAuth } from "@/context/auth";
import { usePreferences } from "@/context/preferences";
import { NotificationBanner } from "@/components/notification-banner";
import { api, ApiError, getSession, subscribeItems } from "@/services/api";
import {
  inboxEntry,
  Notifications,
  permission,
  supportsNotificationPermission,
  readInbox,
  reconcileReminders,
  cancelItemReminders,
  writeInbox,
  type InboxEntry,
} from "@/services/notifications";
import {
  deliveryPreference,
  notificationSetupState,
  type NotificationPermission,
} from "@/utils/preferences";
const Context = createContext({
  permission: null as NotificationPermission | null,
  onboarding: "checking" as ReturnType<typeof notificationSetupState>,
  changingPermission: false,
  error: "",
  syncing: false,
  inbox: [] as InboxEntry[],
  sync: async () => {},
  setEnabled: async (_enabled: boolean, _finishSetup = false) => {},
  markRead: async (_id: string) => {},
  markAllRead: async () => {},
  unread: 0,
});
export function NotificationsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  return (
    <DeviceNotifications key={user?.id ?? "guest"}>
      {children}
    </DeviceNotifications>
  );
}
function DeviceNotifications({ children }: { children: React.ReactNode }) {
  const { user, initializing } = useAuth();
  const prefs = usePreferences();
  const [status, setStatus] = useState<NotificationPermission | null>(() =>
    supportsNotificationPermission() ? null : "unsupported",
  );
  const [initialPermission, setInitialPermission] = useState<
    NotificationPermission | undefined
  >(() => (supportsNotificationPermission() ? undefined : "unsupported"));
  const onboarding = notificationSetupState(
    !user || prefs.notificationSetupComplete,
    initialPermission,
  );
  const [changingPermission, setChangingPermission] = useState(false);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [inbox, setInbox] = useState<InboxEntry[]>([]);
  const [banner, setBanner] = useState<InboxEntry | null>(null);
  const lastBanner = useRef<string | undefined>(undefined);
  const openedDeviceSettings = useRef(false);
  const changing = useRef(false);
  const mounted = useRef(true);
  const accountId = user?.id;
  const onboardingRef = useRef(onboarding);
  useEffect(() => {
    onboardingRef.current = onboarding;
  }, [onboarding]);
  const { ready, notificationSetupComplete, update } = prefs;
  useEffect(() => {
    if (!accountId || !ready || notificationSetupComplete || initialPermission)
      return;
    let active = true;
    void bounded(permission(), "undetermined" as const).then((allowed) => {
      if (!active || getSession()?.user.id !== accountId) return;
      setStatus(allowed);
      setInitialPermission(allowed);
      if (allowed === "granted") update({ notificationSetupComplete: true });
    });
    return () => {
      active = false;
    };
  }, [accountId, ready, notificationSetupComplete, initialPermission, update]);
  useEffect(() => {
    if (!banner) return;
    const timeout = setTimeout(() => setBanner(null), 12000);
    return () => clearTimeout(timeout);
  }, [banner]);
  const remoteHydrated = useRef(false);
  const inboxRef = useRef<InboxEntry[]>([]);
  const merge = useCallback(
    async (entry: InboxEntry) => {
      if (
        !user ||
        (!entry.id.startsWith(user.id + ":") &&
          !entry.id.startsWith("evt:" + user.id + ":"))
      )
        return;
      const existing = inboxRef.current.find((row) => row.id === entry.id);
      const entries = [
        existing ?? entry,
        ...inboxRef.current.filter((row) => row.id !== entry.id),
      ].sort((a, b) => b.date.localeCompare(a.date));
      inboxRef.current = entries;
      setInbox(entries);
      try {
        await writeInbox(user.id, entries);
      } catch {
        setError("Unable to save the reminder inbox on this device");
      }
    },
    [user],
  );
  const latestPrefs = useRef(prefs);
  useEffect(() => {
    latestPrefs.current = prefs;
  }, [prefs]);
  const inboxFetchedAt = useRef(0);
  const remoteSnapshot = useRef<
    Awaited<ReturnType<typeof api.notificationPreferences>> | undefined
  >(undefined);
  const remoteFetchedAt = useRef(0);
  const deliveryState = useRef<string | null | undefined>(undefined);
  const lastPlan = useRef("");
  const lastRegistration = useRef(0);
  const lastPermission = useRef<NotificationPermission | undefined>(undefined);
  const work = useRef<Promise<void> | undefined>(undefined);
  const queued = useRef<
    "settings" | "foreground" | "item" | "manual" | "token" | undefined
  >(undefined);

  const syncOnce = useCallback(
    async (reason: NonNullable<typeof queued.current>) => {
      if (!accountId) {
        await reconcileReminders([]);
        return;
      }
      const current = () =>
        mounted.current && getSession()?.user.id === accountId;
      let preferences = latestPrefs.current;
      if (
        !preferences.ready ||
        onboardingRef.current !== "complete" ||
        !current()
      )
        return;
      const explicit = reason === "manual" || reason === "token";
      if (reason === "item" && deliveryState.current === "active") return;
      const allowed = await permission();
      if (!current()) return;
      const permissionChanged = lastPermission.current !== allowed;
      lastPermission.current = allowed;
      setStatus(allowed);
      if (reason === "foreground" && openedDeviceSettings.current) {
        openedDeviceSettings.current = false;
        if (allowed === "granted" && !preferences.remindersEnabled) {
          preferences.setReminderDelivery(true);
          return;
        }
      }
      if (deliveryState.current === undefined) {
        deliveryState.current = await readLocal("lapse.push.v2." + accountId);
        if (!current()) return;
      }
      const blocked = allowed === "denied" || allowed === "undetermined";
      const disableDevice = async () => {
        if (!current()) return;
        try {
          await reconcileReminders([]);
          lastPlan.current = "";
          if (!current()) return;
          await registerPush(false);
          if (!current()) return;
          await writeLocal("lapse.push.v2." + accountId, "inactive");
          deliveryState.current = "inactive";
        } catch {
          if (current())
            setError(
              "Unable to disable reminders on this device. Tap Retry in Settings.",
            );
        }
      };
      const removeBeforeRead =
        (blocked || !preferences.remindersEnabled) &&
        (permissionChanged || deliveryState.current !== "inactive" || explicit);
      if (removeBeforeRead) await disableDevice();
      if (!current()) return;
      const fetchRemote =
        explicit ||
        (reason === "settings" && latestPrefs.current.reminderChoicePending) ||
        !remoteSnapshot.current ||
        (reason === "foreground" &&
          Date.now() - remoteFetchedAt.current > 60000);
      if (
        explicit ||
        (reason !== "item" && Date.now() - inboxFetchedAt.current > 60000)
      ) {
        inboxFetchedAt.current = Date.now();
        void api
          .notificationInbox()
          .then(({ data }) => {
            if (!current()) return;
            const local = new Map(
              inboxRef.current.map((entry) => [entry.id, entry]),
            );
            for (const row of data)
              local.set(row.id, {
                id: row.id,
                itemId: row.item_id ?? "",
                title: row.title,
                body: row.body,
                date: row.created_at,
                read: !!row.read_at || local.get(row.id)?.read === true,
              });
            const entries = [...local.values()]
              .sort((a, b) => b.date.localeCompare(a.date))
              .slice(0, 200);
            inboxRef.current = entries;
            setInbox(entries);
            return writeInbox(accountId, entries);
          })
          .catch(() => {});
      }
      try {
        const remote = fetchRemote
          ? await api.notificationPreferences()
          : remoteSnapshot.current!;
        if (!current()) return;
        remoteSnapshot.current = remote;
        if (fetchRemote) remoteFetchedAt.current = Date.now();
        preferences = latestPrefs.current;
        if (remote.initialized) {
          const enabled = deliveryPreference(preferences, remote.enabled);
          const hydrateDefaults =
            !remoteHydrated.current && preferences.notificationRevision === 0;
          if (hydrateDefaults || enabled !== preferences.remindersEnabled) {
            const values = hydrateDefaults
              ? {
                  remindersEnabled: enabled,
                  reminderOffsets: remote.offsets,
                  reminderHour: remote.hour,
                  eventReminderMinutes: remote.event_timed_offsets_minutes ?? [
                    15,
                  ],
                  allDayReminderDays: remote.event_all_day_offsets_days ?? [0],
                }
              : { remindersEnabled: enabled };
            preferences.hydrateReminders(values);
            preferences = { ...preferences, ...values };
          }
        }
        remoteHydrated.current = true;
        if (
          !removeBeforeRead &&
          !preferences.remindersEnabled &&
          deliveryState.current !== "inactive"
        ) {
          await disableDevice();
          if (!current()) return;
        }
        const values = {
          enabled: preferences.remindersEnabled,
          offsets: preferences.reminderOffsets,
          hour: preferences.reminderHour,
          timezone: preferences.timezone,
          eventTimedOffsetsMinutes: preferences.eventReminderMinutes,
          eventAllDayOffsetsDays: preferences.allDayReminderDays,
        };
        const same = (a: number[], b: number[]) =>
          [...a].sort((x, y) => x - y).join() ===
          [...b].sort((x, y) => x - y).join();
        if (
          !remote.initialized ||
          remote.enabled !== values.enabled ||
          remote.hour !== values.hour ||
          (remote.timezone && remote.timezone !== values.timezone) ||
          !same(remote.offsets, values.offsets) ||
          !same(
            remote.event_timed_offsets_minutes ?? [15],
            values.eventTimedOffsetsMinutes,
          ) ||
          !same(
            remote.event_all_day_offsets_days ?? [0],
            values.eventAllDayOffsetsDays,
          )
        ) {
          await api.saveNotificationPreferences(values);
          if (!current()) return;
          remoteSnapshot.current = {
            ...remote,
            ...values,
            initialized: true,
            event_timed_offsets_minutes: values.eventTimedOffsetsMinutes,
            event_all_day_offsets_days: values.eventAllDayOffsetsDays,
          };
        }
        if (preferences.reminderChoicePending)
          preferences.confirmReminderDelivery(values.enabled);
        if (
          !values.enabled ||
          blocked ||
          (latestPrefs.current.reminderChoicePending &&
            !latestPrefs.current.remindersEnabled)
        )
          return;
        if (remote.configured && allowed === "granted") {
          if (
            deliveryState.current !== "active" ||
            reason === "token" ||
            permissionChanged ||
            Date.now() - lastRegistration.current > 6 * 3600000
          ) {
            const registered = await registerPush(true, values);
            if (!current()) return;
            if (registered) {
              if (deliveryState.current !== "active") {
                await reconcileReminders([]);
                if (!current()) return;
              }
              await writeLocal("lapse.push.v2." + accountId, "pending");
              deliveryState.current = "pending";
              if (!current()) return;
              await setScheduledHandoff(true);
              if (!current()) return;
              await writeLocal("lapse.push.v2." + accountId, "active");
              deliveryState.current = "active";
              lastRegistration.current = Date.now();
              lastPlan.current = "";
            }
          }
          if (
            deliveryState.current === "active" ||
            deliveryState.current === "pending"
          )
            return;
        }
        if (
          deliveryState.current === "active" ||
          deliveryState.current === "pending"
        ) {
          await setScheduledHandoff(false);
          if (!current()) return;
          await writeLocal("lapse.push.v2." + accountId, "inactive");
          deliveryState.current = "inactive";
        }
      } catch (reason) {
        if (!current()) return;
        if (reason instanceof NotificationProtocolError) {
          deliveryState.current = "inactive";
          await writeLocal("lapse.push.v2." + accountId, "inactive");
        }
        setError(
          reason instanceof ApiError && reason.status === 401
            ? "Sign in again if reminders cannot connect."
            : "Reminders couldn’t connect. Existing reminders are kept. Tap Retry in Settings.",
        );
        if (
          deliveryState.current === "active" ||
          deliveryState.current === "pending"
        )
          return;
      }
      if (!current() || allowed !== "granted" || !preferences.remindersEnabled)
        return;
      const { data } = await api.localReminders(
        preferences.reminderOffsets,
        preferences.reminderHour,
        preferences.timezone,
        preferences.eventReminderMinutes,
        preferences.allDayReminderDays,
      );
      if (!current()) return;
      const signature = JSON.stringify(
        data.map((row) => [row.id, row.scheduledAt, row.title, row.body]),
      );
      if (signature !== lastPlan.current || explicit) {
        await reconcileReminders(
          data,
          inboxRef.current.map((row) => row.id),
        );
        if (current()) lastPlan.current = signature;
      }
    },
    [accountId],
  );

  const enqueue = useCallback(
    (reason: NonNullable<typeof queued.current>) => {
      if (
        !queued.current ||
        ["manual", "token", "settings"].includes(reason) ||
        (reason === "foreground" && openedDeviceSettings.current)
      )
        queued.current = reason;
      if (work.current) return work.current;
      work.current = Promise.resolve()
        .then(async () => {
          while (queued.current && mounted.current) {
            const next = queued.current;
            queued.current = undefined;
            try {
              await syncOnce(next);
            } catch {
              if (mounted.current)
                setError("Unable to update reminders. Tap Retry in Settings.");
            }
          }
        })
        .finally(() => {
          work.current = undefined;
        });
      return work.current;
    },
    [syncOnce],
  );
  const sync = useCallback(async () => {
    setSyncing(true);
    setError("");
    try {
      await enqueue("manual");
    } finally {
      setSyncing(false);
    }
  }, [enqueue]);
  useEffect(() => {
    let active = true;
    if (user)
      readInbox(user.id).then((entries) => {
        if (active) {
          inboxRef.current = entries;
          setInbox(entries);
        }
      });
    return () => {
      active = false;
    };
  }, [user]);
  const preferenceKey = JSON.stringify([
    prefs.remindersEnabled,
    prefs.reminderChoicePending,
    prefs.reminderOffsets,
    prefs.reminderHour,
    prefs.timezone,
    prefs.eventReminderMinutes,
    prefs.allDayReminderDays,
  ]);
  useEffect(() => {
    if (!initializing && prefs.ready && onboarding === "complete")
      void enqueue("settings");
  }, [enqueue, initializing, prefs.ready, preferenceKey, onboarding]);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeItems((change) => {
      if (deliveryState.current === "active") return;
      void (async () => {
        if (change.cancelReminders && change.itemId) {
          await cancelItemReminders(change.itemId);
          lastPlan.current = "";
        }
        await enqueue("item");
      })().catch(() => setError("Unable to update reminders on this device"));
    });
    let lastForeground = 0;
    const app = AppState.addEventListener("change", (state) => {
      if (
        state === "active" &&
        (openedDeviceSettings.current || Date.now() - lastForeground > 15000)
      ) {
        lastForeground = Date.now();
        void enqueue("foreground");
      }
    });
    let seenToken: string | undefined;
    const tokens =
      accountId &&
      Platform.OS !== "web" &&
      Constants.executionEnvironment !== "storeClient"
        ? Notifications.addPushTokenListener((token) => {
            if (seenToken === token.data) return;
            const initialToken = seenToken === undefined;
            seenToken = token.data;
            if (!initialToken || !work.current) void enqueue("token");
          })
        : null;
    const timer = setInterval(() => {
      if (
        AppState.currentState === "active" &&
        deliveryState.current !== "active"
      )
        void enqueue("item");
    }, 6 * 3600000);
    return () => {
      mounted.current = false;
      tokens?.remove();
      unsubscribe();
      app.remove();
      clearInterval(timer);
    };
  }, [accountId, enqueue]);
  useEffect(() => {
    if (
      initializing ||
      !user ||
      onboarding !== "complete" ||
      Platform.OS === "web" ||
      Constants.executionEnvironment === "storeClient"
    )
      return;
    const belongsToAccount = (entry: InboxEntry) =>
      entry.id.startsWith(user.id + ":") ||
      entry.id.startsWith("evt:" + user.id + ":");
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const entry = inboxEntry(notification);
        return {
          shouldPlaySound: true,
          shouldSetBadge: false,
          shouldShowBanner: !(
            AppState.currentState === "active" &&
            entry &&
            belongsToAccount(entry)
          ),
          shouldShowList: true,
        };
      },
    });
    const received = Notifications.addNotificationReceivedListener(
      (notification) => {
        const entry = inboxEntry(notification);
        if (entry && belongsToAccount(entry)) {
          void merge(entry);
          if (
            AppState.currentState === "active" &&
            lastBanner.current !== entry.id
          ) {
            lastBanner.current = entry.id;
            setBanner(entry);
          }
        }
        if (
          user &&
          notification.request.content.data?.test === true &&
          entry?.id.startsWith(user.id + ":")
        ) {
          void writeLocal(`lapse.push.verified.${user.id}`, "received").catch(
            () => {},
          );
        }
      },
    );
    const open = (response: Notifications.NotificationResponse) => {
      const entry = inboxEntry(response.notification);
      if (
        entry &&
        user &&
        (entry.id.startsWith(user.id + ":") ||
          entry.id.startsWith("evt:" + user.id + ":"))
      ) {
        if (response.notification.request.content.data?.test === true) {
          void writeLocal(`lapse.push.verified.${user.id}`, "received").catch(
            () => {},
          );
        }
        if (!entry.itemId) {
          router.push("/notifications");
          return;
        }
        void merge(entry);
        router.push({ pathname: "/item/[id]", params: { id: entry.itemId } });
      }
    };
    const response =
      Notifications.addNotificationResponseReceivedListener(open);
    void Notifications.getLastNotificationResponseAsync()
      .then((last) => {
        if (last) {
          open(last);
          void Notifications.clearLastNotificationResponseAsync();
        }
      })
      .catch(() => {});
    return () => {
      received.remove();
      response.remove();
      Notifications.setNotificationHandler(null);
    };
  }, [merge, user, initializing, onboarding]);
  const openDeviceSettings = async () => {
    if (!mounted.current || getSession()?.user.id !== accountId) return;
    openedDeviceSettings.current = true;
    try {
      await Linking.openSettings();
    } catch {
      openedDeviceSettings.current = false;
      Alert.alert(
        "Device settings",
        "Open your device settings to change notification access for Lapse.",
      );
    }
  };
  const setEnabled = async (enabled: boolean, finishSetup = false) => {
    if (!accountId || changing.current) return;
    const current = () =>
      mounted.current && getSession()?.user.id === accountId;
    if (!current()) return;
    setError("");
    if (!enabled) {
      openedDeviceSettings.current = false;
      prefs.setReminderDelivery(false, finishSetup);
      return;
    }
    changing.current = true;
    setChangingPermission(true);
    try {
      const before = await permission();
      if (!current()) return;
      const allowed =
        before === "undetermined" ? await permission(true) : before;
      if (!current()) return;
      setStatus(allowed);
      if (allowed === "granted" || finishSetup) {
        prefs.setReminderDelivery(allowed === "granted", finishSetup);
      } else if (allowed === "denied") {
        Alert.alert(
          "Allow notifications",
          "Open device settings to allow notifications for Lapse.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open settings", onPress: () => void openDeviceSettings() },
          ],
        );
      }
    } catch {
      if (current())
        setError("Unable to check notification permission. Please try again.");
    } finally {
      changing.current = false;
      if (current()) setChangingPermission(false);
    }
  };
  const markRead = async (id: string) => {
    if (!user) return;
    const entries = inboxRef.current.map((row) =>
      row.id === id ? { ...row, read: true } : row,
    );
    inboxRef.current = entries;
    setInbox(entries);
    try {
      await api.readNotification(id).catch(() => {});
      await writeInbox(user.id, entries);
    } catch {
      setError("Unable to save the reminder inbox on this device");
    }
  };
  return (
    <Context.Provider
      value={{
        permission: status,
        onboarding,
        changingPermission,
        error,
        syncing,
        inbox,
        sync,
        setEnabled,
        markRead,
        unread: inbox.filter((row) => !row.read).length,
        markAllRead: async () => {
          if (!user) return;
          try {
            await api.readNotification();
            const entries = inboxRef.current.map((row) => ({
              ...row,
              read: true,
            }));
            inboxRef.current = entries;
            setInbox(entries);
            await writeInbox(user.id, entries);
          } catch {
            setError("Unable to mark reminders read. Please retry");
          }
        },
      }}
    >
      {children}
      {banner ? (
        <NotificationBanner
          entry={banner}
          onDismiss={() => setBanner(null)}
          onOpen={() => {
            setBanner(null);
            void markRead(banner.id);
            if (banner.itemId)
              router.push({
                pathname: "/item/[id]",
                params: { id: banner.itemId },
              });
            else router.push("/notifications");
          }}
        />
      ) : null}
    </Context.Provider>
  );
}
export const useLocalNotifications = () => useContext(Context);
