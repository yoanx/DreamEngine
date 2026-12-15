const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.resolve(__dirname, "../renderer/app.js"), "utf8");

test("框选取消恢复拖动前的选择，普通拖动只在命中卡片上重建", () => {
  assert.match(app, /const append = event\.ctrlKey \|\| event\.shiftKey;/);
  assert.match(app, /const baseSelection = new Map\(state\.presetSelection\);/);
  assert.doesNotMatch(app, /const baseSelection = append \?/);
  assert.match(app, /state\.presetSelection = marquee\.append \? new Map\(marquee\.baseSelection\) : new Map\(\);/);
  assert.match(
    app,
    /function cancelPresetMarquee\(\)[\s\S]*state\.presetSelection = new Map\(marquee\.baseSelection\);[\s\S]*state\.presetMarquee = null;[\s\S]*updatePresetSelectionUI\(\);[\s\S]*setStatus\(/,
  );
});

test("框选几何使用按下时的 client 坐标，不随网格位移跳动", () => {
  assert.match(app, /const startClientX = event\.clientX;/);
  assert.match(app, /const startClientY = event\.clientY;/);
  assert.match(app, /startClientX,\r?\n\s+startClientY,/);
  assert.match(
    app,
    /normalizedMarqueeRect\(\s*marquee\.startClientX,\s*marquee\.startClientY,\s*event\.clientX,\s*event\.clientY,?\s*\)/,
  );
  assert.doesNotMatch(app, /marquee\.startX \+ gridRect\.left - grid\.scrollLeft/);
  assert.doesNotMatch(app, /marquee\.startY \+ gridRect\.top - grid\.scrollTop/);
  /* 选框元素仍换算成网格内容坐标 */
  assert.match(app, /const left = viewportRect\.left - gridRect\.left \+ grid\.scrollLeft;/);
  assert.match(app, /const top = viewportRect\.top - gridRect\.top \+ grid\.scrollTop;/);
});

test("框选进行中不改选择栏显隐，结束后再刷新布局", () => {
  assert.match(app, /if \(selectionBar && !state\.presetMarquee\) selectionBar\.hidden = count === 0;/);
  assert.match(
    app,
    /function finishPresetMarquee\(pointerId\)[\s\S]*state\.presetMarquee = null;[\s\S]*updatePresetSelectionUI\(\);/,
  );
});

test("卡片图片不触发原生拖放，空文件 drop 不报错", () => {
  assert.match(app, /img\.draggable = false;/);
  assert.match(app, /async function addDroppedPresets\(files\) \{\r?\n  if \(!files \|\| !files\.length\) return;/);
  assert.match(app, /const files = \[\.\.\.\(event\.dataTransfer\?\.files \|\| \[\]\)\];/);
  assert.match(app, /if \(!files\.length\) return;\r?\n    await addDroppedPresets\(files\);/);
});
