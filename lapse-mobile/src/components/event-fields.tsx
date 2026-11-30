import { MotionPressable } from "@/components/pressable";
import { useRef, useState, type ReactNode } from "react";
import { Switch, View } from "react-native";
import { ClockInput } from "./clock-input";
import { Text } from "./typography";
import { Input, Button } from "./ui";
import { EventTimezonePicker } from "./event-timezone-picker";
import { CalendarInput } from "./calendar-input";
import { usePreferences } from "@/context/preferences";
import { dateInZone, hourClock } from "@/utils/item-dates";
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
export function EventFields({
  value,
  onChange,
  children,
  advancedContent,
}: {
  value: EventDraft;
  onChange: (v: EventDraft) => void;
  children: ReactNode;
  advancedContent: ReactNode;
}) {
  const { colors: c, reminderHour } = usePreferences(),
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
  const priorTimes = useRef<
    Partial<
      Record<
        "allDay" | "timed",
        Pick<EventInput, "startTime" | "endDate" | "endTime" | "reminderTime">
      >
    >
  >({});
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
        label="Date"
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
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          minHeight: 48,
          marginBottom: 16,
        }}
      >
        <Text style={{ color: c.text, fontWeight: "600" }}>All day</Text>
        <Switch
          accessibilityLabel="All day"
          value={e.allDay}
          onValueChange={(allDay) => {
            const { startTime, endDate, endTime, reminderTime } = e;
            priorTimes.current[e.allDay ? "allDay" : "timed"] = {
              startTime,
              endDate,
              endTime,
              reminderTime,
            };
            set({
              allDay,
              ...(priorTimes.current[allDay ? "allDay" : "timed"] ?? {
                startTime: allDay ? null : hourClock(9),
                endDate: null,
                endTime: null,
                reminderTime: allDay ? hourClock(reminderHour) : null,
              }),
            });
          }}
        />
      </View>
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
                <MotionPressable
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
                </MotionPressable>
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
      {e.allDay ? (
        <View style={{ marginTop: 16 }}>
          <ClockInput
            label="Notify at"
            value={e.reminderTime ?? hourClock(reminderHour)}
              onChange={(reminderTime) => {
                if (reminderTime) set({ reminderTime });
              }}
          />
          <Text style={{ color: c.muted, lineHeight: 19, marginBottom: 8 }}>
            All-day reminders arrive at this time on the selected reminder days.
          </Text>
        </View>
      ) : null}
      {children}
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
          ) : null}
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
          {advancedContent}
        </View>
      ) : null}
    </View>
  );
}
