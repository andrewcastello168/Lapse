import { ActivityIndicator, View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import { Stack, useGlobalSearchParams, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "@/context/auth";
import { PreferencesProvider, usePreferences } from "@/context/preferences";
import {
  NotificationsProvider,
  useLocalNotifications,
} from "@/context/notifications";
import { useSystemReducedMotion } from "@/hooks/motion";

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    JakartaRegular: require("../../assets/fonts/Jakarta-400.ttf"),
    JakartaMedium: require("../../assets/fonts/Jakarta-500.ttf"),
    JakartaSemibold: require("../../assets/fonts/Jakarta-600.ttf"),
    JakartaBold: require("../../assets/fonts/Jakarta-700.ttf"),
  });
  const [fontWaitExpired, setFontWaitExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setFontWaitExpired(true), 1500);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (fontsLoaded || fontError || fontWaitExpired)
      void SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded, fontError, fontWaitExpired]);
  // Render with the system fallback while fonts load; never gate auth on fonts.
  return (
    <AuthProvider>
      <PreferencesProvider>
        <NotificationsProvider>
          <AppNavigator />
        </NotificationsProvider>
      </PreferencesProvider>
    </AuthProvider>
  );
}
function AppNavigator() {
  const { colors, dark, ready } = usePreferences();
  const { initializing, user } = useAuth();
  const { onboarding } = useLocalNotifications();
  const pathname = usePathname();
  const { mode } = useGlobalSearchParams<{ mode?: string }>();
  const recovering =
    pathname === "/auth" && (mode === "reset" || mode === "forgot");
  const reducedMotion = useSystemReducedMotion();
  // Don't render protected screens or fetch data until session hydration completes.
  return (
    <>
      <StatusBar style={dark ? "light" : "dark"} />
      {initializing || !ready || onboarding === "checking" ? (
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.bg,
          }}
        >
          <ActivityIndicator
            accessibilityLabel="Loading Lapse"
            color={colors.accent}
          />
        </View>
      ) : (
        <Stack
          screenOptions={{
            headerShown: false,
            animation: reducedMotion ? "none" : undefined,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Protected guard={!user}>
            <Stack.Screen name="index" options={{ gestureEnabled: false }} />
          </Stack.Protected>
          <Stack.Protected guard={!!user && onboarding === "required"}>
            <Stack.Screen
              name="notification-setup"
              options={{ gestureEnabled: false }}
            />
          </Stack.Protected>
          <Stack.Protected guard={!!user && onboarding === "complete"}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="add-flow" options={{ gestureEnabled: false }} />
            <Stack.Screen name="item/[id]" />
            <Stack.Screen name="settings" />
            <Stack.Screen name="categories" />
            <Stack.Screen name="help" />
            <Stack.Screen name="notifications" />
            <Stack.Screen name="timeline" />
          </Stack.Protected>
          <Stack.Protected guard={recovering || !user}>
            <Stack.Screen name="auth" />
          </Stack.Protected>
        </Stack>
      )}
    </>
  );
}
