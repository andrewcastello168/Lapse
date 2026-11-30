import { MotionPressable } from "@/components/pressable";
import { pressScale } from "@/hooks/motion";
import { GuideTarget } from "@/components/guidance";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Image, ScrollView, View } from "react-native";
import { Text } from "@/components/typography";
import { Bell, ChevronRight } from "lucide-react-native";
import { Screen, SectionTitle } from "@/components/ui";
import { Feedback } from "@/components/feedback";
import { ItemRow } from "@/components/item-row";
import { StorageImage } from "@/components/storage-image";
import { usePreferences } from "@/context/preferences";
import { useAuth } from "@/context/auth";
import { api } from "@/services/api";
import { useTrackedItems } from "@/hooks/use-tracked-items";
import { dateInZone, dateOnly, parseDate } from "@/utils/item-dates";
import {
  isEvent,
  needsAttention,
  type TrackedItem,
  type Category,
  type UserItem,
} from "@/types/models";
export const windows = [
  ["7D", "7D"],
  ["30D", "30D"],
  ["3M", "3M"],
  ["6M", "6M"],
  ["12M", "1Y"],
  ["All", "All"],
] as const;
export default function Home() {
  const { colors: c, timezone } = usePreferences();
  const { user } = useAuth();
  const [window, setWindow] = useState("3M");
  const { items, loading, error, reload } = useTrackedItems();
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => {
    let active = true;
    void api
      .catalogCategories()
      .then((rows) => {
        if (active) setCategories(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id]);
  const today = dateInZone(timezone);
  const upcoming = useMemo(() => {
    const limit = parseDate(today)!;
    const amount = Number.parseInt(window, 10);
    if (window.endsWith("D")) limit.setDate(limit.getDate() + amount);
    if (window.endsWith("M")) {
      const day = limit.getDate();
      limit.setDate(1);
      limit.setMonth(limit.getMonth() + amount);
      limit.setDate(
        Math.min(
          day,
          new Date(limit.getFullYear(), limit.getMonth() + 1, 0).getDate(),
        ),
      );
    }
    const end = window === "All" ? "9999" : dateOnly(limit);
    return items
      .flatMap<{ item: TrackedItem; date: string; time: string }>((item) => {
        if (!isEvent(item)) {
          const date = item.effective_expiry_date;
          return date && item.expiration_status !== "OVERDUE" && date <= end
            ? [{ item, date, time: "" }]
            : [];
        }
        const next = item.current_occurrences.at(-1) ?? item.next_occurrence;
        if (!next || item.event_status === "ENDED") return [];
        const date = item.event.all_day
          ? next.startDate
          : dateInZone(timezone, new Date(next.startsAt));
        return date <= end
          ? [{ item, date, time: item.event.all_day ? "" : next.startsAt }]
          : [];
      })
      .sort(
        (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time),
      );
  }, [items, today, timezone, window]);
  const sorted = items
    .filter((item): item is UserItem => !isEvent(item))
    .sort((a, b) =>
      (a.effective_expiry_date ?? "9999").localeCompare(
        b.effective_expiry_date ?? "9999",
      ),
    );
  const overdue = sorted.filter((item) => item.expiration_status === "OVERDUE");
  const attention = items.filter(needsAttention).length;
  const showItems = (filter: "All" | "Needs attention") =>
    router.navigate({
      pathname: "/(tabs)/items",
      params: { filter, category: "All", clearSearch: "1" },
    });
  const open = (item: TrackedItem) =>
    router.push({ pathname: "/item/[id]", params: { id: item.id } });
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date()),
  );
  return (
    <Screen>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginTop: 12,
          marginBottom: 20,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Image
            source={require("@/assets/images/branding/logo-mark.png")}
            style={{ width: 32, height: 32 }}
          />
          <Text style={{ color: c.text, fontSize: 24, fontWeight: "700" }}>
            lapse.
          </Text>
        </View>
        <GuideTarget name="Notifications">
          <MotionPressable
            pressedScale={pressScale.icon}
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            onPress={() => router.push("/notifications")}
            style={{ padding: 10 }}
          >
            <Bell color={c.text} size={22} />
          </MotionPressable>
        </GuideTarget>
      </View>
      <Text
        style={{
          color: c.text,
          fontSize: 29,
          fontWeight: "700",
          letterSpacing: -0.8,
        }}
      >
        Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}{" "}
        <Text style={{ fontSize: 24 }}>
          {hour < 6 || hour >= 18 ? "\u263e" : hour < 12 ? "\u2600" : "\u25d0"}
        </Text>
      </Text>
      <Text
        style={{ color: c.muted, fontSize: 14, marginTop: 7, marginBottom: 22 }}
      >
        Here’s what’s coming up
        {user?.name ? `, ${user.name.split(" ")[0]}` : ""}.
      </Text>
      <GuideTarget name="Date filters">
        <View
          style={{
            flexDirection: "row",
            padding: 4,
            borderRadius: 15,
            backgroundColor: c.surface2,
            marginBottom: 20,
          }}
        >
          {windows.map(([value, label]) => (
            <MotionPressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: window === value }}
              onPress={() => setWindow(value)}
              style={{
                flex: 1,
                minHeight: 37,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: window === value ? c.accent : "transparent",
              }}
            >
              <Text
                style={{
                  color: window === value ? "white" : c.muted,
                  fontSize: 12,
                  fontWeight: "600",
                }}
              >
                {label}
              </Text>
            </MotionPressable>
          ))}
        </View>
      </GuideTarget>
      <Feedback loading={loading} error={error} retry={reload} />
      {!loading && (!error || items.length > 0) ? (
        <>
          <View style={{ flexDirection: "row", gap: 12, marginBottom: 25 }}>
            <MotionPressable
              accessibilityRole="button"
              accessibilityLabel="Total items"
              accessibilityValue={{ text: String(items.length) }}
              accessibilityHint="Opens all tracked items"
              onPress={() => showItems("All")}
              style={({ pressed }) => ({
                flex: 1,
                padding: 18,
                backgroundColor: c.accentTint,
                borderRadius: 18,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text
                  style={{
                    color: c.accentDark,
                    fontSize: 32,
                    fontWeight: "700",
                  }}
                >
                  {items.length}
                </Text>
                <ChevronRight size={17} color={c.accentDark} />
              </View>
              <Text style={{ color: c.accentDark, fontSize: 12, marginTop: 5 }}>
                Total items
              </Text>
            </MotionPressable>
            <MotionPressable
              accessibilityRole="button"
              accessibilityLabel="Needs attention"
              accessibilityValue={{ text: String(attention) }}
              accessibilityHint="Opens overdue items and items due soon"
              onPress={() => showItems("Needs attention")}
              style={({ pressed }) => ({
                flex: 1,
                padding: 18,
                backgroundColor: c.surface2,
                borderRadius: 18,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text
                  style={{ color: c.text, fontSize: 32, fontWeight: "700" }}
                >
                  {attention}
                </Text>
                <ChevronRight size={17} color={c.muted} />
              </View>
              <Text style={{ color: c.muted, fontSize: 12, marginTop: 5 }}>
                Needs attention
              </Text>
            </MotionPressable>
          </View>
          {overdue.length ? (
            <View style={{ marginBottom: 24 }}>
              <Text
                style={{
                  color: c.danger,
                  fontWeight: "700",
                  fontSize: 15,
                  marginBottom: 5,
                }}
              >
                Overdue ({overdue.length})
              </Text>
              {overdue.map((item) => (
                <ItemRow key={item.id} item={item} onPress={() => open(item)} />
              ))}
            </View>
          ) : null}
          <SectionTitle
            title={`Upcoming (${upcoming.length})`}
            action="Timeline"
            onPress={() =>
              router.push({ pathname: "/timeline", params: { window } })
            }
          />
          {upcoming.map(({ item }) => (
            <ItemRow key={item.id} item={item} onPress={() => open(item)} />
          ))}
          <Feedback
            empty={!upcoming.length}
            title={
              items.length
                ? "You’re all caught up"
                : "Stay ahead of your next renewal"
            }
            message={
              items.length
                ? "No upcoming dates in this window. Overdue items always appear above."
                : "Add your first subscription, document, or important date."
            }
          />
          <View style={{ marginTop: 28 }}>
            <SectionTitle
              title="Categories"
              action="View all"
              onPress={() => router.push("/categories")}
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 12, paddingVertical: 4 }}
            >
              {categories.map((category) => (
                <MotionPressable
                  pressedScale={pressScale.tile}
                  key={category.id}
                  accessibilityRole="button"
                  onPress={() =>
                    router.push({
                      pathname: "/(tabs)/items",
                      params: { category: String(category.id) },
                    })
                  }
                  style={{
                    minWidth: 94,
                    alignItems: "center",
                    padding: 14,
                    borderWidth: 1,
                    borderColor: c.border,
                    borderRadius: 18,
                    gap: 10,
                  }}
                >
                  <StorageImage uri={category.image_url} size={38} />
                  <Text
                    style={{ color: c.text, fontSize: 12, fontWeight: "500" }}
                  >
                    {category.name}
                  </Text>
                </MotionPressable>
              ))}
            </ScrollView>
          </View>
          <MotionPressable
            accessibilityRole="button"
            onPress={() => router.push("/add-flow")}
            style={{
              marginTop: 24,
              padding: 18,
              borderRadius: 16,
              backgroundColor: c.accentTint,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ color: c.accentDark, fontWeight: "600" }}>
              Track another important date
            </Text>
            <ChevronRight size={18} color={c.accentDark} />
          </MotionPressable>
        </>
      ) : null}
    </Screen>
  );
}
