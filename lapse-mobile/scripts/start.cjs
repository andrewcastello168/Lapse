const { spawnSync } = require("node:child_process");
const { existsSync } = require("node:fs");

const [mode, ...flags] = process.argv.slice(2);
const env = { ...process.env };
for (const file of [".env", ".env.local"])
  if (existsSync(file)) {
    const values = require("node:util").parseEnv(
      require("node:fs").readFileSync(file, "utf8"),
    );
    for (const key of [
      "EXPO_PUBLIC_PRODUCTION_API_URL",
      "EXPO_PUBLIC_API_OVERRIDE",
    ])
      if (values[key] && !process.env[key]) env[key] = values[key];
  }
const override = flags.find((value) => value.startsWith("--api="));
if (override) env.EXPO_PUBLIC_API_OVERRIDE = override.slice(6);
env.EXPO_PUBLIC_API_MODE = mode;
const expoFlags = flags.filter((value) => !value.startsWith("--api="));
if (mode === "production" && !env.EXPO_PUBLIC_PRODUCTION_API_URL)
  throw new Error(
    "Set EXPO_PUBLIC_PRODUCTION_API_URL to start in production API mode.",
  );
if (
  mode === "development" &&
  expoFlags.includes("--tunnel") &&
  !env.EXPO_PUBLIC_API_OVERRIDE
)
  throw new Error(
    "Expo tunnels only Metro. Pass --api=https://your-reachable-api to use a tunnel.",
  );
const label =
  mode === "production"
    ? env.EXPO_PUBLIC_PRODUCTION_API_URL
    : env.EXPO_PUBLIC_API_OVERRIDE || "http://<Metro hostname>:3000";
console.log(`[Lapse API] ${mode}: ${label}`);
const connectionFlags = expoFlags.some((arg) =>
  ["--lan", "--localhost", "--tunnel"].includes(arg),
)
  ? []
  : ["--lan"];
const result = spawnSync(
  process.execPath,
  [
    require.resolve("expo/bin/cli"),
    "start",
    "--dev-client",
    ...connectionFlags,
    ...expoFlags,
  ],
  { env, stdio: "inherit", windowsHide: true },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
