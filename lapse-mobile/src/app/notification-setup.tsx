import { Bell } from "lucide-react-native";
import { View } from "react-native";
import { OnboardingPrompt } from "@/components/onboarding-prompt";
import { Text } from "@/components/typography";
import { Button } from "@/components/ui";
import { MotionPressable } from "@/components/pressable";
import { useLocalNotifications } from "@/context/notifications";
import { useThemeColors } from "@/context/preferences";

export default function NotificationSetup() {
  const c = useThemeColors();
  const { changingPermission, setEnabled, error } = useLocalNotifications();
  return (
    <OnboardingPrompt
      illustration={
        <View
          style={{
            width: 76,
            height: 76,
            borderRadius: 20,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: c.accentTint,
          }}
        >
          <Bell size={36} color={c.accentDark} />
        </View>
      }
      title="Never miss an important date."
      description="Get timely reminders for your upcoming expiries and meetings."
      actions={
        <>
          {error ? (
            <Text accessibilityRole="alert" style={{ color: c.danger }}>
              {error}
            </Text>
          ) : null}
          <Button
            title="Enable notifications"
            disabled={changingPermission}
            onPress={() => void setEnabled(true, true)}
          />
          <MotionPressable
            accessibilityRole="button"
            disabled={changingPermission}
            onPress={() => void setEnabled(false, true)}
            style={{
              minHeight: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{ color: c.accentDark, fontSize: 14, fontWeight: "700" }}
            >
              Not now
            </Text>
          </MotionPressable>
        </>
      }
    />
  );
}
