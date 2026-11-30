import { MotionPressable } from "@/components/pressable";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { Text } from "./typography";
import { BottomSheet } from "./bottom-sheet";
import { Button, Input } from "./ui";
import { SelectionRow } from "./selection-row";
import { useThemeColors } from "@/context/preferences";
import {
  timezoneCatalogue,
  searchTimezones,
  timezoneOffset,
} from "@/utils/timezones";
export function EventTimezonePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (zone: string) => void;
}) {
  const c = useThemeColors(),
    [open, setOpen] = useState(false),
    [search, setSearch] = useState(""),
    [limit, setLimit] = useState(30),
    [error, setError] = useState("");
  const zones = useMemo(() => timezoneCatalogue(value), [value]);
  const filtered = useMemo(
    () => searchTimezones(zones, search),
    [zones, search],
  );
  return (
    <View style={{ marginBottom: 20 }}>
      <Text
        style={{
          color: c.text,
          fontWeight: "600",
          fontSize: 13,
          marginBottom: 8,
        }}
      >
        Event timezone
      </Text>
      <MotionPressable
        accessibilityRole="button"
        accessibilityLabel="Choose event timezone"
        onPress={() => setOpen(true)}
        style={{
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 12,
          padding: 14,
          minHeight: 50,
        }}
      >
        <Text style={{ color: c.text }}>
          {value.replaceAll("_", " ")} · {timezoneOffset(value)}
        </Text>
      </MotionPressable>
      <BottomSheet visible={open} onClose={() => setOpen(false)}>
        <Text
          style={{
            color: c.text,
            fontSize: 22,
            fontWeight: "700",
            marginBottom: 20,
          }}
        >
          Event timezone
        </Text>
        <Input
          label="Find a city or timezone"
          value={search}
          onChangeText={(text) => {
            setSearch(text);
            setLimit(30);
          }}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {filtered.slice(0, limit).map((zone) => (
          <SelectionRow
            key={zone}
            label={zone.replaceAll("_", " ")}
            description={timezoneOffset(zone)}
            selected={zone === value}
            onPress={() => {
              try {
                new Intl.DateTimeFormat("en", { timeZone: zone }).format();
                onChange(zone);
                setOpen(false);
                setError("");
              } catch {
                setError(
                  "This timezone is unavailable on your device. Choose a nearby city.",
                );
              }
            }}
          />
        ))}
        {!filtered.length ? (
          <Text style={{ color: c.muted, marginBottom: 20 }}>
            No matching timezone. Try a city or region.
          </Text>
        ) : null}
        {error ? (
          <Text
            accessibilityRole="alert"
            style={{ color: c.danger, marginVertical: 12 }}
          >
            {error}
          </Text>
        ) : null}
        {filtered.length > limit ? (
          <Button
            title="Show more timezones"
            variant="secondary"
            onPress={() => setLimit((n) => n + 30)}
          />
        ) : null}
        <Button
          title="Close"
          variant="secondary"
          onPress={() => setOpen(false)}
        />
      </BottomSheet>
    </View>
  );
}
