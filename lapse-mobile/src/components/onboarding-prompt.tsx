import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "@/components/typography";
import { Screen } from "@/components/ui";
import { spacing } from "@/constants/theme";
import { useThemeColors } from "@/context/preferences";

export function OnboardingPrompt({
  illustration,
  title,
  description,
  actions,
}: {
  illustration: ReactNode;
  title: string;
  description: string;
  actions: ReactNode;
}) {
  const c = useThemeColors();
  return (
    <Screen footer={<View style={styles.actions}>{actions}</View>}>
      <View style={styles.content}>
        {illustration}
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: c.text }]}
        >
          {title}
        </Text>
        <Text style={[styles.description, { color: c.muted }]}>
          {description}
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { width: "100%", maxWidth: 432, alignSelf: "center" },
  content: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
  title: {
    fontSize: 34,
    fontWeight: "700",
    letterSpacing: -1.3,
    textAlign: "center",
  },
  description: { fontSize: 15, lineHeight: 21, textAlign: "center" },
});
