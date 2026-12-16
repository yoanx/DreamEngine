const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const presets = require("../core/presets");
const presetStale = require("../core/preset_stale");
const { createPaths } = require("../core/paths");

const ROOT = path.resolve(__dirname, "..", "..");

/* 真实 .ffx 是二进制，但特征串以 ASCII 明文存放；这里按同样的形态写测试夹具。 */
const TEXT_PRESET_BYTES = Buffer.from(
  "\u0000\u0001RIFX\x00\x00\x00\x00AE\x00\x00\x00\x00ADBE Text Properties\x00\x00Text Document",
  "binary",
);
const VISUAL_PRESET_BYTES = Buffer.from(
  "\u0000\u0001RIFX\x00\x00\x00\x00AE\x00\x00\x00\x00ADBE Effect Parade\x00\x00ADBE Gaussian Blur 2",
  "binary",
);

function makeEnv(prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });
  return { root, paths };
}

function writePreset(paths, name, bytes) {
  const file = path.join(paths.presets, name + ".ffx");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1), "utf8");
}

function previewItem(file, background, extra) {
  const item = {
    name: path.basename(file, ".ffx"),
    path: file,
    frames: 2,
    src: "previews/presets/demo_0000.png",
    frameSrc: "previews/presets/demo_%04d.png",
    stillSrc: "previews/presets/demo_0001.png",
    format: "png",
    plugin: true,
  };
  if (background !== undefined) item.background = background;
  return Object.assign(item, extra || {});
}

function itemAt(paths, file) {
  return presets.list(paths).items.find((item) => item.path === file);
}

/* ---------------- ① 过期条目识别 ---------------- */

test("修复前渲成 photo 舞台的文字预设被判过期：stale=true、rendered=false", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-stale-");
  const file = writePreset(paths, "TextPop", TEXT_PRESET_BYTES);
  writeJson(paths.presetPluginManifest, {
    version: 1,
    items: [previewItem(file, "photo")],
  });

  const item = itemAt(paths, file);
  assert.equal(item.stale, true);
  assert.equal(item.rendered, false);
  assert.equal(item.background, "photo");
});

test("background=text 的正常文字预设不判过期", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-stale-text-");
  const file = writePreset(paths, "TextOk", TEXT_PRESET_BYTES);
  writeJson(paths.presetPluginManifest, {
    version: 1,
    items: [previewItem(file, "text")],
  });

  const item = itemAt(paths, file);
  assert.equal(item.stale, false);
  assert.equal(item.rendered, true);
});

test("普通视觉预设即使背景不是 text 也不判过期", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-stale-visual-");
  const file = writePreset(paths, "Blur", VISUAL_PRESET_BYTES);
  writeJson(paths.presetPluginManifest, {
    version: 1,
    items: [previewItem(file, "photo")],
  });

  const item = itemAt(paths, file);
  assert.equal(item.stale, false);
  assert.equal(item.rendered, true);
});

test("索引条目没有 background 字段时不判过期", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-stale-nobg-");
  const file = writePreset(paths, "Legacy", TEXT_PRESET_BYTES);
  writeJson(paths.presetPluginManifest, {
    version: 1,
    items: [previewItem(file, undefined)],
  });

  const item = itemAt(paths, file);
  assert.equal(item.stale, false);
  assert.equal(item.rendered, true);
});

test("bundled 预设索引里的过期文字预设同样被识别，缺失时不报错", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-stale-bundled-");
  const file = writePreset(paths, "BundledText", TEXT_PRESET_BYTES);
  writeJson(paths.bundledPresetManifest, {
    version: 1,
    items: [previewItem(file, "photo", {
      src: "previews/bundled/presets/demo/preset_001_0000.webp",
      frameSrc: "previews/bundled/presets/demo/preset_001_%04d.webp",
      format: "webp-sequence",
      bundled: true,
    })],
  });

  const item = itemAt(paths, file);
  assert.equal(item.stale, true);
  assert.equal(item.rendered, false);

  /* 没有 bundled_preset_manifest.json 时也必须能正常列库 */
  const other = makeEnv("de-preset-stale-nobundle-");
  const plain = writePreset(other.paths, "Plain", VISUAL_PRESET_BYTES);
  assert.equal(itemAt(other.paths, plain).rendered, false);
});

test("重渲后的现场条目覆盖 bundled 旧条目，过期标记消失", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-stale-rerender-");
  const file = writePreset(paths, "Rerendered", TEXT_PRESET_BYTES);
  const bundledSrc = "previews/bundled/presets/demo/preset_001_0000.webp";
  writeJson(paths.bundledPresetManifest, {
    version: 1,
    items: [previewItem(file, "photo", {
      src: bundledSrc,
      frameSrc: "previews/bundled/presets/demo/preset_001_%04d.webp",
      format: "webp-sequence",
      bundled: true,
    })],
  });
  /* 修复前：bundled 旧条目生效 -> 过期 */
  assert.equal(itemAt(paths, file).stale, true);

  /* 重渲后：离线脚本写 preset_plugin_manifest，background 变成 text */
  const freshSrc = "previews/presets/demo/preset_042_0000.png";
  writeJson(paths.presetPluginManifest, {
    version: 1,
    items: [previewItem(file, "text", {
      src: freshSrc,
      frameSrc: "previews/presets/demo/preset_042_%04d.png",
      stillSrc: "previews/presets/demo/preset_042_0001.png",
    })],
  });

  const item = itemAt(paths, file);
  assert.equal(item.stale, false);
  assert.equal(item.rendered, true);
  assert.ok(item.thumb.endsWith(path.join("presets", "demo", "preset_042_0001.png")));
});

test("没有 background 的现场条目仍让 bundled 条目胜出（原有优先级不变）", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-priority-keep-");
  const file = writePreset(paths, "KeepPriority", VISUAL_PRESET_BYTES);
  const bundledSrc = "previews/bundled/presets/demo/preset_001_0000.webp";
  writeJson(paths.presetPluginManifest, {
    version: 1,
    items: [previewItem(file, undefined)],
  });
  writeJson(paths.bundledPresetManifest, {
    version: 1,
    items: [previewItem(file, "photo", {
      src: bundledSrc,
      frameSrc: "previews/bundled/presets/demo/preset_001_%04d.webp",
      format: "webp-sequence",
      bundled: true,
    })],
  });

  const index = presets.loadPreviewIndex(paths);
  assert.equal(index.get(presets.norm(file)).src, bundledSrc);
});

test("旧面板索引里的照片舞台条目不会盖掉刚重渲好的文字预览", () => {
  presetStale.clearCache();
  const { paths } = makeEnv("de-preset-stale-panel-");
  const file = writePreset(paths, "PanelLegacy", TEXT_PRESET_BYTES);
  writeJson(paths.presetManifest, {
    version: 1,
    items: [previewItem(file, "photo")],
  });
  assert.equal(itemAt(paths, file).stale, true);

  writeJson(paths.presetPluginManifest, {
    version: 1,
    items: [previewItem(file, "text")],
  });
  const item = itemAt(paths, file);
  assert.equal(item.stale, false);
  assert.equal(item.rendered, true);
});

/* ---------------- ② 渲染流程：过期目标不跳过并触发 force ---------------- */

/** 在最小 DOM/存储桩里加载 renderer/flow.js，拿到运行计划相关内部函数。 */
function loadFlow() {
  const source = fs.readFileSync(path.join(ROOT, "hub/renderer/flow.js"), "utf8");
  assert.ok(/\}\)\(\);\s*$/.test(source), "flow.js 结尾结构变化，测试注入点需要更新");
  const instrumented = source.replace(
    /\}\)\(\);\s*$/,
    "  window.__flowTest = { flow, runPlanSplit, optionsForStart };\n})();\n",
  );

  const storage = new Map();
  const noop = () => {};
  const window = { addEventListener: noop };
  const document = {
    readyState: "loading",
    addEventListener: noop,
    getElementById: () => null,
    createElement: () => ({ style: {}, appendChild: noop, addEventListener: noop }),
    addEventListener: noop,
  };
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  };
  const context = {
    window,
    document,
    localStorage,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  vm.createContext(context);
  vm.runInContext(instrumented, context, { filename: "flow.js" });
  assert.ok(window.__flowTest, "flow.js 内部钩子未注入");
  return window.__flowTest;
}

function planItem(key, status, extra) {
  return Object.assign({
    key,
    kind: "preset",
    name: key,
    status,
    presetPath: key,
    fps: 24,
    cellSize: 720,
    format: "png",
  }, extra || {});
}

test("flow：过期目标不会按已渲染跳过，并让本次运行带 force", () => {
  const internals = loadFlow();
  internals.flow.kind = "preset";
  const items = [
    planItem("/stale.ffx", "rendered", { stale: true }),
    planItem("/normal.ffx", "rendered"),
    planItem("/pending.ffx", "pending"),
  ];

  const split = internals.runPlanSplit(items);
  assert.deepEqual(Array.from(split.targets, (item) => item.key), ["/stale.ffx", "/pending.ffx"]);
  assert.deepEqual(Array.from(split.skips, (item) => item.key), ["/normal.ffx"]);

  const options = internals.optionsForStart(items);
  assert.equal(options.force, true);
  assert.deepEqual(Array.from(options.presetPaths), ["/stale.ffx", "/pending.ffx"]);
  /* force 不会把正常已渲染条目带进来一起重渲 */
  assert.ok(options.presetPaths.indexOf("/normal.ffx") < 0);
});

test("flow：没有过期目标时保持原样，不额外 force", () => {
  const internals = loadFlow();
  internals.flow.kind = "preset";
  const items = [
    planItem("/normal.ffx", "rendered"),
    planItem("/pending.ffx", "pending"),
  ];

  const options = internals.optionsForStart(items);
  assert.equal(options.force, false);
  assert.deepEqual(Array.from(options.presetPaths), ["/pending.ffx"]);
});

test("flow：只选过期条目时也会强制重渲", () => {
  const internals = loadFlow();
  internals.flow.kind = "preset";
  const items = [planItem("/stale.ffx", "rendered", { stale: true })];

  const split = internals.runPlanSplit(items);
  assert.equal(split.targets.length, 1);
  assert.equal(split.skips.length, 0);
  assert.equal(internals.optionsForStart(items).force, true);
});
