import { useCallback, useEffect, useRef, useState } from "react";
import { usePreferences } from "@/context/preferences";
import { useFocusEffect } from "expo-router";
import { api, refreshItemReads, subscribeItems } from "@/services/api";
import { useAuth } from "@/context/auth";
import { readLocal, writeLocal } from "@/utils/local";
import type { TrackedItem } from "@/types/models";
const stored = new Map<string, { fingerprint: string; readAt: number }>();
const lifetime = 15 * 60000;
type SavedItems = { timezone: string; readAt: number; items: TrackedItem[] };
export function useTrackedItems() {
  const { timezone } = usePreferences();
  const { user } = useAuth();
  const storageKey = user ? "lapse.tracked-items." + user.id : "";
  const [items, setItems] = useState<TrackedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const loaded = useRef(false);
  useEffect(() => {
    if (!storageKey) return;
    let active = true;
    void readLocal(storageKey)
      .then((value) => {
        if (!active || !value || loaded.current) return;
        const snapshot = JSON.parse(value) as SavedItems;
        if (
          snapshot.timezone === timezone &&
          Date.now() - snapshot.readAt < lifetime &&
          Array.isArray(snapshot.items)
        ) {
          loaded.current = true;
          setItems(snapshot.items);
          setLoading(false);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [storageKey, timezone]);
  const reload = useCallback(() => {
    const request = ++generation.current;
    if (!loaded.current) setLoading(true);
    setError("");
    api
      .trackedItems(timezone)
      .then((data) => {
        if (generation.current === request) {
          loaded.current = true;
          setItems(data);
          if (storageKey) {
            const list = data.map((item) => ({
              ...item,
              notes: undefined,
              notification_message: undefined,
            }));
            const fingerprint = JSON.stringify([timezone, list]);
            const previous = stored.get(storageKey);
            const readAt = Date.now();
            if (
              fingerprint.length < 16000 &&
              (previous?.fingerprint !== fingerprint ||
                readAt - previous.readAt > lifetime / 2)
            ) {
              if (stored.size >= 8) stored.clear();
              stored.set(storageKey, { fingerprint, readAt });
              void writeLocal(
                storageKey,
                JSON.stringify({ timezone, readAt, items: list }),
              ).catch(() => {
                if (stored.get(storageKey)?.readAt === readAt)
                  stored.delete(storageKey);
              });
            }
          }
        }
      })
      .catch((reason: unknown) => {
        if (generation.current === request)
          setError(
            reason instanceof Error ? reason.message : "Unable to load items.",
          );
      })
      .finally(() => {
        if (generation.current === request) setLoading(false);
      });
  }, [storageKey, timezone]);
  useFocusEffect(
    useCallback(() => {
      reload();
      return () => {
        generation.current++;
      };
    }, [reload]),
  );
  useEffect(
    () =>
      subscribeItems(() => {
        if (storageKey) {
          stored.delete(storageKey);
          void writeLocal(storageKey, "").catch(() => {});
        }
        reload();
      }),
    [reload, storageKey],
  );
  return {
    items,
    loading,
    error,
    reload: () => {
      refreshItemReads();
      reload();
    },
  };
}
