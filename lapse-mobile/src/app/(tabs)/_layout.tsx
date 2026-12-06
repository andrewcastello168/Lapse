import { Tabs, useRouter } from "expo-router";
import { PlatformPressable } from "expo-router/react-navigation";
import { Animated, Platform, View, useWindowDimensions } from "react-native";
import type { ComponentProps } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CalendarDays,
  House,
  LayoutGrid,
  Plus,
  Settings,
} from "lucide-react-native";
import { useThemeColors } from "@/context/preferences";
import { pressScale, usePressMotion } from "@/hooks/motion";

const AnimatedTabPressable =
  Animated.createAnimatedComponent(PlatformPressable);

function TabButton({
  style,
  onPressIn,
  onPressOut,
  pressedScale = pressScale.row,
  ...props
}: ComponentProps<typeof PlatformPressable> & { pressedScale?: number }) {
  const motion = usePressMotion(pressedScale, !!props.disabled);
  return (
    <AnimatedTabPressable
      {...props}
      style={[style, motion.style]}
      onPressIn={(event) => {
        motion.pressIn();
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        motion.pressOut();
        onPressOut?.(event);
      }}
    />
  );
}

export default function TabsLayout() {
  const c = useThemeColors();
  const inset = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const router = useRouter();
  const bottom = Math.max(inset.bottom, Platform.OS === "android" ? 8 : 4);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: c.accentDark,
        tabBarInactiveTintColor: c.muted,
        tabBarStyle: {
          backgroundColor: c.bg,
          borderTopColor: c.border,
          height: Math.max(64, 48 + 14 * fontScale) + bottom,
          paddingBottom: bottom,
          paddingTop: 7,
        },
        tabBarLabelStyle: { fontSize: 10, fontFamily: "JakartaSemibold" },
        tabBarItemStyle: { minHeight: 48 },
        tabBarButton: (props) => <TabButton {...props} />,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color }) => <House color={color} size={21} />,
        }}
      />
      <Tabs.Screen
        name="items"
        options={{
          title: "Items",
          tabBarIcon: ({ color }) => <LayoutGrid color={color} size={21} />,
        }}
      />
      <Tabs.Screen
        name="add"
        listeners={{
          tabPress: (event) => {
            event.preventDefault();
            router.push("/add-flow");
          },
        }}
        options={{
          title: "",
          tabBarAccessibilityLabel: "Add item",
          tabBarButton: (props) => (
            <TabButton {...props} pressedScale={pressScale.floating} />
          ),
          tabBarIcon: () => (
            <View
              style={{
                backgroundColor: c.accent,
                width: 43,
                height: 43,
                borderRadius: 22,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Plus color="white" size={26} />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="calendar"
        options={{
          title: "Calendar",
          tabBarIcon: ({ color }) => <CalendarDays color={color} size={21} />,
        }}
      />
      <Tabs.Screen
        name="preferences"
        options={{
          title: "Settings",
          tabBarIcon: ({ color }) => <Settings color={color} size={21} />,
        }}
      />
      <Tabs.Screen name="profile" options={{ href: null }} />
    </Tabs>
  );
}
