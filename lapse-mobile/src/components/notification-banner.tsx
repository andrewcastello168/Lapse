import { MotionPressable } from "@/components/pressable";
import { pressScale } from "@/hooks/motion";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Bell, X } from "lucide-react-native";
import { useThemeColors } from "@/context/preferences";
import type { InboxEntry } from "@/services/notifications";
import { Text } from "./typography";

export function NotificationBanner({
  entry,
  onOpen,
  onDismiss,
}: {
  entry: InboxEntry;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const c = useThemeColors();
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        top: insets.top + 8,
        left: insets.left + 12,
        right: insets.right + 12,
        zIndex: 10,
        alignItems: "center",
      }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 520,
          flexDirection: "row",
          gap: 10,
          padding: 12,
          backgroundColor: c.surface,
          borderColor: c.border,
          borderWidth: 1,
          borderRadius: 16,
          elevation: 8,
          shadowColor: "#000",
          shadowOpacity: 0.18,
          shadowRadius: 10,
        }}
      >
        <View
          style={{
            backgroundColor: c.accentTint,
            borderRadius: 12,
            width: 40,
            height: 40,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Bell size={20} color={c.accentDark} />
        </View>
        <ScrollView style={{ flex: 1, maxHeight: 160 }}>
          <MotionPressable
            accessibilityRole="button"
            accessibilityLiveRegion="polite"
            accessibilityHint="Opens the reminder"
            onPress={onOpen}
            style={{ minHeight: 44, gap: 4 }}
          >
            <Text
              style={{
                color: c.text,
                fontSize: 16,
                fontWeight: "700",
                lineHeight: 22,
              }}
            >
              {entry.title}
            </Text>
            {entry.body ? (
              <Text style={{ color: c.muted, fontSize: 14, lineHeight: 21 }}>
                {entry.body}
              </Text>
            ) : null}
          </MotionPressable>
        </ScrollView>
        <MotionPressable
          pressedScale={pressScale.icon}
          accessibilityRole="button"
          accessibilityLabel="Dismiss notification"
          onPress={onDismiss}
          style={{
            width: 44,
            height: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <X size={20} color={c.muted} />
        </MotionPressable>
      </View>
    </View>
  );
}
