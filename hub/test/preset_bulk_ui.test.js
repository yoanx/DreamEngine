const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.resolve(__dirname, "../renderer/app.js"), "utf8");

test("预设卡片单击切换选中，右键选中项提供批量操作", () => {
  assert.match(app, /function togglePresetSelected/);
  assert.match(app, /function selectedPresetItems/);
  assert.match(app, /function openPresetBulkMenu/);
  assert.match(app, /删除所选/);
  assert.match(app, /收藏所选/);
  assert.match(app, /预览渲染所选/);
  assert.match(app, /openPresetContextMenu/);
  assert.match(app, /presetDeletePaths/);
  assert.match(app, /setPresetFavorites\(items, !allFavorite\)/);
  assert.match(app, /assignPresetsCategory\(items, folderCategoryId\(folder\)\)/);
  assert.match(app, /openPresetBulkDelete\(items\)/);
  assert.match(app, /if \(isPresetFavorite\(item\.path\) === favorite\) continue;/);
  assert.match(app, /state\.presetSelection\.clear\(\);[\s\S]*setPresetSelected\(item, true\)/);
});
