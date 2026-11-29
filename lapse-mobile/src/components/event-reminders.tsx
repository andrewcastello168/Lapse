import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Text } from "./typography";
import { Button } from "./ui";
import { Feedback } from "./feedback";
import { ReminderPicker, reminderLabel } from "./reminder-picker";
import { api } from "@/services/api";
import { usePreferences } from "@/context/preferences";

export function EventReminders({
  id,
  allDay,
}: {
  id: string;
  allDay: boolean;
}) {
  const prefs = usePreferences();
  const [value, setValue] = useState<number[] | null>(null);
  const [saved, setSaved] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const lock = useRef(false);
  const key = JSON.stringify(value);
  const kind = allDay ? "days" : "minutes";
  const defaults = allDay
    ? prefs.allDayReminderDays
    : prefs.eventReminderMinutes;
  const defaultLabel = defaults.length
    ? "Use default · " + reminderLabel(defaults[0], kind, "On the event day")
    : "Use default · None";
  useEffect(() => {
    let active = true;
    void api
      .eventReminderPreferences(id)
      .then((result) => {
        if (!active) return;
        const next =
          result.mode === "INHERIT"
            ? null
            : result.mode === "DISABLED"
              ? []
              : result.event_offsets.map((entry) => entry.value);
        setValue(next);
        setSaved(JSON.stringify(next));
      })
      .catch(() => {
        if (active) setError("Couldn’t load reminders.");
      });
    return () => {
      active = false;
    };
  }, [id, retry]);
  const save = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api.saveEventReminderPreferences(id, {
        mode:
          value === null ? "INHERIT" : value.length ? "OVERRIDE" : "DISABLED",
        eventOffsets: (value ?? []).map((value) => ({
          unit: allDay ? "DAY" : "MINUTE",
          value,
        })),
      });
      setSaved(key);
    } catch {
      setError("Couldn’t save reminders. Your changes are kept.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <View style={{ marginTop: 20 }}>
      {saved === undefined ? (
        <Feedback
          loading={!error}
          error={error}
          retry={() => {
            setError("");
            setRetry((n) => n + 1);
          }}
        />
      ) : (
        <>
          <ReminderPicker
            value={value}
            onChange={setValue}
            kind={kind}
            onDay="On the event day"
            defaultLabel={defaultLabel}
            label="Event reminders"
          />
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ color: prefs.colors.danger }}
            >
              {error}
            </Text>
          ) : null}
          {saved !== key ? (
            <Button
              title={busy ? "Saving…" : "Save event reminders"}
              disabled={busy}
              onPress={() => void save()}
            />
          ) : null}
        </>
      )}
    </View>
  );
}
