const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const exportsOf = {};
const source = ts.transpileModule(
  fs.readFileSync(require.resolve("../src/services/api-endpoint.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText;
vm.runInNewContext(source, {
  exports: exportsOf,
  require: () => ({ default: { expoConfig: {} }, Platform: { OS: "web" } }),
  process: { env: {} },
  URL,
});
const resolve = exportsOf.resolveApiEndpoint;

test("development follows Metro and never falls back to the production API", () => {
  assert.equal(resolve({ development: true, metroHost: "192.168.4.50:8081" }), "http://192.168.4.50:3000");
  assert.equal(resolve({ development: true, metroHost: "localhost:8081", androidEmulator: true }), "http://10.0.2.2:3000");
  assert.equal(resolve({ development: true, webHost: "localhost" }), "http://localhost:3000");
  assert.equal(resolve({ development: true, metroHost: "app.exp.direct:80", production: "https://example.test" }), "");
  assert.equal(resolve({ development: true, metroHost: "app.exp.direct", override: "https://override.example.test/" }), "https://override.example.test");
});

test("production builds and production mode use only the configured production API", () => {
  const production = "https://api.example.test";
  const override = "http://localhost:3000";
  assert.equal(resolve({ development: false, production, override }), production);
  assert.equal(resolve({ development: true, mode: "production", production, override }), production);
  assert.equal(resolve({ development: false, override }), "");
});
