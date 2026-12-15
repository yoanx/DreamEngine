const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), "utf8");

test("设置页提供预设库位置，并通过主进程迁移和恢复默认", () => {
  const html = read("hub/renderer/index.html");
  const app = read("hub/renderer/app.js");
  const preload = read("hub/preload.js");
  const main = read("hub/main.js");

  assert.match(html, /id="setPresets"/);
  assert.match(html, /id="setPresetSize"/);
  assert.match(html, /id="btnChoosePresetRoot"/);
  assert.match(html, /id="btnResetPresetRoot"/);
  assert.match(html, /id="btnOpenPresets"/);
  assert.match(app, /function choosePresetRoot/);
  assert.match(app, /function resetPresetRoot/);
  assert.match(app, /choosePresetRoot\(\)/);
  assert.match(app, /resetPresetRoot\(\)/);
  assert.match(preload, /choosePresetRoot:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("preset-root:choose"\)/);
  assert.match(preload, /resetPresetRoot:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("preset-root:reset"\)/);
  assert.match(main, /require\("\.\/core\/preset_paths"\)/);
  assert.match(main, /preset-root:choose/);
  assert.match(main, /preset-root:reset/);
  assert.match(main, /migratePresetRoot\(paths/);
  assert.match(main, /resetPresetRoot\(paths\)/);
  assert.match(main, /const presetRoot = presetPaths\.currentRoot\(paths\)/);
  assert.match(main, /presetSize/);
});

test("面板、离线脚本和 Hub 共用 preset_settings.json", () => {
  const store = read("cep/com.dreamengine.panel/engine/store.jsx");
  const library = read("cep/com.dreamengine.panel/js/library.js");
  const renderer = read("tools/generate_plugin_presets.ps1");
  const installer = read("tools/install_dreamengine.ps1");

  assert.match(store, /preset_settings\.json/);
  assert.match(store, /presetRootFolder/);
  assert.match(library, /data\/preset_settings\.json/);
  assert.match(library, /state\.presetRoot/);
  assert.match(renderer, /preset_settings\.json/);
  assert.match(renderer, /\$presets = \[IO\.Path\]::GetFullPath\(\$presets\)/);
  assert.match(installer, /preset_settings\.json/);
});
