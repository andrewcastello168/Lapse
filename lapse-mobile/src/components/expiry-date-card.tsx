import { View, type StyleProp, type ViewStyle } from "react-native";
import { Text } from "@/components/typography";
import { useThemeColors } from "@/context/preferences";
import type { UserItem } from "@/types/models";
import { formatDate } from "@/utils/item-dates";

export function ExpiryDateCard({
  item,
  style,
}: {
  item: Pick<
    UserItem,
    "expiry_type" | "renewal_mode" | "effective_expiry_date" | "days_remaining"
  >;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useThemeColors();
  const due = item.days_remaining;
  const overdue = due !== null && due < 0;
  return (
    <View
      style={[
        {
          borderRadius: 20,
          backgroundColor: overdue ? c.surface2 : c.accentTint,
          padding: 22,
        },
        style,
      ]}
    >
      <Text
        style={{
          color: overdue ? c.danger : c.accentDark,
          fontSize: 13,
          marginBottom: 9,
        }}
      >
        {item.expiry_type === "NEVER"
          ? "No expiration date"
          : item.renewal_mode === "MANUAL"
            ? "Confirmed valid through"
            : item.expiry_type === "ONCE"
              ? "Expiration date"
              : "Next scheduled renewal"}
      </Text>
      <Text
        style={{
          fontSize: item.expiry_type === "NEVER" ? 40 : 30,
          fontWeight: "700",
          color: overdue ? c.danger : c.text,
          letterSpacing: -1,
        }}
      >
        {item.expiry_type === "NEVER"
          ? "∞"
          : formatDate(item.effective_expiry_date)}
      </Text>
      <Text
        style={{
          color: overdue ? c.danger : c.accentDark,
          fontSize: 14,
          marginTop: 7,
          lineHeight: 21,
        }}
      >
        {due === null
          ? "This item doesn’t have an expiration date."
          : due === 0
            ? "Due today"
            : due < 0
              ? Math.abs(due) + " days overdue"
              : "In " + due + " days"}
      </Text>
    </View>
  );
}
