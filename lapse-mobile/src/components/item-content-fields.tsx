import { useState } from "react";
import { View } from "react-native";
import { Button, Input } from "./ui";
import { Text } from "./typography";
import { useThemeColors } from "@/context/preferences";
export type ItemContent = { notes: string; notificationMessage: string };
export function ItemContentFields({
  value,
  onChange,
}: {
  value: ItemContent;
  onChange: (value: ItemContent) => void;
}) {
  const c = useThemeColors();
  const [showMessage, setShowMessage] = useState(false);
  return (
    <View style={{ marginTop: 18 }}>
      <Input
        label="Notes (optional)"
        multiline
        textAlignVertical="top"
        maxLength={4000}
        value={value.notes}
        onChangeText={(notes) => onChange({ ...value, notes })}
        style={{ minHeight: 76 }}
        placeholder="Add details for yourself"
      />
      <Text
        style={{
          color: c.muted,
          fontSize: 12,
          lineHeight: 19,
          marginBottom: 18,
        }}
      >
        Notes stay in your item and never appear in notifications.
      </Text>
      <Button
        title={
          showMessage
            ? "Hide notification message"
            : "Custom notification message"
        }
        onPress={() => setShowMessage(!showMessage)}
        variant="secondary"
      />
      {showMessage ? (
        <View style={{ marginTop: 10 }}>
          <Input
            label="Notification message (optional)"
            multiline
            textAlignVertical="top"
            maxLength={300}
            value={value.notificationMessage}
            onChangeText={(notificationMessage) =>
              onChange({ ...value, notificationMessage })
            }
            style={{ minHeight: 85 }}
            placeholder="Leave empty to use the default message"
          />
          <Text style={{ color: c.muted, fontSize: 12, lineHeight: 19 }}>
            This message can appear on your lock screen. Up to 300 characters.
          </Text>
        </View>
      ) : null}
    </View>
  );
}
