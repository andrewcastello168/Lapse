import { MotionPressable } from "@/components/pressable";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState, useEffect } from "react";
import { FlatList, ScrollView, View } from "react-native";
import { Text, TextInput } from "@/components/typography";
import { Search } from "lucide-react-native";
import { Screen } from "@/components/ui";
import { Feedback } from "@/components/feedback";
import { ItemRow } from "@/components/item-row";
import { useTrackedItems } from "@/hooks/use-tracked-items";
import { useThemeColors } from "@/context/preferences";
import { api } from "@/services/api";
import { isEvent, needsAttention } from "@/types/models";
import type { Category } from "@/types/models";
const filters = [
  "All",
  "Needs attention",
  "Expirations",
  "Events",
  "Ongoing",
  "Past events",
  "Overdue",
  "Due soon",
  "Upcoming",
  "No expiry",
] as const;
export default function Items() {
  const c = useThemeColors();
  const params = useLocalSearchParams<{
    category?: string;
    filter?: string;
    clearSearch?: string;
  }>();
  const { items, loading, error, reload } = useTrackedItems();
  const [search, setSearch] = useState("");
  const filter = filters.includes(params.filter as (typeof filters)[number])
    ? params.filter!
    : "All";
  const setFilter = (filter: string) => router.setParams({ filter });
  const category = params.category ?? "All";
  const setCategory = (value: string) => router.setParams({ category: value });
  const [categories, setCategories] = useState<Category[]>([]);
  const hasFilters = !!search || filter !== "All" || category !== "All";
  const showAttentionEmpty =
    filter === "Needs attention" && category === "All" && !search;

  useFocusEffect(
    useCallback(() => {
      if (params.clearSearch !== "1") return;
      setSearch("");
      router.setParams({ clearSearch: undefined });
    }, [params.clearSearch]),
  );

  useEffect(() => {
    api
      .catalogCategories()
      .then(setCategories)
      .catch(() => {});
  }, []);
  const data = useMemo(
    () =>
      items
        .filter(
          (item) =>
            item.item_name
              .toLowerCase()
              .includes(search.trim().toLowerCase()) &&
            (category === "All" || String(item.mc_id) === category) &&
            (isEvent(item)
              ? filter === "All" ||
                filter === "Events" ||
                (filter === "Upcoming" && item.event_status === "UPCOMING") ||
                (filter === "Ongoing" && item.event_status === "ONGOING") ||
                (filter === "Past events" && item.event_status === "ENDED")
              : filter === "All" ||
                filter === "Expirations" ||
                (filter === "Needs attention" && needsAttention(item)) ||
                (filter === "Overdue" &&
                  item.expiration_status === "OVERDUE") ||
                (filter === "Due soon" &&
                  ["DUE_TODAY", "EXPIRING_SOON"].includes(
                    item.expiration_status,
                  )) ||
                (filter === "No expiry" && item.expiry_type === "NEVER") ||
                (filter === "Upcoming" &&
                  item.expiration_status === "UPCOMING")),
        )
        .sort((a, b) =>
          (isEvent(a)
            ? (a.next_occurrence?.startsAt ??
              a.original_occurrence?.startsAt ??
              "9999")
            : (a.effective_expiry_date ?? "9999")
          ).localeCompare(
            isEvent(b)
              ? (b.next_occurrence?.startsAt ??
                  b.original_occurrence?.startsAt ??
                  "9999")
              : (b.effective_expiry_date ?? "9999"),
          ),
        ),
    [items, search, category, filter],
  );
  return (
    <Screen title="My items" scroll={false}>
      <FlatList
        data={loading || error ? [] : data}
        keyExtractor={(item) => item.id}
        refreshing={loading}
        onRefresh={reload}
        contentContainerStyle={{
          padding: 22,
          paddingTop: 10,
          maxWidth: 640,
          width: "100%",
          alignSelf: "center",
          flexGrow: 1,
        }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <ItemRow
            item={item}
            onPress={() =>
              router.push({ pathname: "/item/[id]", params: { id: item.id } })
            }
          />
        )}
        ListHeaderComponent={
          <>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                backgroundColor: c.surface2,
                borderRadius: 14,
                paddingHorizontal: 14,
                marginBottom: 14,
              }}
            >
              <Search size={17} color={c.muted} />
              <TextInput
                accessibilityLabel="Search items"
                placeholder="Search items…"
                placeholderTextColor={c.muted}
                value={search}
                onChangeText={setSearch}
                style={{ color: c.text, flex: 1, minHeight: 48, fontSize: 14 }}
              />
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 7, paddingBottom: 14 }}
            >
              {filters.map((option) => (
                <MotionPressable
                  key={option}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: filter === option }}
                  onPress={() => setFilter(option)}
                  style={{
                    backgroundColor: filter === option ? c.accent : c.surface2,
                    paddingHorizontal: 14,
                    minHeight: 38,
                    borderRadius: 20,
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      color: filter === option ? "white" : c.muted,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {option}
                  </Text>
                </MotionPressable>
              ))}
            </ScrollView>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
            >
              {[{ id: "All", name: "All categories" }, ...categories].map(
                (entry) => (
                  <MotionPressable
                    key={entry.id}
                    accessibilityRole="button"
                    onPress={() => setCategory(String(entry.id))}
                    style={{
                      borderBottomWidth: category === String(entry.id) ? 2 : 0,
                      borderColor: c.accent,
                      padding: 8,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        color:
                          category === String(entry.id)
                            ? c.accentDark
                            : c.muted,
                      }}
                    >
                      {entry.name}
                    </Text>
                  </MotionPressable>
                ),
              )}
            </ScrollView>
          </>
        }
        ListEmptyComponent={
          <Feedback
            loading={loading}
            error={error}
            retry={reload}
            empty={!loading && !error}
            title={
              showAttentionEmpty
                ? "You’re all caught up"
                : hasFilters
                  ? "No matching items"
                  : "Your dates, all in one place"
            }
            message={
              showAttentionEmpty
                ? "Overdue items and items due soon will appear here."
                : hasFilters
                  ? "Try a different search or filter."
                  : "Use the + button to track your first item."
            }
          />
        }
      />
    </Screen>
  );
}
