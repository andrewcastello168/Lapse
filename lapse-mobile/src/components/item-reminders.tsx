import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Text } from "./typography";
import { Button } from "./ui";
import { ReminderPicker } from "./reminder-picker";
import { api } from "@/services/api";
import { usePreferences } from "@/context/preferences";
export function ItemReminders({ id }: { id: string }) {
  const { colors: c, reminderOffsets } = usePreferences();
  const [value, setValue] = useState<number[] | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    void api
      .itemNotificationPreferences(id)
      .then((result) => {
        if (!active) return;
        setValue(
          result.mode === "INHERIT"
            ? null
            : result.mode === "OVERRIDE"
              ? result.offsets
              : [],
        );
      })
      .catch(() => {
        if (active)
          setError(
            "Unable to load item reminders. Check your connection and retry.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, retry]);
  async function save(offsets: number[] | null) {
    if (lock.current) return;
    lock.current = true;
    setValue(offsets);
    setBusy(true);
    setError("");
    try {
      await api.saveItemNotificationPreferences(id, {
        mode:
          offsets === null
            ? "INHERIT"
            : offsets.length
              ? "OVERRIDE"
              : "DISABLED",
        offsets: offsets ?? [],
      });
    } catch {
      setError(
        "Unable to save item reminders. Your choices are kept; please retry.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <View
      style={{
        marginTop: 24,
        paddingTop: 20,
        borderTopWidth: 1,
        borderColor: c.border,
      }}
    >
      {loading ? (
        <ActivityIndicator
          accessibilityLabel="Loading item reminders"
          color={c.accent}
        />
      ) : null}
      {value !== undefined ? (
        <ReminderPicker
          kind="days"
          title="Expiration reminders"
          value={value}
          defaults={reminderOffsets}
          disabled={busy}
          onChange={(offsets) => void save(offsets)}
        />
      ) : null}
      {error ? (
        <>
          <Text
            accessibilityRole="alert"
            style={{ color: c.danger, marginTop: 12 }}
          >
            {error}
          </Text>
          {value === undefined ? (
            <Button
              title="Retry"
              variant="secondary"
              disabled={loading}
              onPress={() => {
                setLoading(true);
                setError("");
                setRetry((n) => n + 1);
              }}
            />
          ) : (
            <Button
              title="Retry saving"
              variant="secondary"
              onPress={() => void save(value)}
            />
          )}
        </>
      ) : null}
    </View>
  );
}
