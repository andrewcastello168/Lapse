import { StyleSheet, View } from "react-native";
import { ClockInput } from "@/components/clock-input";
import { ExpiryDateCard } from "@/components/expiry-date-card";
import { ItemFilterChip } from "@/components/item-filter-chip";
import { ExpirationRow } from "@/components/item-row";
import { SelectionRow } from "@/components/selection-row";
import { Text } from "@/components/typography";
import { radius, spacing } from "@/constants/theme";
import { useThemeColors } from "@/context/preferences";
import { dateOnly } from "@/utils/item-dates";

type PreviewKind = "tracking" | "reminders" | "overview" | "meeting";
const labels: Record<PreviewKind, string> = {
  tracking: "Passport example showing its expiration date and days remaining.",
  reminders:
    "Expiration reminder settings with a reminder before the due date and a delivery time.",
  overview: "My items example showing filters, categories, and due dates.",
  meeting: "Example team meeting with a start time and a 15-minute reminder.",
};

// Dates in these examples stay relative to today. No account data is loaded.
const exampleDate = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return dateOnly(date);
};
const passport = {
  item_name: "Passport",
  category_name: "Identity",
  days_remaining: 6,
  effective_expiry_date: exampleDate(6),
  expiry_type: "ONCE",
  expiration_status: "EXPIRING_SOON",
  renewal_mode: null,
} as const;
const insurance = {
  item_name: "Car insurance",
  category_name: "Insurance",
  days_remaining: 25,
  effective_expiry_date: exampleDate(25),
  expiration_status: "UPCOMING",
  renewal_mode: "MANUAL",
} as const;

export function OnboardingPreview({
  kind,
  compact,
}: {
  kind: PreviewKind;
  compact: boolean;
}) {
  const c = useThemeColors();
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={labels[kind]}
      style={[
        styles.frame,
        { backgroundColor: c.surface2, borderColor: c.border },
      ]}
    >
      <View
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={[
          styles.panel,
          compact && styles.compact,
          { backgroundColor: c.bg, borderColor: c.border },
        ]}
      >
        {kind === "tracking" ? (
          <>
            <View
              style={[styles.itemHeading, compact && styles.compactHeading]}
            >
              <Text style={[styles.itemName, { color: c.text }]}>
                {passport.item_name}
              </Text>
              <Text style={[styles.category, { color: c.muted }]}>
                {passport.category_name}
              </Text>
            </View>
            <ExpiryDateCard
              item={passport}
              style={compact ? styles.compactDateCard : undefined}
            />
          </>
        ) : kind === "reminders" ? (
          <>
            <Text style={[styles.sheetTitle, { color: c.text }]}>
              Expiration reminders
            </Text>
            <SelectionRow label="1 day before" multiple selected />
            {!compact ? (
              <SelectionRow label="1 week before" multiple selected />
            ) : null}
            <View style={styles.time}>
              <ClockInput label="Notify at" value="09:00" />
            </View>
          </>
        ) : kind === "overview" ? (
          <>
            <Text style={[styles.itemsTitle, { color: c.text }]}>My items</Text>
            <View style={styles.filters}>
              <ItemFilterChip label="All" selected />
              <ItemFilterChip label="Needs attention" selected={false} />
            </View>
            <ExpirationRow item={passport} />
            {!compact ? <ExpirationRow item={insurance} /> : null}
          </>
        ) : (
          <>
            <Text style={[styles.itemsTitle, { color: c.text }]}>
              Team meeting
            </Text>
            <View style={styles.time}>
              <ClockInput label="Time" value="10:00" />
            </View>
            <View style={styles.time}>
              <Text style={[styles.reminderLabel, { color: c.text }]}>
                Reminders
              </Text>
              <SelectionRow label="15 minutes before" multiple selected />
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: "100%",
    maxWidth: 378,
    padding: 10,
    borderWidth: 1,
    borderRadius: 26,
  },
  panel: {
    minHeight: 254,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
  },
  compact: { minHeight: 209, paddingHorizontal: 12 },
  itemHeading: { marginBottom: spacing.md, alignItems: "center" },
  compactHeading: { marginBottom: 10 },
  compactDateCard: { padding: spacing.md },
  itemName: { fontSize: 26, fontWeight: "700", letterSpacing: -0.7 },
  category: { fontSize: 14, marginTop: 7 },
  sheetTitle: { fontSize: 20, fontWeight: "700", marginBottom: 4 },
  time: { marginTop: 12 },
  reminderLabel: { fontSize: 13, fontWeight: "600" },
  itemsTitle: { fontSize: 22, fontWeight: "700" },
  filters: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
    marginTop: spacing.sm,
  },
});
