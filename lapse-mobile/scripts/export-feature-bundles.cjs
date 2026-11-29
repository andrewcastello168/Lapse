// Compilation/UI verification only. Never reads production .env or contacts an API.
const { spawnSync } = require("node:child_process");
const env = {
  ...process.env,
  EXPO_NO_DOTENV: "1",
  EXPO_PUBLIC_PRODUCTION_API_URL: "http://127.0.0.1:3199",
  EXPO_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59999",
};
const result = spawnSync(
  process.execPath,
  [
    require.resolve("expo/bin/cli"),
    "export",
    "--platform",
    "all",
    "--max-workers",
    "2",
    "--output-dir",
    ".expo/event-feature-all",
  ],
  { env, stdio: "inherit", windowsHide: true },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
