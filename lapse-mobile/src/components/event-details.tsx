import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Linking, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Text } from "./typography";
import { Button, Input, Screen } from "./ui";
import { StorageImage } from "./storage-image";
import { Feedback } from "./feedback";
import { ConfirmSheet } from "./confirm-sheet";
import { EventFields, eventDraft, eventInput } from "./event-fields";
import { ReminderPicker, reminderSummary } from "./reminder-picker";
import {
  ItemContentFields,
  NotificationMessageInput,
} from "./item-content-fields";
import { usePreferences } from "@/context/preferences";
import { api, ApiError, refreshItemReads } from "@/services/api";
import { isEvent, type EventItem } from "@/types/models";
import {
  clockDate,
  formatDate,
  formatDateTime,
  formatTime,
  intervalLabel,
} from "@/utils/item-dates";
export function EventDetailsScreen({ initial }: { initial: EventItem }) {
  const prefs = usePreferences();
  const c = prefs.colors;
  const [item, setItem] = useState(initial),
    [draft, setDraft] = useState(() => eventDraft(initial)),
    [name, setName] = useState(initial.item_name);
  const [reminderTimes, setReminderTimes] = useState<number[] | null>(
    initial.reminder_times ?? null,
  );
  const [content, setContent] = useState({
    notes: initial.notes ?? "",
    notificationMessage: initial.notification_message ?? "",
  });
  const [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [deleting, setDeleting] = useState(false);
  const [conflict, setConflict] = useState(false);
  const lock = useRef(false),
    editingRef = useRef(false);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);
  const fill = (v: EventItem) => {
    setItem(v);
    setDraft(eventDraft(v));
    setName(v.item_name);
    setReminderTimes(v.reminder_times ?? null);
    setContent({
      notes: v.notes ?? "",
      notificationMessage: v.notification_message ?? "",
    });
  };
  const refresh = useCallback(async () => {
    if (editingRef.current) return;
    try {
      const v = await api.trackedItem(initial.id);
      if (isEvent(v) && !editingRef.current) {
        setItem(v);
        setError("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to refresh event");
    }
  }, [initial.id]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {};
    }, [refresh]),
  );
  const transitions = [
    ...item.current_occurrences.map((o) => o.endsAt),
    item.next_occurrence?.startsAt,
  ]
    .filter((v): v is string => !!v)
    .map(Date.parse);
  const transition = transitions.length ? Math.min(...transitions) : null;
  useFocusEffect(
    useCallback(() => {
      if (editing || transition === null) return;
      if (transition < Date.now()) return;
      const delay = Math.min(
        2147483647,
        Math.max(50, transition - Date.now() + 50),
      );
      const timer = setTimeout(() => {
        refreshItemReads();
        void refresh();
      }, delay);
      return () => clearTimeout(timer);
    }, [editing, transition, refresh]),
  );
  const back = () => {
    if (lock.current) return;
    if (editing) {
      fill(item);
      setEditing(false);
      setError("");
    } else if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/items");
  };
  useEffect(() => {
    const s = BackHandler.addEventListener("hardwareBackPress", () => {
      back();
      return true;
    });
    return () => s.remove();
  });
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setConflict(false);
    try {
      const v = await api.updateEvent(item.id, {
        ...eventInput(draft),
        ...content,
        itemName: name.trim(),
        expectedVersion: Number(item.version),
        ...(JSON.stringify(reminderTimes) !==
          JSON.stringify(item.reminder_times ?? null) ||
        draft.event.allDay !== item.event.all_day
          ? { reminderTimes }
          : {}),
      });
      fill(v);
      setEditing(false);
    } catch (e) {
      setConflict(e instanceof ApiError && e.status === 409);
      setError(
        e instanceof Error
          ? e.message
          : "Unable to save. Your changes are kept.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function remove() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api.deleteTrackedItem(item.id);
      router.replace("/(tabs)/items");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to delete event");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function reloadAfterConflict() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const value = await api.trackedItem(item.id);
      if (isEvent(value)) {
        fill(value);
        setEditing(false);
        setConflict(false);
        setError("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to reload event");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const occurrence =
    item.current_occurrences.at(-1) ??
    item.next_occurrence ??
    item.original_occurrence ??
    item.anchor_occurrence;
  const line = (label: string, value: string) => (
    <View key={label} style={{ marginBottom: 20 }}>
      <Text style={{ color: c.muted, fontSize: 12, marginBottom: 5 }}>
        {label}
      </Text>
      <Text selectable style={{ color: c.text, fontSize: 15, lineHeight: 23 }}>
        {value}
      </Text>
    </View>
  );
  const stamp = (instant: string) =>
    formatDateTime(instant, item.event.timezone);
  const reminderDefault = (allDay: boolean) =>
    allDay ? prefs.allDayReminderDays : prefs.eventReminderMinutes;
  return (
    <Screen
      title={editing ? "Edit event" : "Event"}
      onBack={back}
      footer={
        <Button
          title={busy ? "Saving…" : editing ? "Save changes" : "Edit event"}
          disabled={busy}
          variant={editing ? "primary" : "secondary"}
          onPress={() => {
            if (editing) void save();
            else {
              fill(item);
              setEditing(true);
              setError("");
            }
          }}
        />
      }
    >
      <Feedback
        error={error}
        retry={() => void (editing ? save() : refresh())}
      />
      {editing && conflict ? (
        <Button
          title="Discard changes and reload"
          variant="secondary"
          disabled={busy}
          onPress={() => void reloadAfterConflict()}
        />
      ) : null}
      <View style={{ alignItems: "center", marginVertical: 24, gap: 12 }}>
        <StorageImage
          uri={item.image_url}
          fallbackUri={item.category_image_url}
          size={72}
        />
        <Text
          style={{
            color: c.text,
            fontWeight: "700",
            fontSize: 26,
            textAlign: "center",
          }}
        >
          {item.item_name}
        </Text>
        <Text style={{ color: c.muted }}>{item.category_name}</Text>
        {!editing ? (
          <Text
            style={{
              color: c.accentDark,
              backgroundColor: c.accentTint,
              padding: 10,
              borderRadius: 16,
            }}
          >
            {item.event_status === "ONGOING"
              ? "Ongoing"
              : item.event_status === "ENDED"
                ? "Ended"
                : "Upcoming"}
          </Text>
        ) : null}
      </View>
      {editing ? (
        <>
          <Input
            label="Event name"
            value={name}
            onChangeText={setName}
            maxLength={100}
          />
          <EventFields
            value={draft}
            onChange={(next) => {
              if (next.event.allDay !== draft.event.allDay)
                setReminderTimes(
                  next.event.allDay === item.event.all_day
                    ? (item.reminder_times ?? null)
                    : null,
                );
              setDraft(next);
            }}
            advancedContent={
              <NotificationMessageInput
                value={content.notificationMessage}
                onChange={(notificationMessage) =>
                  setContent({ ...content, notificationMessage })
                }
              />
            }
          >
            <ReminderPicker
              value={reminderTimes}
              onChange={setReminderTimes}
              kind={draft.event.allDay ? "days" : "minutes"}
              onDay="On the event day"
              defaults={reminderDefault(draft.event.allDay)}
            />
            <ItemContentFields
              value={content}
              onChange={setContent}
              notesOnly
            />
          </EventFields>
        </>
      ) : (
        <>
          {occurrence
            ? line(
                item.current_occurrences.length
                  ? "Current occurrence"
                  : item.next_occurrence
                    ? "Next occurrence"
                    : "Event",
                item.event.all_day
                  ? `${formatDate(occurrence.startDate)}${occurrence.endDate !== occurrence.startDate ? " – " + formatDate(occurrence.endDate) : ""} · All day`
                  : stamp(occurrence.startsAt) +
                      (occurrence.endsAt
                        ? " – " + stamp(occurrence.endsAt)
                        : ""),
              )
            : null}
          {item.current_occurrences.length && item.next_occurrence
            ? line(
                "Next occurrence",
                item.event.all_day
                  ? formatDate(item.next_occurrence.startDate) + " · All day"
                  : stamp(item.next_occurrence.startsAt),
              )
            : null}
          {item.current_occurrences.length > 1 ? (
            <Text style={{ color: c.muted, marginBottom: 20 }}>
              {item.current_occurrences.length} occurrences currently overlap.
            </Text>
          ) : null}
          {!item.event.all_day &&
          occurrence &&
          formatTime(new Date(occurrence.startsAt), item.event.timezone) !==
            formatTime(new Date(occurrence.startsAt))
            ? line(
                "Event time zone",
                item.event.timezone.split("/").at(-1)?.replaceAll("_", " ") ??
                  "Local time",
              )
            : null}
          {line(
            "Repeats",
            item.expiry_type === "ONCE"
              ? "Once"
              : intervalLabel({
                  years: item.recurrence_years ?? 0,
                  months: item.recurrence_months ?? 0,
                  days: item.recurrence_days ?? 0,
                }),
          )}
          {item.expiry_type === "RECURRING"
            ? line(
                "Original schedule",
                formatDate(item.event.start_date) +
                  (item.event.all_day
                    ? " · All day"
                    : item.event.start_time
                      ? " · " + formatTime(clockDate(item.event.start_time))
                      : ""),
              )
            : null}
          {item.event.location ? line("Location", item.event.location) : null}
          {item.event.meeting_url ? (
            <>
              <Text selectable style={{ color: c.text, marginBottom: 8 }}>
                {item.event.meeting_url}
              </Text>
              <Button
                title="Open meeting link"
                variant="secondary"
                onPress={() => {
                  void Linking.openURL(item.event.meeting_url!).catch(() =>
                    setError("Unable to open this link"),
                  );
                }}
              />
            </>
          ) : null}
          {item.notes ? line("Notes", item.notes) : null}
          {item.notification_message
            ? line("Notification message", item.notification_message)
            : null}
          {line(
            "Reminders",
            (item.reminder_times == null ? "Default · " : "") +
              reminderSummary(
                item.reminder_times ?? reminderDefault(item.event.all_day),
                item.event.all_day ? "days" : "minutes",
                "On the event day",
              ),
          )}
          <View style={{ marginTop: 32 }}>
            <Button
              title="Delete event"
              variant="danger"
              disabled={busy}
              onPress={() => setDeleting(true)}
            />
          </View>
        </>
      )}
      <ConfirmSheet
        visible={deleting}
        title="Delete event?"
        confirm="Delete event"
        error={error}
        busy={busy}
        danger
        onConfirm={() => void remove()}
        onCancel={() => {
          if (!busy) setDeleting(false);
        }}
      >
        <Text style={{ color: c.text, marginBottom: 20 }}>
          This event and its future reminders will be removed.
        </Text>
      </ConfirmSheet>
    </Screen>
  );
}
