import Constants from "expo-constants";
import { isDevice } from "expo-device";
import { Platform } from "react-native";

function endpoint(value?: string) {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return "";
    return url.href.replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function resolveApiEndpoint({
  development,
  mode,
  override,
  production,
  metroHost,
  webHost,
  androidEmulator,
}: {
  development: boolean;
  mode?: string;
  override?: string;
  production?: string;
  metroHost?: string;
  webHost?: string;
  androidEmulator?: boolean;
}) {
  if (!development || mode === "production") return endpoint(production);
  if (override) return endpoint(override);
  if (!metroHost && !webHost) return "";
  try {
    const source = new URL("http://" + (metroHost || webHost));
    let host = source.hostname;
    if (/\.exp\.direct$|\.ngrok[^.]*\./i.test(host)) return "";
    if (androidEmulator && ["localhost", "127.0.0.1"].includes(host))
      host = "10.0.2.2";
    return "http://" + host + ":3000";
  } catch {
    return "";
  }
}

const development = typeof __DEV__ !== "undefined" && __DEV__;
const mode = process.env.EXPO_PUBLIC_API_MODE;
export const apiEndpoint = resolveApiEndpoint({
  development,
  mode,
  override: process.env.EXPO_PUBLIC_API_OVERRIDE,
  production: process.env.EXPO_PUBLIC_PRODUCTION_API_URL,
  metroHost: Constants.expoConfig?.hostUri,
  webHost: Platform.OS === "web" ? globalThis.location?.hostname : undefined,
  androidEmulator: Platform.OS === "android" && !isDevice,
});
if (development)
  console.info(
    `[Lapse API] ${mode === "production" ? "production" : "development"}: ${apiEndpoint || "unresolved (check Metro or configure an API override)"}`,
  );
