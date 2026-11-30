import { MotionPressable } from "@/components/pressable";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, Switch, View } from "react-native";
import { Text } from "@/components/typography";
import { Check, ChevronRight, UserRound } from "lucide-react-native";
import Constants from "expo-constants";
import { Button, Input, Screen } from "@/components/ui";
import { useAuth } from "@/context/auth";
import { usePreferences, type Mode } from "@/context/preferences";
import { useLocalNotifications } from "@/context/notifications";
import { api } from "@/services/api";
import { ReminderPicker } from "@/components/reminder-picker";
import { hourClock } from "@/utils/item-dates";
import {
  timezoneCatalogue,
  searchTimezones,
  timezoneOffset,
} from "@/utils/timezones";
const titles: Record<string, string> = {
  profile: "Profile",
  edit: "Edit profile",
  password: "Change password",
  notifications: "Notifications",
  appearance: "Appearance",
  timezone: "Timezone",
  about: "About Lapse",
};
export default function Settings() {
  const params = useLocalSearchParams<{ section?: string }>();
  const section =
    params.section === "reminder"
      ? "notifications"
      : (params.section ?? "profile");
  const prefs = usePreferences();
  const c = prefs.colors;
  const { user, updateUser, signOut } = useAuth();
  const notifications = useLocalNotifications();
  const permissionAllowed = notifications.permission === "granted";
  const permissionUnavailable = notifications.permission === "unsupported";
  const [name, setName] = useState(user?.name ?? "");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [zoneLimit, setZoneLimit] = useState(50);
  const back = () =>
    router.canGoBack() ? router.back() : router.replace("/(tabs)/preferences");
  async function save() {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      if (section === "edit") {
        if (!name.trim()) throw new Error("Enter your name");
        await updateUser(await api.profile({ name: name.trim() }));
        setMessage("Your profile has been updated");
      } else {
        if (password.length < 8) throw new Error("Use at least 8 characters");
        if (password !== confirmation) throw new Error("Passwords must match");
        await api.changePassword(current, password);
        await signOut();
        router.replace("/auth?mode=signin&passwordChanged=1");
      }
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to save settings",
      );
    } finally {
      setBusy(false);
    }
  }
  const supported = useMemo(
    () => timezoneCatalogue(prefs.timezone),
    [prefs.timezone],
  );
  const matches = useMemo(
    () => searchTimezones(supported, search),
    [supported, search],
  );
  const heading = (label: string) => (
    <Text
      accessibilityRole="header"
      style={{
        color: c.text,
        fontSize: 17,
        fontWeight: "700",
        marginBottom: 7,
      }}
    >
      {label}
    </Text>
  );
  const row = (
    label: string,
    value: string,
    onPress: () => void,
    selected = false,
  ) => (
    <MotionPressable
      key={label}
      accessibilityRole="button"
      onPress={onPress}
      style={{
        minHeight: 57,
        flexDirection: "row",
        gap: 12,
        alignItems: "center",
        borderBottomWidth: 0.5,
        borderColor: c.border,
        paddingVertical: 12,
      }}
    >
      <Text style={{ color: c.text, fontSize: 14, flex: 1 }}>{label}</Text>
      {value ? (
        <Text
          style={{
            color: c.muted,
            fontSize: 12,
            flexShrink: 1,
            maxWidth: "55%",
            textAlign: "right",
          }}
        >
          {value}
        </Text>
      ) : null}
      {selected ? (
        <Check size={19} color={c.accentDark} />
      ) : (
        <ChevronRight size={16} color={c.muted} />
      )}
    </MotionPressable>
  );
  return (
    <Screen title={titles[section] ?? "Settings"} onBack={back}>
      {section === "profile" ? (
        <>
          <View style={{ alignItems: "center", paddingVertical: 30 }}>
            <View
              style={{
                padding: 22,
                borderRadius: 50,
                backgroundColor: c.accentTint,
              }}
            >
              <UserRound size={44} color={c.accentDark} />
            </View>
            <Text
              style={{
                fontSize: 26,
                fontWeight: "700",
                color: c.text,
                marginTop: 18,
              }}
            >
              {user?.name}
            </Text>
            <Text style={{ color: c.muted, fontSize: 14, marginTop: 7 }}>
              {user?.email}
            </Text>
          </View>
          {row("Edit profile", "", () => router.push("/settings?section=edit"))}
          {row("Change password", "", () =>
            router.push("/settings?section=password"),
          )}
          {row("Timezone", prefs.timezone, () =>
            router.push("/settings?section=timezone"),
          )}
        </>
      ) : null}
      {section === "edit" ? (
        <View style={{ marginTop: 24 }}>
          <Input
            label="Name"
            value={name}
            onChangeText={setName}
            maxLength={100}
          />
          <Input label="Email" value={user?.email ?? ""} editable={false} />
          <Button
            title={busy ? "Saving…" : "Save profile"}
            disabled={busy}
            onPress={() => void save()}
          />
        </View>
      ) : null}
      {section === "password" ? (
        <View style={{ marginTop: 24 }}>
          <Text style={{ color: c.muted, lineHeight: 22, marginBottom: 24 }}>
            Changing your password signs out your devices. You can sign in again
            with your new password.
          </Text>
          <Input
            label="Current password"
            value={current}
            onChangeText={setCurrent}
            secureTextEntry
            autoComplete="current-password"
            maxLength={128}
          />
          <Input
            label="New password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
            maxLength={128}
          />
          <Input
            label="Confirm new password"
            value={confirmation}
            onChangeText={setConfirmation}
            secureTextEntry
            autoComplete="new-password"
            maxLength={128}
          />
          {confirmation && password !== confirmation ? (
            <Text style={{ color: c.danger }}>Passwords must match</Text>
          ) : null}
          <Button
            title={busy ? "Updating…" : "Change password"}
            disabled={
              busy ||
              !current ||
              password.length < 8 ||
              password !== confirmation
            }
            onPress={() => void save()}
          />
        </View>
      ) : null}
      {section === "notifications" ? (
        <View style={{ gap: 24, paddingTop: 14 }}>
          <View>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 52,
              }}
            >
              <Text style={{ flex: 1, color: c.text }}>Push notifications</Text>
              <Switch
                accessibilityLabel="Push notifications"
                value={prefs.remindersEnabled}
                trackColor={{ true: c.accent, false: c.border }}
                onValueChange={(enabled) => {
                  prefs.update({ remindersEnabled: enabled });
                  if (enabled && notifications.permission === "undetermined")
                    void notifications.requestPermission();
                }}
              />
            </View>
          </View>
          <View>
            {heading("Default Reminders")}
            <ReminderPicker
              label="Events"
              title="Event reminders"
              kind="minutes"
              value={prefs.eventReminderMinutes}
              onChange={(value) =>
                prefs.update({ eventReminderMinutes: value ?? [] })
              }
            />
            <ReminderPicker
              label="Expirations"
              title="Expiration reminders"
              kind="days"
              value={prefs.reminderOffsets}
              time={hourClock(prefs.reminderHour)}
              onChange={(value, time) =>
                prefs.update({
                  reminderOffsets: value ?? [],
                  reminderHour: time
                    ? Number(time.slice(0, 2))
                    : prefs.reminderHour,
                })
              }
            />
          </View>
          <View style={{ gap: 12 }}>
            {heading("Device")}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 52,
              }}
            >
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: c.text }}>Notification permission</Text>
                <Text style={{ color: c.muted, fontSize: 13 }}>
                  {permissionUnavailable
                    ? "Unavailable on this device"
                    : permissionAllowed
                      ? "Allowed"
                      : "Not allowed"}
                </Text>
              </View>
              <Switch
                accessibilityLabel="Notification permission"
                accessibilityHint={
                  notifications.permission === "undetermined"
                    ? "Requests notification permission"
                    : "Opens device settings"
                }
                value={permissionAllowed}
                disabled={permissionUnavailable}
                trackColor={{ true: c.accent, false: c.border }}
                onValueChange={() => void notifications.managePermission()}
              />
            </View>
            {notifications.error ? (
              <>
                <Text
                  accessibilityRole="alert"
                  style={{ color: c.danger, lineHeight: 21 }}
                >
                  {notifications.error}
                </Text>
                <Button
                  title="Retry reminder connection"
                  variant="secondary"
                  disabled={notifications.syncing}
                  onPress={() => void notifications.sync()}
                />
              </>
            ) : null}
          </View>
        </View>
      ) : null}
      {section === "appearance" ? (
        <View style={{ marginTop: 20 }}>
          {(["System", "Light", "Dark"] as Mode[]).map((mode) =>
            row(
              mode,
              mode === "System" ? "Follow device appearance" : "",
              () => prefs.update({ mode }),
              prefs.mode === mode,
            ),
          )}
        </View>
      ) : null}
      {section === "timezone" ? (
        <View style={{ marginTop: 20 }}>
          <Text style={{ color: c.muted, lineHeight: 22, marginBottom: 18 }}>
            Dates and reminders follow your selected timezone.
          </Text>
          {row(
            "Automatic timezone",
            prefs.timezoneMode === "automatic" ? "On" : "Off",
            () =>
              prefs.update({
                timezoneMode: "automatic",
                timezone:
                  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
              }),
            prefs.timezoneMode === "automatic",
          )}
          <Text style={{ color: c.muted, marginBottom: 12 }}>
            Selected: {prefs.timezone.replaceAll("_", " ")} (
            {timezoneOffset(prefs.timezone)}). Select a city below for a manual
            override.
          </Text>
          <Input
            label="Find a timezone"
            value={search}
            onChangeText={(text) => {
              setSearch(text);
              setZoneLimit(50);
            }}
            placeholder="Search city or region"
            autoCapitalize="none"
          />
          {matches.slice(0, zoneLimit).map((value) =>
            row(
              value.replaceAll("_", " "),
              timezoneOffset(value),
              () => {
                try {
                  new Intl.DateTimeFormat("en", { timeZone: value }).format();
                } catch {
                  setError(
                    "This timezone is unavailable on your device. Choose a nearby city with the same timezone.",
                  );
                  return;
                }
                setError("");
                prefs.update({ timezone: value, timezoneMode: "manual" });
              },
              prefs.timezoneMode === "manual" && prefs.timezone === value,
            ),
          )}
          {!matches.length ? (
            <Text style={{ color: c.muted }}>
              No matching timezones. Try a city or region.
            </Text>
          ) : null}
          {matches.length > zoneLimit ? (
            <Button
              title="Show more timezones"
              variant="secondary"
              onPress={() => setZoneLimit((n) => n + 50)}
            />
          ) : null}
        </View>
      ) : null}
      {section === "about" ? (
        <View style={{ paddingVertical: 30 }}>
          <Text
            style={{
              color: c.text,
              fontSize: 36,
              fontWeight: "800",
              letterSpacing: -1,
            }}
          >
            lapse.
          </Text>
          <Text
            style={{
              color: c.muted,
              lineHeight: 24,
              fontSize: 15,
              marginTop: 18,
            }}
          >
            Your personal expiration and renewal manager.
          </Text>
          <Text
            style={{
              color: c.muted,
              lineHeight: 22,
              fontSize: 13,
              marginTop: 20,
            }}
          >
            Track subscriptions, documents, memberships, and the dates that
            matter. Lapse tracks schedules and confirmed validity; it does not
            process payments or verify external renewals.
          </Text>
          <Text style={{ color: c.muted, fontSize: 12, marginTop: 30 }}>
            Version {Constants.expoConfig?.version ?? "1.0.0"} · {Platform.OS}
          </Text>
        </View>
      ) : null}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: c.danger, lineHeight: 22, marginVertical: 18 }}
        >
          {error}
        </Text>
      ) : null}
      {message ? (
        <Text
          style={{ color: c.accentDark, lineHeight: 22, marginVertical: 18 }}
        >
          {message}
        </Text>
      ) : null}
    </Screen>
  );
}
