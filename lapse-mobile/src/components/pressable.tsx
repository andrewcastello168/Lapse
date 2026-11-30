import { forwardRef, type ComponentProps, type ComponentRef } from "react";
import {
  Animated,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { usePressMotion, pressScale } from "@/hooks/motion";

type HostProps = Omit<PressableProps, "style"> & {
  style?: StyleProp<ViewStyle>;
  pressableStyle?: PressableProps["style"];
};

// Apply the transform to the existing native view and keep its pressed styles.
const Host = forwardRef<ComponentRef<typeof Pressable>, HostProps>(
  ({ pressableStyle, style, ...props }, ref) => (
    <Pressable
      {...props}
      ref={ref}
      style={
        typeof pressableStyle === "function"
          ? (state) => [pressableStyle(state), style]
          : [pressableStyle, style]
      }
    />
  ),
);
Host.displayName = "PressableHost";
const AnimatedHost = Animated.createAnimatedComponent(Host);

type MotionPressableProps = ComponentProps<typeof Pressable> & {
  pressedScale?: number;
  feedbackOpacity?: Animated.Value;
};

export function MotionPressable({
  style,
  pressedScale = pressScale.row,
  feedbackOpacity,
  onPressIn,
  onPressOut,
  ...props
}: MotionPressableProps) {
  const motion = usePressMotion(
    pressedScale,
    !!props.disabled || (!props.onPress && !props.onLongPress),
  );
  return (
    <AnimatedHost
      {...props}
      pressableStyle={style}
      style={[motion.style, feedbackOpacity && { opacity: feedbackOpacity }]}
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
