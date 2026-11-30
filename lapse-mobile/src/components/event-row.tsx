import { MotionPressable } from "@/components/pressable";
import { View } from "react-native";
import { Text } from "./typography";
import { StorageImage } from "./storage-image";
import { usePreferences } from "@/context/preferences";
import type { EventItem } from "@/types/models";
import { formatDate, formatDateTime } from "@/utils/item-dates";
export function EventRow({
  item,
  onPress,
}: {
  item: EventItem;
  onPress: () => void;
}) {
  const { colors: c, timezone } = usePreferences(),
    o =
      item.current_occurrences.at(-1) ??
      item.next_occurrence ??
      item.original_occurrence;
  const label =
    item.event_status === "ONGOING"
      ? "Ongoing"
      : item.event_status === "ENDED"
        ? "Ended"
        : "Upcoming";
  const when = o
    ? item.event.all_day
      ? formatDate(o.startDate) + " · All day"
      : formatDateTime(o.startsAt, timezone)
    : "No future occurrence";
  return (
    <MotionPressable
      accessibilityRole="button"
      accessibilityLabel={`${item.item_name}, ${label}, ${when}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: 12,
        minHeight: 82,
        alignItems: "center",
        paddingVertical: 14,
        borderBottomWidth: 0.5,
        borderColor: c.border,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <StorageImage
        uri={item.image_url}
        fallbackUri={item.category_image_url}
        size={44}
      />
      <View style={{ flex: 1, gap: 5, minWidth: 0 }}>
        <Text
          numberOfLines={2}
          style={{ color: c.text, fontSize: 15, fontWeight: "600" }}
        >
          {item.item_name}
        </Text>
        <Text style={{ color: c.muted, fontSize: 12, lineHeight: 18 }}>
          Event · {when}
        </Text>
      </View>
      <Text
        style={{
          color: item.event_status === "ENDED" ? c.muted : c.accentDark,
          fontSize: 12,
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </MotionPressable>
  );
}
