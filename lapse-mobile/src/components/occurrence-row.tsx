import { MotionPressable } from "@/components/pressable";
import { router } from "expo-router";
import { View } from "react-native";
import { Text } from "@/components/typography";
import { StorageImage } from "@/components/storage-image";
import { usePreferences } from "@/context/preferences";
import { formatDate, formatTime } from "@/utils/item-dates";
import type { TimelineOccurrence } from "@/types/models";
export function OccurrenceRow({
  event,
  showDate = true,
}: {
  event: TimelineOccurrence;
  showDate?: boolean;
}) {
  const { colors: c, timezone } = usePreferences();
  const when = [
    showDate || event.itemKind !== "EVENT"
      ? formatDate(event.occurrenceDate)
      : "",
    event.itemKind === "EVENT"
      ? event.allDay
        ? "All day"
        : event.startsAt
          ? formatTime(new Date(event.startsAt), timezone)
          : ""
      : "",
    event.projected
      ? "Projection"
      : event.renewalMode === "MANUAL"
        ? "Manual renewal"
        : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <MotionPressable
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/item/[id]",
          params: { id: event.userItemId },
        })
      }
      style={{
        flexDirection: "row",
        gap: 12,
        alignItems: "center",
        minHeight: 73,
        paddingVertical: 12,
        borderBottomWidth: 0.5,
        borderColor: c.border,
      }}
    >
      <StorageImage
        uri={event.image_url}
        fallbackUri={event.category_image_url}
        size={42}
      />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: "600" }}>
          {event.itemName}
        </Text>
        <Text style={{ color: c.muted, fontSize: 12 }}>{when}</Text>
      </View>
    </MotionPressable>
  );
}
