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

test("预设页头部集中包操作，工具栏保留刷新图标和全选入口", () => {
  const html = read("renderer/index.html");
  const app = read("renderer/app.js");
  const header = html.slice(html.indexOf('id="libraryHeader"'), html.indexOf('</section>', html.indexOf('id="libraryHeader"')));
  const presetView = html.slice(html.indexOf('id="viewPresets"'), html.indexOf('id="viewEffects"'));
  assert.match(header, /id="btnPresetPackageImport"[\s\S]*id="btnPresetPackageExport"[\s\S]*id="btnImport"/);
  assert.doesNotMatch(presetView, /id="btnSelectUnrendered"/);
  assert.doesNotMatch(presetView, /data-toolbar-menu/);
  assert.match(presetView, /id="btnRefresh"/);
  assert.match(presetView, /id="btnSelectAllPresets"/);
  assert.match(html, /id="btnSelectAllEffects"/);
  assert.match(app, /function selectAllVisiblePresets/);
  assert.match(app, /function selectAllVisibleEffects/);
  assert.doesNotMatch(app, /btnSelectUnrendered/);
  assert.doesNotMatch(app, /function selectUnrenderedPresets/);
});