import { MotionPressable } from "@/components/pressable";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  Easing,
  FlatList,
  PanResponder,
  Platform,
  ScrollView,
  View,
  type ViewStyle,
} from "react-native";
import { Text, TextInput } from "@/components/typography";
import { Search } from "lucide-react-native";
import { Screen } from "@/components/ui";
import { Feedback } from "@/components/feedback";
import { ItemFilterChip } from "@/components/item-filter-chip";
import { ItemRow } from "@/components/item-row";
import { useTrackedItems } from "@/hooks/use-tracked-items";
import { isMotionReduced } from "@/hooks/motion";
import { useThemeColors } from "@/context/preferences";
import { api } from "@/services/api";
import { isEvent, needsAttention } from "@/types/models";
import type { Category, TrackedItem } from "@/types/models";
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
const horizontalSwipe = (dx: number, dy: number, distance: number) =>
  Math.abs(dx) > distance && Math.abs(dx) > Math.abs(dy) * 1.5;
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
  const [categories, setCategories] = useState<Category[]>([]);
  const categoryTabs = useMemo(
    () => [{ id: "All", name: "All categories" }, ...categories],
    [categories],
  );
  const list = useRef<FlatList<TrackedItem>>(null);
  const [contentOpacity] = useState(() => new Animated.Value(1));
  const previousCategory = useRef(category);
  const strip = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const stripWidth = useRef(0);
  const stripOffset = useRef(0);
  const tabPositions = useRef(new Map<string, { x: number; width: number }>());
  const revealCategory = useCallback((id: string) => {
    const position = tabPositions.current.get(id);
    const width = stripWidth.current;
    if (!position || !width) return;
    const offset = stripOffset.current;
    const right = position.x + position.width;
    const target =
      position.x < offset
        ? position.x
        : right > offset + width
          ? right - width
          : offset;
    if (target !== offset)
      strip.current?.scrollTo({ x: target, animated: !isMotionReduced() });
  }, []);
  useLayoutEffect(() => {
    revealCategory(category);
    if (previousCategory.current === category) return;
    previousCategory.current = category;
    list.current?.scrollToOffset({ offset: 0, animated: false });
    if (isMotionReduced()) {
      contentOpacity.setValue(1);
      return;
    }
    contentOpacity.setValue(0.8);
    const fade = Animated.timing(contentOpacity, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    });
    fade.start();
    return () => fade.stop();
  }, [category, contentOpacity, revealCategory]);
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          categoryTabs.length > 1 &&
          gesture.numberActiveTouches === 1 &&
          horizontalSwipe(gesture.dx, gesture.dy, 20),
        onPanResponderRelease: (_, gesture) => {
          if (!horizontalSwipe(gesture.dx, gesture.dy, 50)) return;
          const index = categoryTabs.findIndex(
            (tab) => String(tab.id) === category,
          );
          const target =
            categoryTabs[Math.max(0, index) + (gesture.dx < 0 ? 1 : -1)];
          if (target) router.setParams({ category: String(target.id) });
        },
      }),
    [category, categoryTabs],
  );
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
      <View
        style={{
          width: "100%",
          maxWidth: 640,
          alignSelf: "center",
          paddingHorizontal: 22,
          paddingTop: 10,
        }}
      >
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
            <ItemFilterChip
              key={option}
              label={option}
              selected={filter === option}
              onPress={() => setFilter(option)}
            />
          ))}
        </ScrollView>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          ref={strip}
          scrollEventThrottle={16}
          onLayout={({ nativeEvent }) => {
            stripWidth.current = nativeEvent.layout.width;
            revealCategory(category);
          }}
          onScroll={({ nativeEvent }) => {
            stripOffset.current = nativeEvent.contentOffset.x;
          }}
          contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
        >
          {categoryTabs.map((entry) => (
            <MotionPressable
              key={entry.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: category === String(entry.id) }}
              aria-selected={category === String(entry.id)}
              onLayout={({ nativeEvent }) => {
                const id = String(entry.id);
                tabPositions.current.set(id, nativeEvent.layout);
                if (id === category) revealCategory(id);
              }}
              onPress={() => router.setParams({ category: String(entry.id) })}
              style={{
                borderBottomWidth: 2,
                borderColor:
                  category === String(entry.id) ? c.accent : "transparent",
                padding: 8,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  color: category === String(entry.id) ? c.accentDark : c.muted,
                }}
              >
                {entry.name}
              </Text>
            </MotionPressable>
          ))}
        </ScrollView>
      </View>
      <Animated.View
        {...swipe.panHandlers}
        style={[
          { flex: 1, minHeight: 0, opacity: contentOpacity },
          Platform.OS === "web" && ({ touchAction: "pan-y" } as ViewStyle),
        ]}
      >
        <FlatList
          ref={list}
          data={loading || error ? [] : data}
          keyExtractor={(item) => item.id}
          refreshing={loading}
          onRefresh={reload}
          contentContainerStyle={{
            paddingHorizontal: 22,
            paddingBottom: 22,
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
      </Animated.View>
    </Screen>
  );
}
