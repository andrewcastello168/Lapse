import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
} from "react-native";

export const pressScale = {
  primary: 0.965,
  secondary: 0.97,
  row: 0.98,
  tile: 0.97,
  icon: 0.945,
  floating: 0.95,
} as const;

const isWeb = Platform.OS === "web";
const useNativeDriver = !isWeb;
const pressInTiming = {
  duration: 96,
  easing: Easing.out(Easing.quad),
  useNativeDriver,
  isInteraction: false,
};
const releaseSpring = {
  stiffness: 430,
  damping: 27,
  mass: 0.62,
  useNativeDriver,
  isInteraction: false,
};
const motionQuery = "(prefers-reduced-motion: reduce)";
let nativeReducedMotion = false;

export function isMotionReduced() {
  return Platform.OS === "web"
    ? (globalThis.matchMedia?.(motionQuery).matches ?? false)
    : nativeReducedMotion;
}

// Observe preference changes once for the app, outside individual list rows.
export function useSystemReducedMotion() {
  const [reduced, setReduced] = useState(isMotionReduced);
  useEffect(() => {
    if (Platform.OS === "web") {
      const media = globalThis.matchMedia?.(motionQuery);
      if (!media) return;
      const update = () => setReduced(media.matches);
      update();
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }

    let active = true;
    const update = (value: boolean) => {
      if (!active) return;
      nativeReducedMotion = value;
      setReduced(value);
    };
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      update,
    );
    void AccessibilityInfo.isReduceMotionEnabled().then(update, () => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

export function usePressMotion(pressedScale: number, disabled: boolean) {
  const [scale] = useState(() => new Animated.Value(1));
  const [webAnimating, setWebAnimating] = useState(false);
  const pressing = useRef(false);
  if (disabled && webAnimating) setWebAnimating(false);

  useLayoutEffect(() => {
    if (disabled) {
      pressing.current = false;
      scale.setValue(1);
    }
  }, [disabled, scale]);
  useEffect(() => () => scale.stopAnimation(), [scale]);

  return {
    // Even an identity CSS transform can change subpixel text rendering.
    style: !isWeb || webAnimating ? { transform: [{ scale }] } : undefined,
    pressIn() {
      if (disabled || isMotionReduced()) return;
      pressing.current = true;
      if (isWeb) setWebAnimating(true);
      Animated.timing(scale, { ...pressInTiming, toValue: pressedScale }).start();
    },
    pressOut() {
      if (!pressing.current) return;
      pressing.current = false;
      if (isMotionReduced()) {
        scale.setValue(1);
        if (isWeb) setWebAnimating(false);
      } else {
        Animated.spring(scale, { ...releaseSpring, toValue: 1 }).start(
          ({ finished }) => {
            if (isWeb && finished && !pressing.current) setWebAnimating(false);
          },
        );
      }
    },
  };
}

export function useSelectionOpacity(selected: boolean) {
  const [opacity] = useState(() => new Animated.Value(Number(selected)));
  const lastSelected = useRef(selected);
  useEffect(() => {
    if (lastSelected.current === selected) return;
    lastSelected.current = selected;
    const target = Number(selected);
    if (isMotionReduced()) {
      opacity.setValue(target);
      return;
    }
    const animation = Animated.timing(opacity, {
      toValue: target,
      duration: 110,
      useNativeDriver,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, selected]);
  return opacity;
}

export function useFeedbackOpacity(visible: boolean) {
  const [opacity] = useState(
    () => new Animated.Value(visible && isMotionReduced() ? 1 : 0),
  );
  useEffect(() => {
    if (!visible || isMotionReduced()) {
      opacity.setValue(Number(visible));
      return;
    }
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: 130,
      useNativeDriver,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, visible]);
  return opacity;
}
