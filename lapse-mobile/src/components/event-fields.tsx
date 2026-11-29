import { useState } from "react";
import { Platform, Pressable, Switch, View } from "react-native";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { Text } from "./typography";
import { Input, Button } from "./ui";
import { EventTimezonePicker } from "./event-timezone-picker";
import { CalendarInput } from "./calendar-input";
import { usePreferences } from "@/context/preferences";
import { dateInZone } from "@/utils/item-dates";
import type { EventInput, EventItem, EventItemInput } from "@/types/models";
export type EventDraft = {
  event: EventInput;
  repeatMode: "ONCE" | "RECURRING";
  recurrenceYears: number;
  recurrenceMonths: number;
  recurrenceDays: number;
};
export const blankEvent = (timezone: string): EventDraft => {
  const next = new Date(Date.now() + 3600000);
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(next);
  return {
    event: {
      startDate: dateInZone(timezone, next),
      startTime: hour + ":00",
      allDay: false,
      timezone,
      foldPolicy: "EARLIER",
    },
    repeatMode: "ONCE",
    recurrenceYears: 0,
    recurrenceMonths: 0,
    recurrenceDays: 0,
  };
};
export function eventDraft(item: EventItem): EventDraft {
  const e = item.event,
    anchor = item.anchor_occurrence;
  const end = anchor?.endsAt
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: e.timezone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(anchor.endsAt))
    : null;
  return {
    repeatMode: item.expiry_type,
    recurrenceYears: item.recurrence_years ?? 0,
    recurrenceMonths: item.recurrence_months ?? 0,
    recurrenceDays: item.recurrence_days ?? 0,
    event: {
      startDate: e.start_date,
      startTime: e.all_day ? null : e.start_time?.slice(0, 5),
      allDay: e.all_day,
      timezone: e.timezone,
      ...(e.all_day
        ? {
            endDate: anchor?.endDate ?? e.start_date,
            reminderTime: e.all_day_reminder_time?.slice(0, 5),
          }
        : e.duration_seconds != null
          ? { endDate: anchor?.endDate, endTime: end }
          : {}),
      foldPolicy: e.fold_policy,
      location: e.location,
      meetingUrl: e.meeting_url,
    },
  };
}
export const eventInput = (
  draft: EventDraft,
): Pick<
  EventItemInput,
  | "event"
  | "repeatMode"
  | "recurrenceYears"
  | "recurrenceMonths"
  | "recurrenceDays"
> => ({
  ...draft,
  event: {
    ...draft.event,
    startTime: draft.event.allDay ? null : draft.event.startTime,
    endTime: draft.event.allDay ? null : draft.event.endTime,
    reminderTime: draft.event.allDay
      ? draft.event.reminderTime || "09:00"
      : null,
    endDate: draft.event.endDate || null,
    location: draft.event.location?.trim() || null,
    meetingUrl: draft.event.meetingUrl?.trim() || null,
  },
});
function ClockInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { colors: c, dark } = usePreferences(),
    [show, setShow] = useState(false);
  const date = new Date();
  const parts = value.split(":").map(Number);
  date.setHours(parts[0] || 0, parts[1] || 0, 0, 0);
  return (
    <View style={{ marginBottom: 20 }}>
      {Platform.OS === "web" ? (
        <Input
          label={label}
          value={value}
          onChangeText={onChange}
          placeholder="HH:mm"
          maxLength={5}
        />
      ) : (
        <>
          <Text
            style={{
              color: c.text,
              fontSize: 13,
              fontWeight: "600",
              marginBottom: 8,
            }}
          >
            {label}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => setShow(true)}
            style={{
              minHeight: 50,
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: 12,
              padding: 14,
            }}
          >
            <Text style={{ color: c.text }}>
              {value
                ? new Intl.DateTimeFormat(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  }).format(date)
                : "Choose time"}
            </Text>
          </Pressable>
        </>
      )}
      {show && Platform.OS !== "web" ? (
        <DateTimePicker
          value={date}
          mode="time"
          themeVariant={dark ? "dark" : "light"}
          onDismiss={() => setShow(false)}
          onValueChange={(_, d) => {
            onChange(
              String(d.getHours()).padStart(2, "0") +
                ":" +
                String(d.getMinutes()).padStart(2, "0"),
            );
            setShow(false);
          }}
        />
      ) : null}
    </View>
  );
}
export function EventFields({
  value,
  onChange,
}: {
  value: EventDraft;
  onChange: (v: EventDraft) => void;
}) {
  const { colors: c } = usePreferences(),
    e = value.event;
  const set = (patch: Partial<EventInput>) =>
    onChange({ ...value, event: { ...e, ...patch } });
  const presets = [
    ["Once", 0, 0, 0],
    ["Daily", 0, 0, 1],
    ["Weekly", 0, 0, 7],
    ["Monthly", 0, 1, 0],
    ["Yearly", 1, 0, 0],
  ] as const;
  const [advanced, setAdvanced] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [custom, setCustom] = useState(
    value.repeatMode === "RECURRING" &&
      !presets
        .slice(1)
        .some(
          (p) =>
            p[1] === value.recurrenceYears &&
            p[2] === value.recurrenceMonths &&
            p[3] === value.recurrenceDays,
        ),
  );
  return (
    <View>
      <CalendarInput
        label={e.allDay ? "Date (all day)" : "Date"}
        value={e.startDate}
        onChange={(startDate) => set({ startDate })}
      />
      {!e.allDay ? (
        <ClockInput
          label="Time"
          value={e.startTime ?? ""}
          onChange={(startTime) => set({ startTime })}
        />
      ) : null}
      <Button
        title={
          repeatOpen
            ? "Hide repeat choices"
            : `Repeat · ${value.repeatMode === "ONCE" ? "Does not repeat" : (presets.find(([, y, m, d]) => y === value.recurrenceYears && m === value.recurrenceMonths && d === value.recurrenceDays)?.[0] ?? "Custom")}`
        }
        variant="secondary"
        onPress={() => setRepeatOpen(!repeatOpen)}
      />
      {repeatOpen ? (
        <>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 18,
            }}
          >
            {presets.map(([label, y, m, d]) => {
              const selected =
                !custom &&
                (label === "Once"
                  ? value.repeatMode === "ONCE"
                  : value.repeatMode === "RECURRING" &&
                    value.recurrenceYears === y &&
                    value.recurrenceMonths === m &&
                    value.recurrenceDays === d);
              return (
                <Pressable
                  key={label}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    setCustom(false);
                    setRepeatOpen(false);
                    onChange({
                      ...value,
                      repeatMode: label === "Once" ? "ONCE" : "RECURRING",
                      recurrenceYears: y,
                      recurrenceMonths: m,
                      recurrenceDays: d,
                    });
                  }}
                  style={{
                    padding: 12,
                    minHeight: 44,
                    borderRadius: 12,
                    backgroundColor: selected ? c.accentTint : c.surface2,
                  }}
                >
                  <Text style={{ color: selected ? c.accentDark : c.text }}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
            <Button
              title="Custom interval"
              variant="secondary"
              onPress={() => {
                setCustom(true);
                onChange({ ...value, repeatMode: "RECURRING" });
              }}
            />
          </View>
          {custom ? (
            <View>
              {(
                [
                  "recurrenceYears",
                  "recurrenceMonths",
                  "recurrenceDays",
                ] as const
              ).map((key, i) => (
                <Input
                  key={key}
                  label={["Years", "Months", "Days"][i]}
                  keyboardType="number-pad"
                  maxLength={3}
                  value={String(value[key])}
                  onChangeText={(text) =>
                    onChange({
                      ...value,
                      [key]: Number(text.replace(/\D/g, "")),
                    })
                  }
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}
      <Button
        title={advanced ? "Hide advanced options" : "Advanced options"}
        variant="secondary"
        onPress={() => setAdvanced(!advanced)}
      />
      {advanced ? (
        <View style={{ marginTop: 18 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 20,
            }}
          >
            <Text style={{ color: c.text, fontWeight: "600" }}>All day</Text>
            <Switch
              accessibilityLabel="All day"
              value={e.allDay}
              onValueChange={(allDay) =>
                set({
                  allDay,
                  startTime: allDay ? null : "09:00",
                  endDate: null,
                  endTime: null,
                  reminderTime: allDay ? "09:00" : null,
                })
              }
            />
          </View>
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 18,
            }}
          >
            <Text style={{ color: c.text, flex: 1, paddingRight: 12 }}>
              Add end {e.allDay ? "date" : "date and time"}
            </Text>
            <Switch
              accessibilityLabel="Add end date"
              value={e.endDate != null}
              onValueChange={(v) =>
                set({
                  endDate: v ? e.startDate : null,
                  endTime: v && !e.allDay ? (e.startTime ?? "10:00") : null,
                })
              }
            />
          </View>
          {e.endDate != null ? (
            <>
              <CalendarInput
                label={e.allDay ? "Last day (inclusive)" : "End date"}
                value={e.endDate}
                onChange={(endDate) => set({ endDate })}
              />
              {!e.allDay ? (
                <ClockInput
                  label="End time"
                  value={e.endTime ?? ""}
                  onChange={(endTime) => set({ endTime })}
                />
              ) : null}
            </>
          ) : null}
          <EventTimezonePicker
            value={e.timezone}
            onChange={(timezone) => set({ timezone })}
          />
          {!e.allDay ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 20,
              }}
            >
              <Text style={{ color: c.text, flex: 1 }}>
                If the clock repeats, use the later time
              </Text>
              <Switch
                accessibilityLabel="Use later repeated clock time"
                value={e.foldPolicy === "LATER"}
                onValueChange={(v) =>
                  set({ foldPolicy: v ? "LATER" : "EARLIER" })
                }
              />
            </View>
          ) : (
            <ClockInput
              label="All-day reminder time"
              value={e.reminderTime ?? "09:00"}
              onChange={(reminderTime) => set({ reminderTime })}
            />
          )}
          <Input
            label="Location (optional)"
            value={e.location ?? ""}
            onChangeText={(location) => set({ location })}
            maxLength={255}
          />
          <Input
            label="Meeting URL (optional)"
            value={e.meetingUrl ?? ""}
            onChangeText={(meetingUrl) => set({ meetingUrl })}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://"
            maxLength={2048}
          />
        </View>
      ) : null}
    </View>
  );
}
