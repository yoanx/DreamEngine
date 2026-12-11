const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Hub 与 CEP 都加载共享搜索核心和拼音库", () => {
  const hub = read("hub/renderer/index.html");
  const cep = read("cep/com.dreamengine.panel/index.html");
  assert.match(hub, /vendor\/pinyin-pro\.js/);
  assert.match(hub, /search_core\.js/);
  assert.match(cep, /js\/vendor\/pinyin-pro\.js/);
  assert.match(cep, /js\/search_core\.js/);
});

test("Hub 预设、效果和预览目标使用共享搜索", () => {
  const app = read("hub/renderer/app.js");
  const flow = read("hub/renderer/flow.js");
  assert.match(app, /Search\.search/);
  assert.match(app, /searchItemsForHub\(filtered, state\.query, "preset"\)/);
  assert.match(app, /searchItemsForHub\(filtered, state\.effectQuery, "effect"\)/);
  assert.match(flow, /searchItemsForHub\(filtered, flow\.selection\.query, kind\)/);
});

test("CEP 效果、预设和素材使用共享搜索", () => {
  assert.match(read("cep/com.dreamengine.panel/js/viewmodel.js"), /Search\.search/);
  assert.match(read("cep/com.dreamengine.panel/js/library.js"), /Search\.search/);
  assert.match(read("cep/com.dreamengine.panel/js/materials.js"), /Search\.search/);
});

test("CEP 最近使用已接入成功应用路径", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(library, /recordRecent\("effects", item\.matchName\)/);
  assert.match(library, /recordRecent\("presets", item\.path\)/);
  assert.match(library, /recentEffectIds/);
  assert.match(library, /recentPresetIds/);
});

test("Hub 自定义预览已接入菜单、对话框和 IPC", () => {
  const app = read("hub/renderer/app.js");
  const html = read("hub/renderer/index.html");
  const preload = read("hub/preload.js");
  const main = read("hub/main.js");
  assert.match(app, /上传预览/);
  assert.match(app, /移除上传预览/);
  assert.match(html, /presetPreviewDialog/);
  assert.match(preload, /importPresetCustomPreview/);
  assert.match(main, /customPreviewImport\.importFile/);
});