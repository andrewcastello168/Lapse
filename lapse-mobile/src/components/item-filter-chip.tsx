import { View } from "react-native";
import { MotionPressable } from "@/components/pressable";
import { Text } from "@/components/typography";
import { useThemeColors } from "@/context/preferences";

export function ItemFilterChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress?: () => void;
}) {
  const c = useThemeColors();
  const style = {
    backgroundColor: selected ? c.accent : c.surface2,
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 20,
    justifyContent: "center",
  } as const;
  const text = (
    <Text
      style={{
        color: selected ? c.onAccent : c.muted,
        fontSize: 12,
        fontWeight: "600",
      }}
    >
      {label}
    </Text>
  );
  return onPress ? (
    <MotionPressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={onPress}
      style={style}
    >
      {text}
    </MotionPressable>
  ) : (
    <View style={style}>{text}</View>
  );
}
