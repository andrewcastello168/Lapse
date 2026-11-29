// Uses the existing static server on a separate local port/export directory.
const fs = require("node:fs"),
  vm = require("node:vm"),
  path = require("node:path");
process.env.UI_EXPORT_DIR = "../.expo/event-feature-all";
const code = fs
  .readFileSync(path.join(__dirname, "serve-phase2.cjs"), "utf8")
  .replace(".listen(8082,", ".listen(8083,")
  .replace("server on 8082", "server on 8083");
vm.runInThisContext(require("node:module").wrap(code))(
  exports,
  require,
  module,
  __filename,
  __dirname,
);
