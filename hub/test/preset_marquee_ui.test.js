const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.resolve(__dirname, "../renderer/app.js"), "utf8");

test("框选默认相对拖动前选择切换命中卡片，Ctrl/Shift 追加，Esc 取消恢复原选择", () => {
  assert.match(app, /const append = event\.ctrlKey \|\| event\.shiftKey;/);
  assert.match(app, /const baseSelection = new Map\(state\.presetSelection\);/);
  assert.doesNotMatch(app, /const baseSelection = append \?/);
  assert.match(app, /state\.presetSelection = new Map\(marquee\.baseSelection\);/);
  assert.doesNotMatch(app, /marquee\.append \? new Map\(marquee\.baseSelection\) : new Map\(\)/);
  assert.match(
    app,
    /if \(marquee\.append\) \{[\s\S]*state\.presetSelection\.set\(key, path\);[\s\S]*\} else if \(marquee\.baseSelection\.has\(key\)\) \{[\s\S]*state\.presetSelection\.delete\(key\);[\s\S]*\} else \{[\s\S]*state\.presetSelection\.set\(key, path\);/,
  );
  assert.match(
    app,
    /function cancelPresetMarquee\(\)[\s\S]*state\.presetSelection = new Map\(marquee\.baseSelection\);[\s\S]*state\.presetMarquee = null;[\s\S]*updatePresetSelectionUI\(\);[\s\S]*setStatus\(/,
  );
});

test("空白处单击清空选择，拖动与 Ctrl/Shift 不误清空", () => {
  assert.match(app, /const PRESET_MARQUEE_CLICK_SLOP = 4;/);
  assert.match(
    app,
    /if \(moved < PRESET_MARQUEE_CLICK_SLOP\) \{[\s\S]*if \(marquee\.fromCard\) \{[\s\S]*state\.presetSelection = new Map\(marquee\.baseSelection\);[\s\S]*\} else if \(!marquee\.append\) \{[\s\S]*state\.presetSelection = new Map\(\);[\s\S]*finishPresetMarquee\(event\.pointerId\);/,
  );
  assert.match(app, /function clearPresetSelection\(\)/);
});

test("卡片长按进入框选：提前松开仍是普通点击，长按后拦截 click 且支持 Esc 取消", () => {
  assert.match(app, /const PRESET_MARQUEE_HOLD_MS = 400;/);
  assert.match(app, /const PRESET_MARQUEE_HOLD_SLOP = 6;/);
  assert.match(app, /presetMarqueeHold: null,/);
  assert.match(app, /presetMarqueeClickGuard: "",/);
  assert.match(app, /function cancelPresetMarqueeHold\(suppressClick\)/);
  assert.match(app, /window\.addEventListener\("pointermove", hold\.onMove, true\);/);
  assert.match(app, /window\.addEventListener\("pointerup", hold\.onEnd, true\);/);
  assert.match(app, /window\.addEventListener\("wheel", hold\.onCancel, true\);/);
  assert.match(app, /state\.presetMarqueeClickGuard = hold\.cardPath;/);
  assert.match(app, /fromCard: true,/);
  assert.match(app, /if \(state\.presetMarqueeClickGuard && state\.presetMarqueeClickGuard === item\.path\)/);
  assert.match(app, /if \(event\.key === "Escape" && state\.presetMarqueeHold\) cancelPresetMarqueeHold\(true\);/);
});

test("框选可从列表容器空白处起框，不抢占卡片、控件、分类栏与滚动条", () => {
  assert.match(app, /const surface = grid\.closest\("\.preset-layout"\) \|\| grid;/);
  assert.match(app, /surface\.addEventListener\("pointerdown"/);
  assert.match(app, /surface\.addEventListener\("pointermove"/);
  assert.match(app, /surface\.addEventListener\("pointerup"/);
  assert.match(app, /function isPresetMarqueeBlockedTarget\(target\)/);
  assert.match(app, /\.card, \.preset-sidebar, \.sidebar-resizer, \.toolbar, \.selection-bar, /);
  assert.match(app, /function pointerOnElementScrollbar\(event, element\)/);
  assert.match(app, /if \(pointerOnElementScrollbar\(event, grid\)\) return;/);
  assert.match(app, /if \(event\.pointerType === "touch"\) return;/);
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
