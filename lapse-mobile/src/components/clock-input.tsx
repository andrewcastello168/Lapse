import { MotionPressable } from "@/components/pressable";
import { createElement, useState } from "react";
import { Platform, View } from "react-native";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { usePreferences } from "@/context/preferences";
import { clockDate, formatTime, hourClock } from "@/utils/item-dates";
import { Text } from "./typography";
import { Button } from "./ui";

export function ClockInput({
  label,
  value,
  onChange,
  wholeHour = false,
}: {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  wholeHour?: boolean;
}) {
  const { colors: c, dark } = usePreferences();
  const [show, setShow] = useState(false);
  const date = clockDate(value);
  const timeLabel = value ? formatTime(date) : "Choose time";
  const select = (next: string) => {
    if (!wholeHour || next)
      onChange?.(wholeHour ? hourClock(Number(next.slice(0, 2))) : next);
  };
  const field = {
    minHeight: 50,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    padding: 12,
  };
  return (
    <View style={{ marginBottom: onChange ? 16 : 0, gap: 8 }}>
      <Text style={{ color: c.text, fontSize: 13, fontWeight: "600" }}>
        {label}
      </Text>
      {!onChange ? (
        <View style={field}>
          <Text style={{ color: c.text }}>{timeLabel}</Text>
        </View>
      ) : Platform.OS === "web" ? (
        createElement("input", {
          type: "time",
          "aria-label": label,
          step: wholeHour ? 3600 : 60,
          value,
          onChange: (event: { currentTarget: HTMLInputElement }) =>
            select(event.currentTarget.value),
          style: {
            ...field,
            borderStyle: "solid",
            boxSizing: "border-box",
            color: c.text,
            colorScheme: dark ? "dark" : "light",
            background: c.surface,
            font: "inherit",
          },
        })
      ) : (
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityValue={{ text: timeLabel }}
          onPress={() => setShow(!show)}
          style={field}
        >
          <Text style={{ color: c.text }}>{timeLabel}</Text>
        </MotionPressable>
      )}
      {show && onChange && Platform.OS !== "web" ? (
        <>
          <DateTimePicker
            value={date}
            mode="time"
            display={Platform.OS === "ios" ? "spinner" : "default"}
            themeVariant={dark ? "dark" : "light"}
            onDismiss={() => setShow(false)}
            onValueChange={(_, selected) => {
              select(
                hourClock(selected.getHours()).slice(0, 3) +
                  String(selected.getMinutes()).padStart(2, "0"),
              );
              if (Platform.OS === "android") setShow(false);
            }}
          />
          {Platform.OS === "ios" ? (
            <Button
              title="Done"
              variant="secondary"
              onPress={() => setShow(false)}
            />
          ) : null}
        </>
      ) : null}
    </View>
  );
}
