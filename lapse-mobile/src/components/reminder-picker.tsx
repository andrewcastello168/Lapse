import { MotionPressable } from "@/components/pressable";
import { useState } from "react";
import { View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { useThemeColors } from "@/context/preferences";
import { clockDate, formatTime } from "@/utils/item-dates";
import { BottomSheet } from "./bottom-sheet";
import { ClockInput } from "./clock-input";
import { SelectionRow } from "./selection-row";
import { Text } from "./typography";
import { Button, Input } from "./ui";

type Kind = "minutes" | "days";
const minuteOptions = [0, 5, 10, 15, 30, 60, 120, 1440, 10080];
const dayOptions = [0, 1, 3, 7, 14, 30];
const minuteUnits = [
  [1, "minute"],
  [60, "hour"],
  [1440, "day"],
  [10080, "week"],
] as const;
const dayUnits = [
  [1, "day"],
  [7, "week"],
] as const;
const normalize = (values: number[]) =>
  [...new Set(values)].sort((a, b) => a - b);
const same = (a: number[] | null, b: number[] | null) =>
  a === b ||
  (a !== null && b !== null && normalize(a).join() === normalize(b).join());

function reminderAmount(value: number, kind: Kind) {
  const units = kind === "minutes" ? minuteUnits : dayUnits;
  const [size, name] = [...units]
    .reverse()
    .find(([size]) => value % size === 0)!;
  const amount = value / size;
  return `${amount} ${name}${amount === 1 ? "" : "s"}`;
}

function reminderLabel(value: number, kind: Kind, onDay: string) {
  if (value === 0) return kind === "minutes" ? "At the time of event" : onDay;
  return reminderAmount(value, kind) + " before";
}

export function reminderSummary(
  values: number[],
  kind: Kind,
  onDay = "On expiration day",
) {
  if (!values.length) return "None";
  const offsets = normalize(values).filter((value) => value > 0);
  return [
    values.includes(0) ? reminderLabel(0, kind, onDay) : "",
    offsets.length
      ? offsets.map((value) => reminderAmount(value, kind)).join(", ") +
        " before"
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function ReminderPicker({
  value,
  onChange,
  kind,
  label = "Reminders",
  title = label,
  onDay = "On expiration day",
  defaults,
  time,
  disabled = false,
}: {
  value: number[] | null;
  onChange: (values: number[] | null, time: string | undefined) => void;
  kind: Kind;
  label?: string;
  title?: string;
  onDay?: string;
  defaults?: number[];
  time?: string;
  disabled?: boolean;
}) {
  const c = useThemeColors();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<number[] | null>(null);
  const [draftTime, setDraftTime] = useState(time);
  const [custom, setCustom] = useState(false);
  const [amount, setAmount] = useState("");
  const [factor, setFactor] = useState(1);
  const presets = kind === "minutes" ? minuteOptions : dayOptions;
  const customValues = (draft ?? []).filter(
    (value) => !presets.includes(value),
  );
  const options = normalize([...presets, ...customValues]);
  const offset = Number(amount) * factor;
  const valid = offset > 0 && offset <= (kind === "minutes" ? 525600 : 365);
  const defaultSummary =
    defaults === undefined ? "" : reminderSummary(defaults, kind, onDay);
  const summary =
    value === null
      ? `Default · ${defaultSummary}`
      : reminderSummary(value, kind, onDay);
  const selection = draft ?? [];
  const save = () => {
    if (!same(value, draft) || time !== draftTime) onChange(draft, draftTime);
    setOpen(false);
  };
  return (
    <>
      <MotionPressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: summary }}
        disabled={disabled}
        onPress={() => {
          setDraft(value);
          setDraftTime(time);
          setCustom(false);
          setOpen(true);
        }}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 58,
          gap: 12,
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 12,
          padding: 12,
          marginVertical: 6,
          opacity: disabled ? 0.55 : 1,
        }}
      >
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: c.text, fontWeight: "600" }}>{label}</Text>
          <Text style={{ color: c.muted, fontSize: 13, lineHeight: 19 }}>
            {summary}
            {time && value?.length ? " · " + formatTime(clockDate(time)) : ""}
          </Text>
        </View>
        <ChevronRight color={c.muted} size={18} />
      </MotionPressable>
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        footer={
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <View style={{ flexGrow: 1 }}>
              <Button
                title={custom ? "Back" : "Cancel"}
                variant="secondary"
                onPress={() => (custom ? setCustom(false) : setOpen(false))}
              />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Button
                title={custom ? "Add reminder" : "Save"}
                disabled={custom && !valid}
                onPress={
                  custom
                    ? () => {
                        setDraft(normalize([...selection, offset]));
                        setCustom(false);
                      }
                    : save
                }
              />
            </View>
          </View>
        }
      >
        <Text
          accessibilityRole="header"
          style={{
            color: c.text,
            fontSize: 20,
            fontWeight: "700",
            marginBottom: 12,
          }}
        >
          {custom ? "Custom reminder" : title}
        </Text>
        {custom ? (
          <>
            <Input
              label="How many?"
              value={amount}
              keyboardType="number-pad"
              maxLength={6}
              onChangeText={(text) => setAmount(text.replace(/\D/g, ""))}
            />
            {(kind === "minutes" ? minuteUnits : dayUnits).map(
              ([size, name]) => (
                <SelectionRow
                  key={size}
                  label={name[0].toUpperCase() + name.slice(1) + "s"}
                  selected={factor === size}
                  onPress={() => setFactor(size)}
                />
              ),
            )}
            <Text style={{ color: c.muted, marginTop: 12 }}>
              {valid
                ? reminderLabel(offset, kind, onDay)
                : "Choose a time up to one year before."}
            </Text>
          </>
        ) : (
          <>
            {defaults !== undefined ? (
              <SelectionRow
                label="Use default"
                description={defaultSummary}
                selected={draft === null}
                onPress={() => setDraft(null)}
              />
            ) : null}
            <SelectionRow
              label="None"
              selected={draft?.length === 0}
              onPress={() => setDraft([])}
            />
            {options.map((option) => (
              <SelectionRow
                key={option}
                label={reminderLabel(option, kind, onDay)}
                multiple
                selected={selection.includes(option)}
                disabled={selection.length >= 10 && !selection.includes(option)}
                onPress={() =>
                  setDraft(
                    selection.includes(option)
                      ? selection.filter((entry) => entry !== option)
                      : normalize([...selection, option]),
                  )
                }
              />
            ))}
            <Button
              title="Custom reminder"
              variant="secondary"
              disabled={selection.length >= 10}
              onPress={() => {
                setAmount("");
                setFactor(1);
                setCustom(true);
              }}
            />
            {draftTime !== undefined ? (
              <View style={{ marginTop: 18 }}>
                <ClockInput
                  label="Notify at"
                  value={draftTime}
                  onChange={setDraftTime}
                  wholeHour
                />
                <Text style={{ color: c.muted, lineHeight: 19 }}>
                  Choose the hour of day to receive expiration reminders.
                  Reminders arrive on the hour.
                </Text>
              </View>
            ) : null}
          </>
        )}
      </BottomSheet>
    </>
  );
}
