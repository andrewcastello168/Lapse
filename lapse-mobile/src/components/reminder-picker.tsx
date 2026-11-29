import { useState } from "react";
import { Pressable, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { useThemeColors } from "@/context/preferences";
import { BottomSheet } from "./bottom-sheet";
import { SelectionRow } from "./selection-row";
import { Text } from "./typography";
import { Button, Input } from "./ui";

const minutes = [0, 5, 10, 15, 30, 60, 120, 1440];
const days = [0, 1, 3, 7, 14, 30];
export function reminderLabel(
  value: number,
  kind: "minutes" | "days",
  onDay = "On expiration day",
) {
  if (value === 0) return kind === "minutes" ? "At the time of event" : onDay;
  const units =
    kind === "minutes"
      ? ([
          [10080, "week"],
          [1440, "day"],
          [60, "hour"],
          [1, "minute"],
        ] as const)
      : ([
          [7, "week"],
          [1, "day"],
        ] as const);
  const [size, unit] = units.find(([size]) => value % size === 0)!;
  const amount = value / size;
  return `${amount} ${unit}${amount === 1 ? "" : "s"} before`;
}

export function ReminderPicker({
  value,
  onChange,
  kind,
  label = "Reminder",
  onDay,
  defaultLabel = "Use default",
}: {
  value: number[] | null;
  onChange: (value: number[] | null) => void;
  kind: "minutes" | "days";
  label?: string;
  onDay?: string;
  defaultLabel?: string;
}) {
  const c = useThemeColors();
  const [choice, setChoice] = useState<number | null>(null);
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState("");
  const [factor, setFactor] = useState(1);
  const entries = value?.length ? value : [null];
  const presets = kind === "minutes" ? minutes : days;
  const open = (index: number) => {
    setCustom(false);
    setText("");
    setFactor(1);
    setChoice(index);
  };
  const select = (next: number | "none" | "default" | "remove") => {
    const values = [...(value ?? [])];
    if (next === "default") onChange(null);
    else if (next === "none") onChange([]);
    else if (next === "remove") onChange(values.filter((_, i) => i !== choice));
    else {
      values[choice ?? 0] = next;
      onChange([...new Set(values)]);
    }
    setChoice(null);
  };
  const amount = Number(text) * factor;
  const valid = amount > 0 && amount <= (kind === "minutes" ? 525600 : 365);
  return (
    <View style={{ gap: 8, marginVertical: 10 }}>
      <Text style={{ color: c.text, fontWeight: "600" }}>{label}</Text>
      {entries.map((entry, index) => (
        <Pressable
          key={index}
          accessibilityRole="button"
          onPress={() => open(index)}
          style={{
            minHeight: 48,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            borderWidth: 1,
            borderColor: c.border,
            borderRadius: 12,
            padding: 12,
          }}
        >
          <Text style={{ flex: 1, color: c.text }}>
            {entry === null
              ? value === null
                ? defaultLabel
                : "None"
              : reminderLabel(entry, kind, onDay)}
          </Text>
          <ChevronRight color={c.muted} size={17} />
        </Pressable>
      ))}
      {!!value?.length && value.length < 10 ? (
        <Button
          title="Add reminder"
          variant="secondary"
          onPress={() => open(value.length)}
        />
      ) : null}
      <BottomSheet visible={choice !== null} onClose={() => setChoice(null)}>
        <Text
          style={{
            color: c.text,
            fontSize: 20,
            fontWeight: "700",
            marginBottom: 10,
          }}
        >
          {label}
        </Text>
        {custom ? (
          <>
            <Input
              label="Amount"
              value={text}
              keyboardType="number-pad"
              maxLength={6}
              onChangeText={(value) => setText(value.replace(/\D/g, ""))}
            />
            {(kind === "minutes"
              ? ([
                  [1, "Minutes"],
                  [60, "Hours"],
                  [1440, "Days"],
                  [10080, "Weeks"],
                ] as const)
              : ([
                  [1, "Days"],
                  [7, "Weeks"],
                ] as const)
            ).map(([size, unit]) => (
              <SelectionRow
                key={unit}
                label={unit}
                selected={size === factor}
                onPress={() => setFactor(size)}
              />
            ))}
            <Button
              title="Use reminder"
              disabled={!valid}
              onPress={() => select(amount)}
            />
          </>
        ) : (
          <>
            {choice === 0 && defaultLabel ? (
              <SelectionRow
                label={defaultLabel}
                selected={value === null}
                onPress={() => select("default")}
              />
            ) : null}
            {choice === 0 ? (
              <SelectionRow
                label="None"
                selected={value?.length === 0}
                onPress={() => select("none")}
              />
            ) : null}
            {presets.map((number) => (
              <SelectionRow
                key={number}
                label={reminderLabel(number, kind, onDay)}
                selected={number === value?.[choice ?? -1]}
                onPress={() => select(number)}
              />
            ))}
            <SelectionRow
              label="Custom"
              selected={false}
              onPress={() => setCustom(true)}
            />
            {choice !== null && value && choice < value.length && (
              <SelectionRow
                label="Remove this reminder"
                selected={false}
                onPress={() => select("remove")}
              />
            )}
          </>
        )}
      </BottomSheet>
    </View>
  );
}
