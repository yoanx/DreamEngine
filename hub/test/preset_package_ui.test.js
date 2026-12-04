const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("预设页提供与效果页同位置的导入导出按钮", () => {
  const html = read("renderer/index.html");
  const app = read("renderer/app.js");
  assert.match(html, /id="btnPresetPackageImport"/);
  assert.match(html, /id="btnPresetPackageExport"/);
  assert.match(app, /importPresetPackage/);
  assert.match(app, /exportPresetPackage/);
  assert.match(app, /state\.presetSelection\.values\(\)/);
});

test("预设包 IPC 通过 preload 白名单接入主进程", () => {
  const preload = read("preload.js");
  const main = read("main.js");
  assert.match(preload, /importPresetPackage:.*presets:packageImport/);
  assert.match(preload, /exportPresetPackage:.*presets:packageExport/);
  assert.match(main, /require\("\.\/core\/preset_package"\)/);
  assert.match(main, /presets:packageImport/);
  assert.match(main, /presets:packageExport/);
});
