import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const core = resolve(root, "shared/search_core.js");
const pinyin = resolve(root, "hub/node_modules/pinyin-pro/dist/index.js");
const targets = [
  [core, resolve(root, "hub/renderer/search_core.js")],
  [core, resolve(root, "cep/com.dreamengine.panel/js/search_core.js")],
  [pinyin, resolve(root, "hub/renderer/vendor/pinyin-pro.js")],
  [pinyin, resolve(root, "cep/com.dreamengine.panel/js/vendor/pinyin-pro.js")],
];

for (const [source, target] of targets) {
  mkdirSync(resolve(target, ".."), { recursive: true });
  copyFileSync(source, target);
}
console.log("search assets synced");