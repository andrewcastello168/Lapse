import { MotionPressable } from "@/components/pressable";
import { OnboardingPreview } from "@/components/onboarding-preview";
import { Text } from "@/components/typography";
import { Button } from "@/components/ui";
import { useThemeColors } from "@/context/preferences";
import { isMotionReduced, useSelectionOpacity } from "@/hooks/motion";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  Animated,
  AppState,
  Image,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const slides = [
  {
    preview: "tracking",
    title: "Everything has a date.",
    description: "Track documents, subscriptions, and insurance in one place.",
  },
  {
    preview: "reminders",
    title: "Never too late.",
    description:
      "Get a reminder before a document expires or a subscription renews.",
  },
  {
    preview: "overview",
    title: "Less to worry about.",
    description:
      "Filter your items to see what needs attention and what can wait.",
  },
  {
    preview: "meeting",
    title: "Never miss a meeting.",
    description: "Schedule your meetings and get reminded on time.",
  },
] as const;
// The last slot makes the loop a forward swipe. After snapping to it, recenter on slide one.
const pages = [...slides, slides[0]];
const advanceDelay = 5000;
const maxWidth = 480;

export default function Welcome() {
  const c = useThemeColors();
  const { height, width: windowWidth } = useWindowDimensions();
  const [page, setPage] = useState(0);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const activePage = useRef(0);
  const offset = useRef(0);
  const focused = useRef(false);
  const foreground = useRef(false);
  const interaction = useRef({ touching: false, dragging: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pageWidth = viewport.width || Math.min(windowWidth, maxWidth);
  const compact = height < 700;
  // Rotation and safe-area changes can alter the width of each page.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() =>
      scroll.current?.scrollTo({
        x: activePage.current * pageWidth,
        animated: false,
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [pageWidth]);

  const goTo = useCallback(
    (index: number) => {
      scroll.current?.scrollTo({
        x: index * pageWidth,
        animated: !isMotionReduced(),
      });
    },
    [pageWidth],
  );
  const stopAutoAdvance = useCallback(() => clearTimeout(timer.current), []);
  const restartAutoAdvance = useCallback(() => {
    stopAutoAdvance();
    if (
      focused.current &&
      foreground.current &&
      !interaction.current.touching &&
      !interaction.current.dragging &&
      pageWidth
    ) {
      timer.current = setTimeout(
        () => goTo(activePage.current + 1),
        advanceDelay,
      );
    }
  }, [goTo, pageWidth, stopAutoAdvance]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      foreground.current =
        AppState.currentState === "active" || AppState.currentState == null;
      restartAutoAdvance();
      const subscription = AppState.addEventListener("change", (state) => {
        foreground.current = state === "active";
        if (!foreground.current)
          interaction.current = { touching: false, dragging: false };
        restartAutoAdvance();
      });
      return () => {
        focused.current = false;
        interaction.current = { touching: false, dragging: false };
        stopAutoAdvance();
        subscription.remove();
      };
    }, [restartAutoAdvance, stopAutoAdvance]),
  );

  const finishScroll = () => {
    if (
      !interaction.current.touching &&
      !interaction.current.dragging &&
      Math.abs(offset.current - slides.length * pageWidth) < 1
    ) {
      offset.current = 0;
      scroll.current?.scrollTo({ x: 0, animated: false });
    }
    restartAutoAdvance();
  };
  const endTouch = () => {
    interaction.current.touching = false;
    finishScroll();
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: c.bg }]}>
      <View
        onTouchStart={() => {
          interaction.current.touching = true;
          stopAutoAdvance();
        }}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
        style={styles.shell}
      >
        <View style={styles.header}>
          <View style={styles.brand}>
            <Image
              source={require("../../assets/images/branding/logo-mark.png")}
              style={styles.logo}
            />
            <Text style={[styles.wordmark, { color: c.text }]}>lapse.</Text>
          </View>
        </View>
        <ScrollView
          ref={scroll}
          horizontal
          pagingEnabled
          directionalLockEnabled
          showsHorizontalScrollIndicator={false}
          contentInsetAdjustmentBehavior="never"
          scrollEventThrottle={16}
          onLayout={({ nativeEvent }) => {
            const { width, height } = nativeEvent.layout;
            setViewport((current) =>
              width === current.width && height === current.height
                ? current
                : { width, height },
            );
          }}
          onScrollBeginDrag={() => {
            interaction.current.dragging = true;
            stopAutoAdvance();
          }}
          onScrollEndDrag={() => {
            interaction.current.dragging = false;
            finishScroll();
          }}
          onMomentumScrollEnd={finishScroll}
          onScroll={({ nativeEvent }) => {
            if (!pageWidth) return;
            offset.current = nativeEvent.contentOffset.x;
            const slot = Math.max(
              0,
              Math.min(slides.length, Math.round(offset.current / pageWidth)),
            );
            const index = slot % slides.length;
            if (activePage.current !== index) {
              activePage.current = index;
              setPage(index);
            }
            finishScroll();
          }}
          style={styles.carousel}
        >
          {pages.map((slide, index) => (
            <View
              key={index === slides.length ? "loop-start" : slide.preview}
              aria-hidden={page !== index}
              accessibilityElementsHidden={page !== index}
              importantForAccessibility={
                page === index ? "auto" : "no-hide-descendants"
              }
              style={{
                width: pageWidth,
                height: viewport.height || undefined,
                flexShrink: 0,
              }}
            >
              <ScrollView
                nestedScrollEnabled
                directionalLockEnabled
                contentInsetAdjustmentBehavior="never"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.slide}
              >
                <OnboardingPreview kind={slide.preview} compact={compact} />
                <View
                  style={[styles.titleSlot, compact && styles.compactTitleSlot]}
                >
                  <Text
                    accessibilityRole="header"
                    style={[
                      styles.title,
                      compact && styles.compactTitle,
                      { color: c.text },
                    ]}
                  >
                    {slide.title}
                  </Text>
                </View>
                <Text style={[styles.description, { color: c.muted }]}>
                  {slide.description}
                </Text>
              </ScrollView>
            </View>
          ))}
        </ScrollView>
        <View style={styles.footer}>
          <View style={styles.pagination} accessibilityRole="tablist">
            {slides.map((slide, index) => (
              <MotionPressable
                key={slide.preview}
                accessibilityRole="tab"
                accessibilityLabel={`Introduction ${index + 1} of ${slides.length}`}
                accessibilityState={{ selected: index === page }}
                aria-selected={index === page}
                onPress={() => {
                  goTo(index);
                  restartAutoAdvance();
                }}
                style={styles.dotTarget}
              >
                <PageDot selected={index === page} />
              </MotionPressable>
            ))}
          </View>
          <Button
            title="Sign in"
            onPress={() => router.push("/auth?mode=signin")}
          />
          <Text style={[styles.signupPrompt, { color: c.muted }]}>
            {"Don't have an account? "}
            <Text
              accessibilityRole="link"
              onPress={() => router.push("/auth?mode=signup")}
              style={{ color: c.accentDark, fontWeight: "700" }}
            >
              Sign up
            </Text>
          </Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

function PageDot({ selected }: { selected: boolean }) {
  const c = useThemeColors();
  const selection = useSelectionOpacity(selected);
  return (
    <View style={styles.dotSlot}>
      <View style={[styles.dot, { backgroundColor: c.border }]} />
      <Animated.View
        style={[
          styles.activeDot,
          {
            backgroundColor: c.accentDark,
            opacity: selection,
            transform: [
              {
                scaleX: selection.interpolate({
                  inputRange: [0, 1],
                  outputRange: [6 / 21, 1],
                }),
              },
            ],
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  shell: { flex: 1, width: "100%", maxWidth, alignSelf: "center" },
  header: {
    minHeight: 50,
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingTop: 6,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 7 },
  logo: { width: 31, height: 31 },
  wordmark: { fontSize: 27, fontWeight: "800", letterSpacing: -1 },
  carousel: { flex: 1, minHeight: 0 },
  slide: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  titleSlot: { minHeight: 76, marginTop: 21, justifyContent: "center" },
  compactTitleSlot: { minHeight: 50, marginTop: 12 },
  title: {
    textAlign: "center",
    fontWeight: "700",
    fontSize: 34,
    lineHeight: 39,
    letterSpacing: -1.3,
  },
  compactTitle: { fontSize: 28, lineHeight: 33 },
  description: {
    maxWidth: 310,
    minHeight: 60,
    textAlign: "center",
    fontSize: 15,
    lineHeight: 21,
  },
  footer: { paddingHorizontal: 24, paddingBottom: 8 },
  signupPrompt: { textAlign: "center", paddingVertical: 12 },
  pagination: { flexDirection: "row", justifyContent: "center" },
  dotTarget: {
    width: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  dotSlot: { width: 21, height: 6, alignItems: "center" },
  dot: { width: 6, height: 6, borderRadius: 3 },
  activeDot: { position: "absolute", width: 21, height: 6, borderRadius: 3 },
});
