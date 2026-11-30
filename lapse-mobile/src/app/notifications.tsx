import { MotionPressable } from "@/components/pressable";
import { isEvent, type UserItem } from "@/types/models";
import { router } from "expo-router";
import { View } from "react-native";
import { Text } from "@/components/typography";
import { Bell, ChevronRight } from "lucide-react-native";
import { Screen } from "@/components/ui";
import { Feedback } from "@/components/feedback";
import { StorageImage } from "@/components/storage-image";
import { usePreferences } from "@/context/preferences";
import { useLocalNotifications } from "@/context/notifications";
import { useTrackedItems } from "@/hooks/use-tracked-items";
import { formatDate, formatDateTime } from "@/utils/item-dates";
export default function NotificationsScreen() {
  const { colors: c } = usePreferences();
  const local = useLocalNotifications();
  const { items, loading, error, reload } = useTrackedItems();
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const attention = items
    .filter((item): item is UserItem => !isEvent(item))
    .filter((item) =>
      ["OVERDUE", "DUE_TODAY", "EXPIRING_SOON"].includes(
        item.expiration_status,
      ),
    )
    .sort((a, b) => (a.days_remaining ?? 0) - (b.days_remaining ?? 0));
  return (
    <Screen
      title="Notifications"
      onBack={() =>
        router.canGoBack() ? router.back() : router.replace("/(tabs)")
      }
    >
      <MotionPressable
        accessibilityRole="button"
        onPress={() => router.push("/settings?section=notifications")}
        style={{
          flexDirection: "row",
          gap: 12,
          alignItems: "center",
          padding: 16,
          backgroundColor: c.accentTint,
          borderRadius: 16,
          marginVertical: 18,
        }}
      >
        <Bell color={c.accentDark} size={20} />
        <Text
          style={{ color: c.accentDark, fontSize: 15, lineHeight: 21, flex: 1 }}
        >
          Manage reminders and permissions
        </Text>
        <ChevronRight size={17} color={c.accentDark} />
      </MotionPressable>
      <Feedback loading={loading} error={error} retry={reload} />
      {!loading && !error && attention.length ? (
        <>
          <Text
            style={{
              color: c.text,
              fontSize: 16,
              fontWeight: "700",
              marginVertical: 14,
            }}
          >
            Needs your attention
          </Text>
          {attention.map((item) => (
            <MotionPressable
              key={item.id}
              accessibilityRole="button"
              onPress={() =>
                router.push({ pathname: "/item/[id]", params: { id: item.id } })
              }
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingVertical: 16,
                borderBottomWidth: 0.5,
                borderColor: c.border,
              }}
            >
              <StorageImage
                uri={item.image_url}
                fallbackUri={item.category_image_url}
                size={42}
              />
              <View style={{ flex: 1, gap: 6 }}>
                <Text
                  style={{ color: c.text, fontWeight: "600", fontSize: 14 }}
                >
                  {item.item_name}
                  {item.days_remaining! < 0
                    ? " is overdue"
                    : item.days_remaining === 0
                      ? " is due today"
                      : " is expiring soon"}
                </Text>
                <Text
                  style={{
                    color: item.days_remaining! < 0 ? c.danger : c.muted,
                    fontSize: 12,
                    lineHeight: 19,
                  }}
                >
                  {item.days_remaining! < 0
                    ? Math.abs(item.days_remaining!) + " days overdue"
                    : item.days_remaining === 0
                      ? "Due today"
                      : "Expires in " + item.days_remaining + " days"}{" "}
                  · {formatDate(item.effective_expiry_date)}
                </Text>
              </View>
            </MotionPressable>
          ))}
        </>
      ) : null}
      {local.inbox.length ? (
        <>
          <Text
            style={{
              color: c.text,
              fontSize: 16,
              fontWeight: "700",
              marginTop: 28,
              marginBottom: 10,
            }}
          >
            Recent reminders
          </Text>
          {local.unread ? (
            <MotionPressable
              accessibilityRole="button"
              onPress={() => void local.markAllRead()}
              style={{
                minHeight: 44,
                justifyContent: "center",
                alignSelf: "flex-start",
                paddingHorizontal: 6,
              }}
            >
              <Text style={{ color: c.accentDark }}>Mark all read</Text>
            </MotionPressable>
          ) : null}
          {local.inbox.map((entry) => {
            const item = itemsById.get(entry.itemId);
            const timestamp = formatDateTime(entry.date);
            return (
              <MotionPressable
                key={entry.id}
                accessibilityRole="button"
                accessibilityLabel={[
                  entry.read ? "Read" : "Unread",
                  entry.title,
                  entry.body,
                  timestamp,
                ]
                  .filter(Boolean)
                  .join(", ")}
                onPress={() => {
                  void local.markRead(entry.id);
                  if (!entry.itemId || (!item && !loading && !error)) return;
                  router.push({
                    pathname: "/item/[id]",
                    params: { id: entry.itemId },
                  });
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "flex-start",
                  gap: 12,
                  padding: 14,
                  marginBottom: 10,
                  borderWidth: 1,
                  borderRadius: 16,
                  borderColor: c.border,
                  backgroundColor: c.surface,
                }}
              >
                <View
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    backgroundColor: c.accentTint,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Bell size={22} color={c.accentDark} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text
                    style={{
                      color: c.text,
                      fontSize: 16,
                      lineHeight: 23,
                      fontWeight: entry.read ? "500" : "700",
                    }}
                  >
                    {entry.title}
                  </Text>
                  {entry.body ? (
                    <Text
                      style={{ color: c.text, fontSize: 14, lineHeight: 21 }}
                    >
                      {entry.body}
                    </Text>
                  ) : null}
                  <Text
                    style={{ color: c.muted, fontSize: 12, lineHeight: 18 }}
                  >
                    {timestamp}
                  </Text>
                </View>
                {!entry.read ? (
                  <View
                    style={{
                      height: 8,
                      width: 8,
                      borderRadius: 4,
                      marginTop: 8,
                      backgroundColor: c.accentDark,
                    }}
                  />
                ) : null}
              </MotionPressable>
            );
          })}
        </>
      ) : null}
      <Feedback
        empty={!loading && !error && !attention.length && !local.inbox.length}
        title="You’re all caught up"
        message="Reminders and items needing attention will appear here."
      />
    </Screen>
  );
}
