#!/usr/bin/env node
/* ============================================================
 * test-presets.mjs —— M3 预设库的静态回归
 *
 * 预设库最要紧的不是「能不能扫到文件」，而是**应用预设不能把用户的工程弄脏**：
 * T0.4 实测结论——applyPreset 对图层类型不匹配时静默无效，没有选中层时
 * 会自己新建图层。所以安全措施（清空选区、只选目标层、调用后比对、
 * 按类型顺序重试、remove() 删掉自动新建的图层）必须一直在。
 *
 * 用法：node tools/test-presets.mjs
 * ============================================================ */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import vm from "node:vm";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

/** 只看代码行：注释里常会提到被禁用的写法（说明「不要用它」） */
function codeOf(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\/\/.*$/, "").replace(/^\s*\*.*$/, ""))
    .join("\n");
}

/* presets.jsx 顶层只是定义函数，不碰 app/File/Folder，可以直接在 vm 里加载 */
function loadPresets() {
  const ctx = vm.createContext({});
  vm.runInContext(read("cep/com.dreamengine.panel/engine/presets.jsx"), ctx);
  return ctx.AEV_Presets;
}

/* preset_preview.jsx 顶层同样只定义函数；presetInfo 只读 File，
   用内存里的 .ffx 二进制片段即可验证识别逻辑，不需要 AE。 */
function loadPresetPreview(files) {
  const contents = files || {};
  class FileMock {
    constructor(path) {
      this.fsName = String(path || "").replace(/\\/g, "/");
      this.name = this.fsName.split("/").pop();
      this.exists = Object.prototype.hasOwnProperty.call(contents, this.fsName);
      this.encoding = "";
    }
    open() { return this.exists; }
    read() { return this.exists ? contents[this.fsName] : ""; }
    close() {}
  }
  const ctx = vm.createContext({ File: FileMock });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"), ctx);
  return ctx.AEV_PresetPreview;
}

/* keyRange 只读 numProperties/property/numKeys/keyTime/matchName，可用纯对象模拟。 */
function mockKeyProp(matchName, times, children) {
  const props = children || [];
  return {
    matchName,
    numKeys: (times || []).length,
    keyTime(i) { return times[i - 1]; },
    numProperties: props.length,
    property(i) { return props[i - 1]; },
  };
}
function mockLayer(props) {
  return {
    numProperties: props.length,
    property(i) { return props[i - 1]; },
  };
}
function mockComp(layers) {
  return {
    numLayers: layers.length,
    layer(i) { return layers[i - 1]; },
  };
}

test(".ffx 判定只看后缀", () => {
  const p = loadPresets();
  assert.equal(p.isPresetFile("夜视.ffx"), true);
  assert.equal(p.isPresetFile("Night Vision.FFX"), true);
  assert.equal(p.isPresetFile("工程.aep"), false);
  assert.equal(p.isPresetFile("ffx"), false);
});

test("预设分类取所在目录名", () => {
  const p = loadPresets();
  assert.equal(p.categoryOf("C:/Presets/Text/3D Text/夜视.ffx"), "3D Text");
  assert.equal(p.categoryOf("C:\\Presets\\Image - Special Effects\\夜视.ffx"), "Image - Special Effects");
});

test("AE 面板预设库合并 Hub 的外部 AE 预设索引", () => {
  const root = "C:/Docs/DreamEngine/presets";
  const nested = root + "/Nested";
  const external = "C:/Program Files/Adobe/After Effects/Presets/Text/ext.ffx";
  const catalogText = JSON.stringify({
    version: 1,
    items: [{
      path: external,
      name: "ext",
      source: "Text",
      sourceKind: "install",
    }],
  });

  class FileMock {
    constructor(path) {
      this.fsName = String(path || "").replace(/\\/g, "/");
      this.name = this.fsName.split("/").pop();
      this.exists = true;
    }
    open() { return true; }
    read() { return catalogText; }
    close() {}
  }
  class FolderMock {
    constructor(path) {
      this.fsName = String(path || "").replace(/\\/g, "/");
      this.exists = true;
    }
    create() { return true; }
    getFiles() {
      if (this.fsName === root) {
        return [new FileMock(root + "/a.ffx"), new FolderMock(nested)];
      }
      if (this.fsName === nested) return [new FileMock(nested + "/b.ffx")];
      return [];
    }
  }
  FolderMock.myDocuments = { fsName: "C:/Docs" };

  const ctx = vm.createContext({
    File: FileMock,
    Folder: FolderMock,
    AEV_Store: {
      folderAt() { return new FolderMock(root); },
    },
  });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/presets.jsx"), ctx);
  const data = JSON.parse(ctx.AEV_Presets.libraryJson());
  assert.equal(data.status, "ok");
  assert.equal(data.count, 3);
  assert.equal(data.externalCount, 1);
  assert.equal(data.items.filter((item) => item.external).length, 1);
  assert.equal(data.items.some((item) => item.path === external), true);
  assert.equal(data.items.some((item) => item.name === "b"), true);
});

test("AE 面板忽略另一版本的内置和 Adobe 用户预设，保留 DreamEngine 共享库", () => {
  const home = "D:/Adobe/AE 2021/Support Files";
  const other = "D:/Adobe/AE 2026/Support Files";
  const doc = {
    aeExe: other + "/AfterFX.exe",
    items: [
      { path: other + "/Presets/Text/new.ffx", sourceKind: "install", source: "Text" },
      { path: "D:/User Presets/mine.ffx", sourceKind: "user", source: "用户预设" },
    ],
  };
  class Folder {
    constructor(path) { this.fsName = path; this.exists = true; }
    getFiles() {
      if (this.fsName === "D:/Docs/DreamEngine/presets") return [new File(this.fsName + "/共享.ffx")];
      if (this.fsName === "D:/Docs/Adobe/After Effects 2021/User Presets") return [new File(this.fsName + "/用户.ffx")];
      if (this.fsName === other + "/Presets") return [new File(doc.items[0].path)];
      if (this.fsName === home + "/Presets") return [new Folder(this.fsName + "/Text")];
      if (this.fsName === home + "/Presets/Text") return [new File(this.fsName + "/旧版.ffx")];
      return [];
    }
  }
  class File {
    constructor(path) {
      this.fsName = path;
      this.name = path.split("/").pop();
      this.parent = new Folder(path.slice(0, path.lastIndexOf("/")));
      this.exists = true;
    }
    open() { return true; }
    read() { return JSON.stringify(doc); }
    close() {}
  }
  Folder.appPackage = new Folder(home);
  Folder.myDocuments = new Folder("D:/Docs");
  const ctx = vm.createContext({ File, Folder });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/presets.jsx"), ctx);
  const list = () => JSON.parse(ctx.AEV_Presets.libraryJson()).items;
  const items = list();
  assert.deepEqual(items.map(x => x.path), [
    "D:/Docs/DreamEngine/presets/共享.ffx",
    home + "/Presets/Text/旧版.ffx",
    "D:/Docs/Adobe/After Effects 2021/User Presets/用户.ffx",
  ]);
  assert.equal(items[1].source, "Text");
  assert.deepEqual(items.map(x => x.sourceKind), ["library", "install", "user"]);
  Folder.appPackage = new Folder(other);
  assert.deepEqual(list().map(x => x.path), [items[0].path, doc.items[0].path]);
});

test("文字动画器、变换关键帧和效果都只向选中层应用一次，保留 AE 异常详情", () => {
  let calls = 0, animators = 0, keys = 0, effects = 0;
  const layer = {
    name: "Title\u0003text",
    property(key) {
      if (key === "ADBE Effect Parade") return { numProperties: effects, property: () => null };
      if (key === "ADBE Text Properties") return { property: () => ({ numProperties: animators }) };
      if (key === "ADBE Transform Group") return { numProperties: 1, property: () => ({ numKeys: keys }) };
    },
    applyPreset(file) {
      calls++;
      if (file.path === "text") animators++;
      if (file.path === "transform") keys++;
      if (file.path === "fill") effects++;
      if (file.path === "newer") throw {
        valueOf() { throw new Error("AE 2021 不能隐式拼接 Error"); },
        toString() { return "预设来自较新版本"; },
      };
    },
  };
  const comp = { name: "Example", numLayers: 1, layer: () => layer };
  const ctx = vm.createContext({
    app: { project: { activeItem: comp, items: { 1: { ...comp, numLayers: 0 }, length: 1 } } },
    File: class { constructor(path) { this.path = path; this.exists = path !== "missing"; } },
  });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/presets.jsx"), ctx);
  const apply = name => JSON.parse(ctx.AEV_Presets.applyJson(comp.name, name, 1));
  for (const name of ["text", "transform", "fill"]) {
    const res = apply(name);
    assert.equal(res.status, "ok");
    assert.equal(res.best.kind, layer.name);
  }
  assert.equal(calls, 3);
  assert.equal(apply("newer").detail, "预设来自较新版本");
  assert.equal(apply("missing").reason, "no_preset");
  assert.equal(apply("nothing").status, "no_effect");
  layer.locked = true;
  assert.equal(apply("text").reason, "layer_locked");
  comp.numLayers = 0;
  assert.equal(apply("text").reason, "no_layer");
});

test("自动新建的图层插在最上方时，不会误删原图层", () => {
  const layers = [];
  const target = {
    name: "Original",
    get index() { return layers.indexOf(this) + 1; },
    property: () => null,
    remove() { layers.splice(layers.indexOf(this), 1); },
    applyPreset() { layers.unshift({ remove: this.remove }); },
  };
  layers.push(target);
  const comp = { name: "test", get numLayers() { return layers.length; }, layer: i => layers[i - 1] };
  const ctx = vm.createContext({
    app: { project: { activeItem: comp } },
    File: class { constructor() { this.exists = true; } },
  });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/presets.jsx"), ctx);
  assert.equal(JSON.parse(ctx.AEV_Presets.applyJson(comp.name, "x.ffx", 1)).status, "no_effect");
  assert.deepEqual(layers, [target]);
});

test("切换 AE 版本时保留另一版本仍存在的内置预设收藏", () => {
  const path = "d:/ae2026/support files/presets/text/one.ffx";
  const ctx = vm.createContext({
    AEV_Store: {
      readTextState: () => ({ ok: true, text: JSON.stringify({ favorites: { [path]: true, "d:/gone.ffx": true } }) }),
      writeText: () => "OK:/preset_categories.json",
    },
    File: class { constructor(name) { this.exists = name === path; } },
  });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/preset_categories.jsx"), ctx);
  const doc = JSON.parse(ctx.AEV_PresetCategories.pruneFavoritesJson("[]"));
  assert.deepEqual(doc.favorites, { [path]: true });
});

test("面板展示预设错误详情、桥接错误或明确的图层提示", () => {
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const context = vm.createContext({});
  vm.runInContext(read("cep/com.dreamengine.panel/js/i18n.js"), context);
  context.L = key => context.AEV_t(key, "zh");
  vm.runInContext(lib.slice(lib.indexOf("function presetFailure("), lib.indexOf("function applyPresetWithPath(")), context);
  const fail = context.presetFailure;
  assert.equal(fail({ detail: "AE 异常", reason: "apply_failed" }), "AE 异常");
  assert.equal(fail({ reason: "ERR:engine_load:example" }), "engine_load:example");
  assert.match(fail({ reason: "no_layer" }), /添加图层/);
  assert.match(fail({ status: "no_effect" }), /未检测到变化/);
  assert.match(fail({ reason: "bad_json" }), /AE 未返回/);
});

test("AE 面板按 Hub 的 AE 来源分类外部预设", () => {
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  assert.match(lib, /aeCounts/);
  assert.match(lib, /state\.presetCategory\.indexOf\("ae:"\)/);
  assert.match(lib, /AE 预设分类/);
  assert.match(lib, /sidebar-group-title/);
  assert.match(lib, /item\.external/);
  assert.match(css, /\.sidebar-group-title\s*\{/);
});

test("面板只在载入时刷新，不轮询外部文件变化", () => {
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const bridge = read("cep/com.dreamengine.panel/js/bridge.js");
  assert.doesNotMatch(lib, /watchStamp|pollWatch|reloadFromDisk|startWatch|WATCH_INTERVAL/);
  assert.doesNotMatch(lib, /if \(view === "presets"\) loadPresetLibrary/);
  assert.match(lib, /loadPresetIndex\(renderPresetList\)/);
  assert.doesNotMatch(bridge, /watchStamp/);
});

test("卡片悬停延迟播放，滚轮时暂停预览并保留轻量 3D 倾斜", () => {
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const html = read("cep/com.dreamengine.panel/index.html");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  assert.match(lib, /document\.addEventListener\("wheel", suppressPreviewPlayback/);
  assert.match(lib, /setTimeout\(function \(\) \{[\s\S]*?play\(\);[\s\S]*?\}, 220\)/);
  assert.match(html, /card_tilt\.js/);
  assert.match(css, /perspective\(900px\)/);
  assert.match(css, /rotateX\(var\(--tilt-x\)\)/);
  assert.doesNotMatch(css, /filter:\s*brightness\(1\.08\)/);
  assert.doesNotMatch(css, /card-stars|星点/);
});

test("长卡片列表使用离屏懒挂载", () => {
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  assert.match(lib, /function renderLazyCards\(/);
  assert.match(lib, /IntersectionObserver/);
  assert.match(css, /\.card-slot\s*\{/);
});

test("切页或重绘时取消等待中的预览，旧卡片离开不打断新预览", () => {
  const pending = new Set();
  const ctx = vm.createContext({
    document: new EventTarget(),
    setTimeout(fn) { pending.add(fn); return fn; },
    clearTimeout(fn) { pending.delete(fn); },
  });
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  vm.runInContext(lib.replace("refresh: refresh,", "bindHoverPreview, stopAllPreviewPlayback, refresh: refresh,"), ctx);
  const { bindHoverPreview, stopAllPreviewPlayback } = ctx.AEV_Library;
  const first = new EventTarget();
  const second = new EventTarget();
  const calls = [];
  bindHoverPreview(first, () => calls.push("play1"), () => calls.push("stop1"));
  bindHoverPreview(second, () => calls.push("play2"), () => calls.push("stop2"));
  first.dispatchEvent(new Event("mouseenter"));
  assert.equal(pending.size, 1);
  stopAllPreviewPlayback();
  assert.equal(pending.size, 0);
  second.dispatchEvent(new Event("mouseenter"));
  first.dispatchEvent(new Event("mouseleave"));
  for (const fn of pending) fn();
  second.dispatchEvent(new Event("mouseleave"));
  assert.deepEqual(calls, ["stop1", "play2", "stop2"]);
});

test("应用预设的安全措施一个都不能少", () => {
  const src = read("cep/com.dreamengine.panel/engine/presets.jsx");
  // 注释里会提到这些被禁用的写法（例如说明「不要用 app.applyPreset」），
  // 所以断言只看代码行。
  const code = codeOf(src);
  // 选层用 layer.selected，不能给 comp.selectedLayers 赋值（AE 2021 上会崩 AE）
  assert.match(code, /target\.selected = true/);
  assert.doesNotMatch(code, /comp\.selectedLayers = \[/);
  // 用图层方法应用预设，不能用 app.applyPreset（AE 2021 上会崩 AE）
  assert.match(code, /best\.layer\.applyPreset\(file\)/);
  assert.doesNotMatch(code, /app\.applyPreset\(/);
  // 试探要能回滚：只保留效果最多的那一层
  assert.match(code, /function rollback\(/);
  assert.match(code, /rollback\(comp, target, before, after\)/);
  // 按类型顺序重试：纯色 → 文本 → 素材 → 调整层
  assert.match(src, /LAYER_ORDER = \["solid", "text", "footage", "adjustment"\]/);
  // 调用后要比对效果数与关键帧数，才知道有没有真的生效
  assert.match(code, /addedEffects/);
  assert.match(code, /addedKeys/);
  // 自动新建的图层用 remove() 删掉（不依赖撤销）
  assert.match(code, /comp\.layer\(i\)\.remove\(\)/);
  // 没有选中层时预设会自己建层，所以必须先记录调用前的图层数
  assert.match(code, /before = snapshot\(comp\)/);
});

test("不能依赖 AE 的几个不稳定 API", () => {
  const src = read("cep/com.dreamengine.panel/engine/presets.jsx");
  const code = codeOf(src);
  // app.path 在 AE 2021 是 undefined（所以预设目录靠扫 Program Files 找到，
  // app.path 只能当兜底）；typeName 是本地化的；getItemByName 会崩 AE
  assert.match(code, /Support Files\/Presets/);
  assert.doesNotMatch(code, /typeName\) === "Composition"/);
  assert.doesNotMatch(code, /items\.getItemByName/);
  // 合成判定改成看有没有 numLayers
  assert.match(code, /item\.numLayers/);
  // 目录名可能是 URL 编码形式，比较时要能解码
  assert.match(code, /decodeURI/);
});

test("预设目录扫描必须递归（单层 getFiles('*.ffx') 在 AE 上返回 0）", () => {
  const src = read("cep/com.dreamengine.panel/engine/presets.jsx");
  assert.match(src, /entry instanceof Folder/);
  assert.match(src, /collect\(entry, depth \+ 1, out, external\)/);
});

test("依赖检查用 catalog 的 hasEffect，不重新解析整份 JSON", () => {
  const presets = read("cep/com.dreamengine.panel/engine/presets.jsx");
  const code = codeOf(presets);
  assert.match(presets, /AEV_Catalog\.hasEffect/);
  assert.doesNotMatch(code, /eval\([^)]*(catalog|dependencies)/i);
});

test("catalog 的会话缓存：只枚举一次 app.effects", () => {
  let enumerations = 0;
  const ctx = vm.createContext({
    app: {
      version: "18.4.1",
      get effects() {
        enumerations++;
        return [
          { matchName: "ADBE Glo2", displayName: "发光", category: "风格化" },
          { matchName: "BCC Glow", displayName: "BCC Glow", category: "BCC Lights" }
        ];
      }
    },
    PropertyValueType: { COLOR: 6419, CHECKBOX: 6414, OneD: 6417, TWO_D: 6418 }
  });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/catalog.jsx"), ctx);
  const catalog = ctx.AEV_Catalog;
  const first = catalog.getCatalogJson(false);
  const second = catalog.getCatalogJson(false);
  assert.equal(first, second, "两次取值应完全一致");
  assert.equal(enumerations, 1, "app.effects 只应枚举一次（缓存生效）");
  assert.equal(catalog.hasEffect("ADBE Glo2"), true);
  assert.equal(catalog.hasEffect("S_Glow"), false);
  const forced = catalog.getCatalogJson(true);
  assert.equal(forced, first, "同样的数据，JSON 应一致");
  assert.equal(enumerations, 2, "force=true 应重新枚举");
});

test("引擎模块列表包含 presets（面板要能调到它）", () => {
  const bridge = read("cep/com.dreamengine.panel/js/bridge.js");
  assert.match(bridge, /engine\/presets\.jsx/);
  // catalog 必须在 presets 之前：presets 的依赖检查要用 catalog.hasEffect
  const catalogAt = bridge.indexOf("engine/catalog.jsx");
  const presetsAt = bridge.indexOf("engine/presets.jsx");
  assert.ok(catalogAt > 0 && presetsAt > catalogAt, "加载顺序：catalog 先于 presets");
});

test("选择外部 AE 预设时不被空的用户预设库拦截", () => {
  const ps1 = read("tools/generate_plugin_presets.ps1");
  assert.match(
    ps1,
    /if \(-not \(Test-Path \$presets\) -and -not \$PresetList -and -not \$OnlyPreset\)/,
  );
});

test("单独渲染外部 AE 预设时只取指定路径，Force 不会被旧账本挡住", () => {
  const ps1 = read("tools/generate_plugin_presets.ps1");
  assert.match(ps1, /\$all = if \(\$OnlyPreset\) \{ @\(\$OnlyPreset\) \}/);
  assert.match(ps1, /-not \$Force -and \$complete\.ContainsKey\(\$OnlyPreset\)/);
});
test("AE 只读取预设库，添加预设由 Hub 负责", () => {
  const src = read("cep/com.dreamengine.panel/engine/presets.jsx");
  const code = codeOf(src);
  assert.match(code, /function libraryJson\(/);
  assert.doesNotMatch(code, /function pickJson\(/);
  assert.doesNotMatch(code, /File\.openDialog\(/);
  assert.doesNotMatch(code, /function importOneJson\(/);
  assert.doesNotMatch(code, /src\.copy\(target\)/);
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  assert.doesNotMatch(lib, /scanJson\(/);
  assert.doesNotMatch(lib, /defaultRootJson\(/);
  assert.match(lib, /AEV_Presets\.libraryJson\(\)/);
  assert.doesNotMatch(lib, /AEV_Presets\.pickJson\(\)/);
  assert.doesNotMatch(lib, /AEV_Presets\.importOneJson\(/);
});

test("预设页右上角可通过 AE 启动 DreamEngine Hub", () => {
  const html = read("cep/com.dreamengine.panel/index.html");
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const bridge = read("cep/com.dreamengine.panel/js/bridge.js");
  const hub = read("hub/main.js");
  const nsis = read("hub/build/installer.nsh");

  assert.match(html, /id="btnOpenHub"/);
  assert.match(lib, /Bridge\.openHub\(/);
  assert.match(bridge, /hub-path\.txt/);
  assert.match(bridge, /Start Menu\/Programs\/DreamEngine Hub\.lnk/);
  assert.match(bridge, /hub\/dist\/win-unpacked\/DreamEngine Hub\.exe/);
  assert.match(bridge, /file\.execute\(\)/);
  assert.match(hub, /rememberHubPath\(paths\)/);
  assert.match(nsis, /hub-path\.txt/);

  // 真正跑一遍 Bridge 生成的 ExtendScript：路径标记应被读取并执行。
  let jsx = "";
  const browser = vm.createContext({
    window: {
      __adobe_cep__: {
        evalScript(source, callback) {
          jsx = source;
          callback("captured");
        },
      },
    },
  });
  vm.runInContext(bridge, browser);
  browser.Bridge.openHub(() => {});

  const launched = [];
  function FileMock(path) {
    this.path = String(path);
    this.fsName = String(path);
    this.exists = true;
  }
  FileMock.prototype.open = () => true;
  FileMock.prototype.read = () => "C:/Apps/DreamEngine Hub.exe\r\n";
  FileMock.prototype.close = () => {};
  FileMock.prototype.execute = function execute() {
    launched.push(this.fsName);
    return true;
  };
  function FolderMock(path) {
    this.path = String(path);
    this.fsName = String(path);
  }
  FolderMock.prototype.getFiles = () => [];
  FolderMock.myDocuments = { fsName: "C:/Users/test/Documents" };
  FolderMock.userData = { fsName: "C:/Users/test/AppData/Roaming" };
  FolderMock.desktop = { fsName: "C:/Users/test/Desktop" };

  const extendScript = vm.createContext({
    File: FileMock,
    Folder: FolderMock,
    $: { getenv: () => "" },
  });
  const result = vm.runInContext(jsx, extendScript);
  assert.match(result, /^OK:C:\/Apps\/DreamEngine Hub\.exe$/);
  assert.deepEqual(launched, ["C:/Apps/DreamEngine Hub.exe"]);
});

test("AE 面板没有添加预设入口、拖放入库和底部提示", () => {
  const html = read("cep/com.dreamengine.panel/index.html");
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const code = codeOf(lib);
  assert.doesNotMatch(html, /id="btnPresetAdd"/);
  assert.doesNotMatch(html, /id="presetFileInput"/);
  assert.doesNotMatch(html, /id="presetHint"/);
  assert.doesNotMatch(html, /id="presetSummary"/);
  assert.doesNotMatch(code, /function addPresets\(/);
  assert.doesNotMatch(code, /function importPresetPaths\(/);
  assert.doesNotMatch(code, /function onPresetDrop\(/);
  assert.doesNotMatch(code, /addEventListener\("drop", onPresetDrop\)/);
});

test("AE 预设删除只允许操作预设库内的 .ffx", () => {
  const root = "C:/Docs/DreamEngine/presets";
  const files = new Set([
    "c:/docs/dreamengine/presets/inside.ffx",
    "c:/docs/outside.ffx",
    "c:/docs/dreamengine/presets/notes.txt"
  ]);
  const removed = [];
  class FileMock {
    constructor(path) {
      this.fsName = String(path || "").replace(/\\/g, "/");
      this.name = this.fsName.split("/").pop();
      this.exists = files.has(this.fsName.toLowerCase());
    }
    remove() {
      this.exists = false;
      removed.push(this.fsName);
      return true;
    }
  }
  const ctx = vm.createContext({
    File: FileMock,
    Folder: function Folder(path) { this.fsName = String(path || ""); },
    AEV_Store: {
      folderAt() {
        return { exists: true, fsName: root, create() { return true; } };
      }
    }
  });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/presets.jsx"), ctx);
  const p = ctx.AEV_Presets;
  assert.equal(JSON.parse(p.deleteJson("C:\\Docs\\DreamEngine\\presets\\inside.ffx")).status, "ok");
  assert.deepEqual(removed, ["C:/Docs/DreamEngine/presets/inside.ffx"]);
  assert.match(p.deleteJson("C:/Docs/outside.ffx"), /"reason":"outside_library"/);
  assert.match(p.deleteJson("C:/Docs/DreamEngine/presets/notes.txt"), /"reason":"not_ffx"/);

  const html = read("cep/com.dreamengine.panel/index.html");
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  assert.match(html, /id="presetDeleteDialog"/);
  assert.match(html, /id="presetDeleteConfirm"/);
  assert.doesNotMatch(lib, /presetHold|startPresetHold|cancelPresetHold/);
  assert.match(lib, /AEV_Presets\.deleteJson\(/);
  assert.match(css, /\.preset-delete-dialog\s*\{[^}]*position:\s*fixed/s);
});

test("预设通过双击应用且不会重复触发", () => {
  const lib = codeOf(read("cep/com.dreamengine.panel/js/library.js"));
  assert.match(lib, /addEventListener\("dblclick"/);
  assert.match(lib, /event\.preventDefault\(\);/);
  const clickAt = lib.indexOf('button.addEventListener("click"');
  const dblclickAt = lib.indexOf('button.addEventListener("dblclick"', clickAt);
  assert.ok(clickAt >= 0 && dblclickAt > clickAt);
  assert.doesNotMatch(lib.slice(clickAt, dblclickAt), /applyPreset\(item\)/);
});

/* ---------- 预设预览生成（静态 / 关键帧区间 / 用户背景） ---------- */

test("AE 面板不再加载或调用预设预览生成引擎", () => {
  const bridge = read("cep/com.dreamengine.panel/js/bridge.js");
  assert.doesNotMatch(bridge, /engine\/preset_preview\.jsx/);
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  assert.doesNotMatch(lib, /AEV_PresetPreview\.renderJson\(/);
  assert.doesNotMatch(lib, /AEV_PresetPreview\.backgroundsJson\(/);
});

test("预设帧率上限按用户选择的 fps 与 6 秒区间计算", () => {
  const ctx = vm.createContext({});
  vm.runInContext(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"), ctx);
  assert.equal(ctx.AEV_PresetPreview.frameLimit(12), 72);
  assert.equal(ctx.AEV_PresetPreview.frameLimit(24), 144);
  assert.equal(ctx.AEV_PresetPreview.frameLimit(30), 180);
  assert.equal(ctx.AEV_PresetPreview.frameLimit(60), 360);
});

test("静态预设出 1 帧；动态预设按所选 fps 渲染并保留真实时长", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  // 关键帧范围靠遍历属性树读 numKeys / keyTime，不读参数值（读值会崩 AE）
  assert.match(src, /function walkKeys\(/);
  assert.match(src, /p\.numKeys/);
  assert.match(src, /p\.keyTime\(1\)/);
  assert.doesNotMatch(src, /\.maxValue/);
  // 无关键帧 → 静态 1 帧
  assert.match(src, /var keyAnimated = range\.keys > 0/);
  assert.match(src, /var span = 1 \/ fps/);
  assert.match(src, /var DEFAULT_FPS = 24/);
  assert.match(src, /var fps = Math\.max\(1, Number\(opts\.fps\) \|\| DEFAULT_FPS\)/);
  // 有关键帧 → 渲染整个区间（timeSpanStart / Duration），最多保留 6 秒对应帧数
  assert.match(src, /queueItem\.timeSpanStart = renderStart/);
  assert.match(src, /queueItem\.timeSpanDuration = span/);
  assert.match(src, /Math\.min\(frameLimit\(fps\), rawFiles\.length\)/);
  assert.match(src, /var wanted = animated \?/);
  assert.match(src, /\["duration", String\(Math\.round\(span \* 1000\) \/ 1000\)\]/);
  assert.match(src, /\["fps", String\(fps\)\]/);
  // comp 时长必须覆盖到最后一个关键帧
  assert.match(src, /comp\.duration = Math\.max/);
  // 模板队列第一次渲染偶尔返回 no_frames；必须重建队列项重试一次
  assert.match(src, /no_frames/);
  assert.match(src, /retried/);
  assert.match(src, /clearKeptFrames\(\)/);
  assert.match(src, /targetQueueItem\.duplicate\(\)/);


  const lib = codeOf(read("cep/com.dreamengine.panel/js/library.js"));
  assert.match(lib, /var durationSeconds = Number\(preview\.duration\) \|\| 0/);
  assert.match(lib, /var frameDelay = durationSeconds > 0/);
  assert.match(lib, /\}, frameDelay\)/);

  const runner = read("tools/run_plugin_preset_preview.jsx");
  const ps = read("tools/generate_plugin_presets.ps1");
  const nodeDriver = read("tools/run_plugin_preset_batches.mjs");
  assert.match(runner, /ENTRY_HEADER = .*duration\\tfps/);
  assert.match(runner, /String\(data\.duration \|\| 0\)/);
  assert.match(runner, /cellSize\\tfolder/);
  assert.match(runner, /folder: presetFolder/);
  assert.match(ps, /previews\/presets\/.*presetFolder/);
  assert.match(runner, /String\(data\.fps \|\| 0\)/);
  assert.match(runner, /done\[ep\[1\]\] = true/);
  assert.match(ps, /duration = \$duration/);
  assert.match(ps, /fps = \$fps/);
  assert.match(ps, /\$byPath = @\{\}/);
  assert.match(ps, /\$done\[\$r\[1\]\] = \$true/);
  assert.match(nodeDriver, /duration > 0 && fps >= 6/);
  assert.match(nodeDriver, /const byPath = new Map\(\)/);
});
test("文字预设按 1920x1080 舞台应用后重新居中，并识别表达式预设", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  // AE 自带文字预设按 1920x1080 画布设计；直接落到 360/720 方画布会把路径和位移动出画面。
  assert.match(src, /var TEXT_STAGE_WIDTH = 1920/);
  assert.match(src, /var TEXT_STAGE_HEIGHT = 1080/);
  assert.match(src, /function recenterTextLayer\(/);
  assert.match(src, /recenterTextLayer\(/);
  assert.match(src, /size \/ TEXT_STAGE_HEIGHT \* 100/);
  // applyPreset 会替换示例文字；必须在应用后按最终文本重新测边界，不能只按应用前居中。
  assert.match(src, /sourceRectAtTime/);
  // 三个 Expressions 预设只写表达式，不新增效果/关键帧/动画器；快照必须单独统计表达式。
  assert.match(src, /expressionEnabled/);
  assert.match(src, /after\.expressions > before\.expressions/);
  assert.match(src, /var EXPRESSION_SPAN_SECONDS = 3/);
  assert.match(src, /var animated = keyAnimated \|\| expressionAnimated/);
  // 非 Text 分类需要按类别换舞台，不能全部套文字或单图层。
  assert.match(src, /function presetCategory/);
  assert.match(src, /function addShapeStage/);
  assert.match(src, /function addTransitionStage/);
  assert.match(src, /function addCreativeStage/);
  assert.match(src, /lower === "image - creative"/);
  assert.match(src, /function addWaveformStage/);
  assert.match(src, /stageKind === "audio"/);
  assert.match(src, /expressionCount > 0/);
});

test("文字预设按 .ffx 内容识别，放在 User Presets 或任意分类都能走文字舞台", () => {
  // 真实 .ffx 里属性树名是 ASCII 明文：带效果的文字预设同时含
  // ADBE Effect Parade 与 ADBE Text Properties/Animators。
  const textWithFx = "RIFX FaFXhead ADBE Effect Parade ADBE Gaussian Blur " +
    "ADBE Text Properties ADBE Text Animators ADBE Text Selector";
  const textOnly = "RIFX FaFXhead ADBE Text Properties ADBE Text Animators";
  const visualFx = "RIFX FaFXhead ADBE Effect Parade ADBE Gaussian Blur ADBE Transform Group";
  const userRoot = "C:/Users/me/Documents/Adobe/After Effects 2026/User Presets";
  const installRoot = "C:/Program Files/Adobe/Adobe After Effects 2026/Support Files/Presets";
  const libraryRoot = "C:/Users/me/Documents/DreamEngine/presets";
  const files = {
    [userRoot + "/发光文字.ffx"]: textWithFx,
    [userRoot + "/文字/流光.ffx"]: textWithFx,
    [installRoot + "/Legacy/声纳.ffx"]: textWithFx,
    [libraryRoot + "/下载的文字包/文字/闪烁.ffx"]: textWithFx,
    [libraryRoot + "/文字/纯文字.ffx"]: textOnly,
    [libraryRoot + "/我的效果/模糊.ffx"]: visualFx,
    [libraryRoot + "/Shapes/圆形.ffx"]: "RIFX ADBE Root Vectors Group ADBE Vector Shape",
    [installRoot + "/Shapes/变形.ffx"]: "RIFX ADBE Root Vectors Group ADBE Vector Filter - Trim",
    [installRoot + "/Adobe Express/Out/旋出.ffx"]: "RIFX thisLayer.outPoint - duration",
    [userRoot + "/普通动画.ffx"]: "RIFX thisLayer.outPoint - duration",
  };
  const pp = loadPresetPreview(files);

  // 带效果的文字预设：旧逻辑 textOnly=false 且分类不是 text，会被当成视觉预设
  // 落到默认图片上，只加上效果、文字动画被静默丢弃 —— 预览全是同一张图。
  const userText = pp.presetInfo(userRoot + "/发光文字.ffx");
  assert.equal(userText.hasText, true);
  assert.equal(userText.hasEffects, true);
  assert.equal(userText.textOnly, false);
  assert.equal(userText.stageKind, "text");

  const nestedUserText = pp.presetInfo(userRoot + "/文字/流光.ffx");
  assert.equal(nestedUserText.category, "文字");
  assert.equal(nestedUserText.stageKind, "text");

  // AE 安装目录 Legacy 里带效果的文字预设
  const legacy = pp.presetInfo(installRoot + "/Legacy/声纳.ffx");
  assert.equal(legacy.stageKind, "text");

  // DreamEngine 预设库任意分类（不叫 text）里的文字预设
  const downloaded = pp.presetInfo(libraryRoot + "/下载的文字包/文字/闪烁.ffx");
  assert.equal(downloaded.stageKind, "text");

  // 纯文字预设仍标记 textOnly，用于只搭纯色底
  const pure = pp.presetInfo(libraryRoot + "/文字/纯文字.ffx");
  assert.equal(pure.textOnly, true);
  assert.equal(pure.stageKind, "text");

  // 真正的视觉预设不能被硬套文字舞台
  const visual = pp.presetInfo(libraryRoot + "/我的效果/模糊.ffx");
  assert.equal(visual.hasText, false);
  assert.equal(visual.stageKind, "visual");
  const shape = pp.presetInfo(libraryRoot + "/Shapes/圆形.ffx");
  assert.equal(shape.stageKind, "shape");
  assert.equal(shape.hasVectorShapes, true);
  assert.equal(pp.presetInfo(installRoot + "/Shapes/变形.ffx").hasVectorShapes, false);
  assert.equal(pp.presetInfo(installRoot + "/Adobe Express/Out/旋出.ffx").usesLayerOutPoint, true);
  assert.equal(pp.presetInfo(userRoot + "/普通动画.ffx").usesLayerOutPoint, false);

  // 读不到文件时保持旧的分类兜底
  const missing = pp.presetInfo(libraryRoot + "/不存在.ffx");
  assert.equal(missing.known, false);
  assert.equal(missing.stageKind, "visual");

  assert.equal(pp.presetStageKind("", false, "C:/x/y.ffx", true), "text");
  assert.equal(pp.presetStageKind("Text", false, "C:/x/y.ffx", false), "text");
  assert.equal(pp.presetStageKind("文字", false, "C:/x/y.ffx", false), "text");
  assert.equal(pp.presetStageKind("Sound Effects", false, "C:/x/y.ffx", false), "audio");
  assert.equal(pp.presetStageKind("Transitions - Wipes", false, "C:/x/y.ffx", false), "transition");
});

test("路径分类同时认 Presets / User Presets / 预设库 presets 根目录", () => {
  const pp = loadPresetPreview({});
  assert.equal(pp.presetCategory("C:/Program Files/Adobe/Adobe After Effects 2026/Support Files/Presets/Text/3D Text/x.ffx"), "Text");
  assert.equal(pp.presetCategory("C:/Users/me/Documents/Adobe/After Effects 2026/User Presets/文字/x.ffx"), "文字");
  assert.equal(pp.presetCategory("C:/Users/me/Documents/Adobe/After Effects 2026/User Presets/x.ffx"), "");
  assert.equal(pp.presetCategory("C:/Users/me/Documents/DreamEngine/presets/下载/x.ffx"), "下载");
  assert.equal(pp.presetCategory("D:/work/presets/旧库/presets/Shapes/x.ffx"), "Shapes");
});

test("预览时长统计排除背景动图的时间重映射关键帧", () => {
  const pp = loadPresetPreview({});
  // 预设真实动画：旋转 0~3s
  const presetLayer = mockLayer([
    mockKeyProp("ADBE Transform Group", [], [
      mockKeyProp("ADBE Rotation", [0, 3]),
    ]),
  ]);
  // GIF 背景层：loopAnimatedFootage 打开时间重映射，AE 自动在 0~0.5s 打两个锚点
  const gifLayer = mockLayer([
    mockKeyProp("ADBE Time Remapping", [0, 0.5]),
  ]);
  const range = pp.keyRange(mockComp([presetLayer, gifLayer]));

  // 时间重映射的两个关键帧不能计入，也不该把 min/max 拉到 0~0.5
  assert.equal(range.keys, 1);
  assert.equal(range.min, 0);
  assert.equal(range.max, 3);
  assert.ok(range.keys > 0 && (range.max - range.min) > 1 / 24);
  // renderJson 的 keyAnimated 分支用 range.max 当 keyEnd，应为预设的 3s
  assert.equal(range.max, 3);
});

test("只有 GIF 背景时间重映射时不再被当成关键帧动画", () => {
  const pp = loadPresetPreview({});
  const range = pp.keyRange(mockComp([
    mockLayer([mockKeyProp("ADBE Time Remapping", [0, 0.5])]),
  ]));
  assert.equal(range.keys, 0);
  assert.equal(range.min, 1e9);
  assert.equal(range.max, -1e9);
  // 没有真实关键帧 → keyAnimated=false，表达式预设回到 3s 默认时长
  assert.equal(range.keys > 0 && (range.max - range.min) > 1 / 24, false);
});

test("文字/转场舞台的普通关键帧仍参与预览时长统计", () => {
  const pp = loadPresetPreview({});
  const textRange = pp.keyRange(mockComp([
    mockLayer([
      mockKeyProp("ADBE Text Properties", [], [
        mockKeyProp("ADBE Text Animators", [], [
          mockKeyProp("ADBE Text Animator", [], [
            mockKeyProp("ADBE Text Opacity", [0, 2.5]),
          ]),
        ]),
      ]),
    ]),
  ]));
  assert.equal(textRange.keys, 1);
  assert.equal(textRange.min, 0);
  assert.equal(textRange.max, 2.5);

  const transitionRange = pp.keyRange(mockComp([
    mockLayer([mockKeyProp("ADBE Transform Group", [], [mockKeyProp("ADBE Opacity", [0, 1])])]),
    mockLayer([mockKeyProp("ADBE Transform Group", [], [mockKeyProp("ADBE Position", [0, 1])])]),
  ]));
  assert.equal(transitionRange.keys, 2);
  assert.equal(transitionRange.min, 0);
  assert.equal(transitionRange.max, 1);
});

test("预设应用判定 snapshot 仍统计整棵树关键帧（含时间重映射）", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  // grew() 依赖 allKeys 判断预设是否落上，这条路径不能跳过时间重映射
  assert.match(src, /walkKeys\(layer, 0, keys\);/);
  // 预览时长路径才跳过时间重映射
  assert.match(src, /walkKeys\(layer, 0, out, true\);/);
  assert.match(src, /p\.matchName \|\| ""\) === "ADBE Time Remapping"/);
});

test("文字预设只搭纯色底，文字舞台失败时回退视觉目标", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  // 文字舞台自带示例文字，背景不能再叠 AEV_Assets 的文字素材（会出现两套文字）。
  assert.match(src, /stageKind === "text" \? true : preset\.textOnly/);
  assert.match(src, /effectiveBackground = "text"/);
  // 文字舞台落不上时不能直接判 no_effect，换默认图片按视觉预设重试一次。
  assert.match(src, /function tryApplyOnVisualFallback\(/);
  assert.match(src, /if \(!applied\) applied = tryApplyOnVisualFallback\(\);/);
  assert.match(src, /textFallback:photo/);
  // 纯色底不透明且图片被移到底层，回退前必须先移除纯色底，否则预览仍是同一张纯色图。
  assert.match(src, /bgLayer\.remove\(\)/);
});

test("转场舞台用第二张照片当后景，两层都覆盖整段预览", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  const start = src.indexOf("function addTransitionStage");
  const end = src.indexOf("function addCreativeStage", start);
  assert.ok(start >= 0 && end > start, "addTransitionStage 必须存在且顺序稳定");
  const fn = src.slice(start, end);

  // 后景优先用 photo-alt（内置固定画面，不受用户自定义背景影响）
  assert.match(fn, /AEV_Assets\.getFresh\("photo-alt", TEXT_STAGE_HEIGHT, ""\)/);
  assert.match(fn, /bottom\.name = "transitionBack";/);
  assert.match(fn, /var bottomScale = size \/ TEXT_STAGE_HEIGHT \* 100;/);
  // 形状/纯色只做失败回退，不能是默认后景
  assert.ok(
    fn.indexOf('getFresh("photo-alt"') < fn.indexOf("addShape()"),
    "photo-alt 必须先于形状回退",
  );

  // 前景、后景的素材时长与图层 outPoint 都延长到最大预设时长
  const spans = fn.match(/MAX_SPAN_SECONDS \+ 2/g) || [];
  assert.ok(spans.length >= 4, "两层都要延长到 MAX_SPAN_SECONDS + 2，实际 " + spans.length);

  // 预设只作用在前景
  assert.match(fn, /targets: \[\{ comp: comp, layer: top \}\]/);
});

test("转场和 Image 舞台使用默认渲染图，转场先创建双图层再落前景", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  assert.match(src, /function defaultPhotoPath\(/);
  assert.match(src, /AEV_Assets\.getFresh\("photo", TEXT_STAGE_HEIGHT, defaultPhotoPath\(extensionPath\)\)/);
  assert.match(src, /addTransitionStage\(comp, size, trash, fps, sheetIndex, extensionPath\)/);
  assert.match(src, /addCreativeStage\(comp, size, trash, fps, sheetIndex, extensionPath\)/);
  assert.match(src, /targets: \[\{ comp: stage, layer: top \}\]/);
});

test("安装包内置预设使用 bundled WebP 帧序列并合并索引", () => {
  assert.match(read("hub/core/paths.js"), /bundledPresetManifest/);
  assert.match(read("hub/core/presets.js"), /readIndex\(paths\.bundledPresetManifest\)/);
  assert.match(read("cep/com.dreamengine.panel/js/library.js"), /data\/bundled_preset_manifest\.json/);
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const presetIndexStart = lib.indexOf("function loadPresetIndex");
  const presetIndexEnd = lib.indexOf("function hasPresetPreview", presetIndexStart);
  assert.ok(presetIndexStart >= 0 && presetIndexEnd > presetIndexStart);
  const presetIndexBlock = lib.slice(presetIndexStart, presetIndexEnd);
  assert.ok(presetIndexBlock.indexOf("data/preset_plugin_manifest.json") < presetIndexBlock.indexOf("data/bundled_preset_manifest.json"));
  assert.ok(presetIndexBlock.indexOf("data/bundled_preset_manifest.json") < presetIndexBlock.indexOf("data/preset_manifest.json"));
  assert.match(read("tools/prepare_hub_bundle.mjs"), /PRESET_SRC/);
  assert.match(read("tools/install_dreamengine.ps1"), /bundled_preset_manifest\.json/);
  assert.match(read("tools/package_preset_previews.mjs"), /format: "webp-frame-sequence"/);
  assert.match(read("tools/package_preset_previews.mjs"), /\.\(png\|webp\)/);
});
test("预设卡片静态图选内容最多的一帧，不再固定取中间帧", () => {
  const ps = read("tools/generate_plugin_presets.ps1");
  const nodeDriver = read("tools/run_plugin_preset_batches.mjs");
  assert.match(ps, /function Get-BestStillFrame/);
  assert.match(ps, /stillFrame = Get-BestStillFrame/);
  assert.match(nodeDriver, /function bestStillFrame/);
  assert.match(nodeDriver, /stillSrc:/);
});
test("预设渲染可选 PNG 序列 / WebP 动画文件，效果预览固定单文件动画", () => {
  const html = read("hub/renderer/index.html");
  const flow = read("hub/renderer/flow.js");
  const builder = read("hub/core/effect_preview_builder.js");
  const merger = read("hub/core/preset_anim_merger.js");
  assert.match(html, /id="flowPresetFormat"/);
  // 选项只剩两种：PNG 序列 / WebP 动画文件（旧「WebP 序列」已废弃）
  assert.match(html, /<option value="png"[^>]*>PNG 序列<\/option>/);
  assert.match(html, /<option value="animated"[^>]*>WebP 动画文件<\/option>/);
  assert.doesNotMatch(html, /<option value="webp">/);
  assert.match(flow, /presetFormat/);
  assert.match(flow, /mergePresetAnimation/);
  // 合并会改写索引并删掉原帧，合并后必须重新加载预设库，否则卡片指向已删帧、显示空白
  assert.match(flow, /合并会把索引里的 src 改写[\s\S]{0,200}loadPresets\(/);
  // 效果侧产出单文件动画：有 webpSrc，没有 frameSrc
  assert.match(builder, /format = "webp-animated"/);
  assert.match(builder, /item\.webpSrc = previewPaths\.logicalValue\("effects", `webp\/\$\{pluginName\}\/anim\//);
  assert.doesNotMatch(builder, /format = "webp-sequence"/);
  // 预设侧的合并器同样产出 webpSrc
  assert.match(merger, /webpSrc = animLogical/);
  assert.match(merger, /format = "webp-animated"/);
});

test("离线预设运行器从 FPS 文件读取帧率并传给 renderJson", () => {
  const runner = read("tools/run_plugin_preset_preview.jsx");
  const ps = read("tools/generate_plugin_presets.ps1");
  assert.match(runner, /preset_plugin_fps\.txt/);
  assert.match(runner, /fps:\s*renderFps/);
  assert.match(runner, /cellSize:\s*previewCellSize/);
  assert.match(ps, /\[ValidateSet\(12,\s*24,\s*30,\s*60\)\]/);
  assert.match(ps, /\[int\]\$Fps\s*=\s*24/);
  assert.match(ps, /preset_plugin_fps\.txt/);
  assert.match(ps, /\[ValidateSet\(360,\s*720\)\]/);
  assert.match(ps, /sliceCellSize = \$entryCellSize/);
});

test("Hub 确认页只为 AE 预设显示 12/24/30/60fps 并传入渲染任务", () => {
  const html = read("hub/renderer/index.html");
  const flow = read("hub/renderer/flow.js");
  assert.match(html, /id="flowPresetFps"/);
  for (const fps of [12, 24, 30, 60]) {
    assert.match(html, new RegExp(`<option value="${fps}"`));
  }
  assert.match(flow, /presetFps:\s*24/);
  assert.match(flow, /\[12, 24, 30, 60\]\.includes\(value\)/);
  assert.match(flow, /show\("flowPresetFpsField", kind === "preset"\)/);
  assert.match(flow, /fps:\s*Math\.max\(12,/);
});

test("渲染在临时合成里做，插件预设跳过，临时对象全部回收", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  assert.match(src, /app\.project\.items\.addComp\(\s*"DE_preset_cell_/);
  // AE 2021 上会崩的写法一个都不能用
  assert.doesNotMatch(src, /app\.applyPreset\(/);
  assert.doesNotMatch(src, /comp\.selectedLayers\s*=/);
  assert.doesNotMatch(src, /getItemByName/);
  assert.match(src, /\.layer\.applyPreset\(file\)/);
  // 含第三方插件效果的预设不渲染
  assert.match(src, /function pluginMatchNames\(/);
  assert.match(src, /result\("plugin_preset"/);
  // 渲染队列项 / 临时合成 / 素材 / raw 帧都要删
  assert.match(src, /queueItem\.remove\(\)/);
  assert.match(src, /comp\.remove\(\)/);
  assert.match(src, /rawFiles\[i\]\.remove\(\)/);
});

test("插件预设复用随包 AEP 的 PNG 渲染队列，不依赖系统输出模板", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  const runner = read("tools/run_plugin_preset_preview.jsx");
  const scheduler = read("tools/generate_plugin_presets.ps1");

  assert.match(src, /opts\.targetComp/);
  assert.match(src, /opts\.targetQueueItem/);
  assert.match(src, /opts\.targetQueueItem\.duplicate\(\)/);
  // 随包模板的 _HIDDEN Legacy PNG Sequence 自带 Post-Render Action=Import：
  // 渲完会把 PNG 序列重新导入工程（工程膨胀 + PNGIO 报错），必须显式关掉。
  assert.match(src, /function disablePostRenderImport\(/);
  assert.match(src, /"Post-Render Action": "None"/);
  assert.match(src, /disablePostRenderImport\(outputModule\)/);
  assert.match(src, /disablePostRenderImport\(retryOutputModule\)/);
  assert.match(src, /queueItem\.render = true/);
  assert.ok(
    src.indexOf("queueItem.render = true") < src.indexOf("outputModule.file ="),
    "复用已完成的模板队列时，必须先 requeue 再写输出路径",
  );
  assert.match(runner, /preset_render_template_path\.txt/);
  assert.match(runner, /function openRenderTemplate/);
  assert.match(runner, /targetComp: renderTemplateComp/);
  assert.match(runner, /targetQueueItem: renderTemplateQueue/);
  assert.match(scheduler, /DreamEnginePNG\.aep/);
});

test("预设只作用在背景对应的目标图层，不再自动垫文字层", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  assert.match(src, /function applyToTargets\(/);
  assert.match(src, /layer instanceof TextLayer/);
  assert.match(src, /kind === "solid" \? "base" : "body"/);
  assert.match(src, /walkLayerTree\(/);
  assert.doesNotMatch(src, /comp\.layers\.addText\("PRESET"\)/);
});

test("文字预览素材按文字实际边界居中，左右和上下都不出画", () => {
  class ValueProp {
    constructor(value) {
      this.value = value;
    }
    setValue(value) {
      this.value = value;
    }
  }

  class Layer {
    constructor(name, kind) {
      this.name = name;
      this.kind = kind;
      this.transform = {
        position: new ValueProp([0, 0]),
        scale: new ValueProp([100, 100]),
        anchor: new ValueProp([0, 0]),
      };
      this.doc = {
        text: name === "Dream" ? "Dream" : name === "Engine" ? "Engine" : "AE",
        fontSize: 0,
        fillColor: [],
        justification: 7413,
        baselineShift: 54,
        boxText: false,
      };
    }
    property(name) {
      if (name === "ADBE Transform Group") {
        return {
          property: (child) => {
            if (child === "ADBE Position") return this.transform.position;
            if (child === "ADBE Scale") return this.transform.scale;
            if (child === "ADBE Anchor Point") return this.transform.anchor;
            throw new Error("unknown transform property " + child);
          },
        };
      }
      if (name === "ADBE Text Properties") {
        const doc = new ValueProp(this.doc);
        return {
          property: (child) => {
            if (child !== "ADBE Text Document") throw new Error("unknown text property " + child);
            Object.defineProperty(doc, "value", {
              get: () => this.doc,
              set: (value) => { this.doc = value; },
            });
            return doc;
          },
        };
      }
      throw new Error("unknown layer property " + name);
    }
    sourceRectAtTime() {
      return { left: 0.4, top: -88, width: 82, height: 67 };
    }
    moveToEnd() {}
  }
  class TextLayerMock extends Layer {}

  class Comp {
    constructor() {
      this.created = [];
      this.layers = {
        addSolid: (_color, name) => {
          const layer = new Layer(name, "solid");
          this.created.push(layer);
          return layer;
        },
        addText: (text) => {
          const layer = new TextLayerMock(text, "text");
          this.created.push(layer);
          return layer;
        },
      };
    }
    get numLayers() {
      return this.created.length;
    }
    layer(index) {
      return this.created[index - 1];
    }
  }

  const ctx = vm.createContext({
    ParagraphJustification: { CENTER_JUSTIFY: 7415 },
    TextLayer: TextLayerMock,
    app: {
      project: {
        items: {
          addComp: () => new Comp(),
        },
      },
    },
  });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/assets.jsx"), ctx);
  const asset = ctx.AEV_Assets.getFresh("text", 128);
  const textLayers = asset.created.filter((layer) => layer.kind === "text");
  assert.equal(textLayers.length, 1, "文字预览素材必须只有一个文字图层");
  const textLayer = textLayers[0];
  const nested = new Layer("text asset", "asset");
  nested.transform.anchor.value = [64, 64];
  ctx.AEV_Assets.centerTextAsset(asset, nested, 128);

  // 必须在文字进入父级预合成之前，把文字图层本身移进 128×128 边界。
  // 只移动 nested 会让文字先在 DE_asset_text 内被裁掉，右侧无法恢复。
  assert.deepEqual(
    Array.from(textLayer.transform.position.value, (value) => Number(value.toFixed(3))),
    [22.6, 118.5],
  );
  assert.deepEqual(
    Array.from(nested.transform.position.value, (value) => Number(value.toFixed(3))),
    [64, 64],
  );

  function visibleBounds(layer) {
    const rect = layer.sourceRectAtTime(0, false);
    const position = layer.transform.position.value;
    const anchor = layer.transform.anchor.value;
    const nestedPosition = nested.transform.position.value;
    const nestedAnchor = nested.transform.anchor.value;
    return {
      left: position[0] + rect.left - anchor[0] + nestedPosition[0] - nestedAnchor[0],
      right: position[0] + rect.left + rect.width - anchor[0] + nestedPosition[0] - nestedAnchor[0],
      top: position[1] + rect.top - anchor[1] + nestedPosition[1] - nestedAnchor[1],
      bottom: position[1] + rect.top + rect.height - anchor[1] + nestedPosition[1] - nestedAnchor[1],
    };
  }
  for (const layer of textLayers) {
    const bounds = visibleBounds(layer);
    assert.ok(bounds.left >= 0 && bounds.right <= 128, JSON.stringify(bounds));
    assert.ok(bounds.top >= 0 && bounds.bottom <= 128, JSON.stringify(bounds));
  }
});

test("预览背景不再提供条纹，保留其余内置项和用户上传", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  const backgroundsStart = src.indexOf("BUILTIN_BACKGROUNDS = [");
  const backgroundsEnd = src.indexOf("function config()", backgroundsStart);
  const backgrounds = src.slice(backgroundsStart, backgroundsEnd);
  assert.match(src, /BUILTIN_BACKGROUNDS = \[/);
  assert.match(src, /"photo"/);
  assert.match(src, /"text"/);
  assert.match(src, /"solid"/);
  assert.match(src, /"shape"/);
  assert.doesNotMatch(backgrounds, /"pattern"/);
  assert.doesNotMatch(backgrounds, /条纹/);
  const hubMain = codeOf(read("hub/main.js"));
  const hubStart = hubMain.indexOf('ipcMain.handle("backgrounds:list"');
  const hubEnd = hubMain.indexOf('ipcMain.handle("backgrounds:add"', hubStart);
  assert.doesNotMatch(hubMain.slice(hubStart, hubEnd), /id:\s*"pattern"|条纹/);
  assert.match(src, /function importBackgroundJson\(/);
  assert.match(src, /function addBackground\(/);
  assert.match(src, /AEV_Assets\.getFresh\(id, size, resolvedBackground\)/);
  // 独立索引，绝不写 L1 的 manifest.json
  assert.match(src, /preset_manifest\.json/);
  assert.doesNotMatch(src, /data\/manifest\.json/);
});

test("AE 不再提供预览背景和生成入口，卡片仍区分静态与动态", () => {
  const html = read("cep/com.dreamengine.panel/index.html");
  const lib = codeOf(read("cep/com.dreamengine.panel/js/library.js"));
  const css = read("cep/com.dreamengine.panel/css/style.css");
  assert.doesNotMatch(html, /id="presetBackground"/);
  assert.doesNotMatch(html, /id="btnBackgroundAdd"/);
  assert.doesNotMatch(html, /id="btnPresetPreview"/);
  assert.doesNotMatch(html, /id="presetBackgroundFile"/);
  assert.doesNotMatch(lib, /function generatePresetPreviews\(/);
  assert.doesNotMatch(lib, /function loadBackgrounds\(/);
  assert.doesNotMatch(lib, /function savePresetIndex\(/);
  assert.match(lib, /function loadPresetIndex\(/);
  assert.match(lib, /function attachPreview\(/);
  assert.match(lib, /preview\.animated !== false/);
  assert.match(css, /\.preset-thumb\s*\{/);
  assert.match(css, /\.preset-badge/);
});

test("AE 面板预设预览按路径匹配，并在重新激活时刷新 Hub 索引", () => {
  const lib = codeOf(read("cep/com.dreamengine.panel/js/library.js"));
  assert.match(lib, /presetPreviewsByPath/);
  assert.match(lib, /function previewForPreset\(item\)/);
  assert.match(lib, /AEV_Prefs\.pathKey\(item && item\.path\)/);
  assert.match(lib, /function refreshPresetPreviews\(/);
  assert.match(lib, /window\.addEventListener\("focus", function \(\) \{[\s\S]*refreshPresetPreviews\(\);[\s\S]*loadPanelPreferences\(\);/);
  assert.match(lib, /document\.addEventListener\("visibilitychange"/);
});

test("AE 面板预览 URL 会编码中文目录和空格", () => {
  const lib = codeOf(read("cep/com.dreamengine.panel/js/library.js"));
  assert.match(lib, /function dataUrl\(relative\)/);
  assert.match(lib, /split\("\/"\)\.map\(encodeURIComponent\)\.join\("\/"\)/);
  assert.match(lib, /var stillUrl = preview\.stillSrc \? dataUrl/);
  assert.match(lib, /animated\.src = dataUrl\(preview\.webpSrc\)/);
  assert.match(lib, /var webpSequence = preview\.format === "webp-sequence"/);
  assert.match(lib, /thumb\.style\.backgroundSize = "cover"/);
  assert.match(lib, /return dataUrl\(String\(template\)\.replace\("%04d"/);
});

test("AE 2021 CEP 使用 padding 回退正方形缩略图高度", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const thumb = css.slice(
    css.indexOf("\n.thumb {"),
    css.indexOf("\n.thumb .preview-webp"),
  );
  const preset = css.slice(
    css.indexOf("\n.preset-thumb {"),
    css.indexOf("\n.preset-thumb .thumb-placeholder"),
  );
  assert.match(thumb, /height:\s*0;/);
  assert.match(thumb, /padding-top:\s*100%;/);
  assert.match(preset, /height:\s*0;/);
  assert.match(preset, /padding-top:\s*100%;/);
});

test("AE 2021 CEP 网格提供无 min() 的卡片尺寸回退", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  assert.match(
    css,
    /grid-template-columns:\s*repeat\(auto-fill,\s*var\(--view-size,\s*132px\)\);/,
  );
  assert.match(
    css,
    /grid-template-columns:\s*repeat\(auto-fill,\s*var\(--view-size,\s*180px\)\);/,
  );
});

test("AE 2021 CEP 按每行卡片数设置等分列", () => {
  const lib = codeOf(read("cep/com.dreamengine.panel/js/library.js"));
  // 旧交互是像素列宽 repeat(auto-fill, Npx)；现在是每行卡片数等分列 repeat(N, minmax(0, 1fr))
  assert.match(
    lib,
    /grid\.style\.gridTemplateColumns = "repeat\(" \+ columns \+ ", minmax\(0, 1fr\)\)"/,
  );
});

test("AE 2021 CEP 卡片悬停提供无变量 scale 回退", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const hover = css.slice(
    css.indexOf(".effect-card:hover,"),
    css.indexOf("/* 白框"),
  );
  assert.match(hover, /transform:\s*scale\(1\.05\);/);
});

/* ---------- 含第三方插件的预设：离线专用通道 ---------- */

test("引擎有 allowPlugins 开关：面板默认跳过，离线实例放行", () => {
  const src = codeOf(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  assert.match(src, /var allowPlugins = !!opts\.allowPlugins/);
  assert.match(src, /if \(plugins\.length > 0 && !allowPlugins\)/);
  assert.match(src, /result\("plugin_preset"/);
  // 结果里要把插件名单带出来，索引才能标「离线生成」
  assert.match(src, /\["plugins", plugins\.join\(","\)\]/);
});

test("离线脚本逐条隔离、心跳与崩溃黑名单一样不少", () => {
  const src = read("tools/run_plugin_preset_preview.jsx");
  assert.match(src, /PS\.parseLog\(/);
  assert.match(src, /PS\.mergeBlacklist\(blacklist, crashed, "crash"\)/);
  assert.match(src, /appendLog\("BEGIN", presetPath/);
  assert.match(src, /appendLog\("OK", presetPath/);
  assert.match(src, /allowPlugins: true/);
  // 每条成功立刻追加 TSV，崩溃不丢已渲结果
  assert.match(src, /appendText\(ENTRIES, rowOut/);
  assert.match(src, /preset_plugin_previews\.tsv/);
  assert.match(src, /preset_plugin_blacklist\.tsv/);
  assert.match(src, /app\.quit\(SaveOptions\.DO_NOT_SAVE_CHANGES\)/);
  assert.match(src, /template_render_\[####\]\.png/);
});

test("批量驱动会拒绝在用户 AE 开着时启动，并跳过已完成/黑名单条目", () => {
  const src = read("tools/run_plugin_preset_batches.mjs");
  assert.match(src, /if \(aeRunning\(\)\) \{[\s\S]*?process\.exit\(1\)/);
  assert.match(src, /!done\.has\(p\) && !black\.has\(p\) && !panelDone\.has\(p\)/);
  assert.match(src, /buildPluginIndex\(\)/);
  assert.match(src, /preset_plugin_manifest\.json/);
  assert.match(src, /taskkill/);
  assert.match(src, /--background/);
});

test("AE 原生报错弹窗会终止当前专用实例、拉黑当前预设并继续下一条", () => {
  const ps1 = read("tools/generate_plugin_presets.ps1");
  const watchdog = read("tools/ae_watchdog.ps1");
  assert.match(watchdog, /EnumWindows/);
  assert.match(watchdog, /#32770/);
  assert.match(watchdog, /Close-AEDialogInfo/);
  assert.match(watchdog, /PNGIO/);
  assert.match(watchdog, /5027/);
  assert.match(ps1, /Get-AEDialogInfo/);
  assert.match(ps1, /Get-UnfinishedBeginPaths/);
  assert.match(ps1, /Fail-PendingPreset/);
  assert.match(ps1, /ae_dialog/);
  assert.match(ps1, /render_error/);
  assert.match(ps1, /继续下一条/);
  assert.match(ps1, /Severity -eq "warning"/);
  assert.match(ps1, /customBackgroundFallbackTried/);
  assert.match(ps1, /自定义背景.*标准背景/);
});

test("面板合并 Hub 生成的离线索引，但不在卡片上标记离线生成", () => {
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(lib, /loadOptionalJson\("data\/preset_plugin_manifest\.json"/);
  assert.doesNotMatch(lib, /preview\.plugin/);
});

test("给其他用户的一键工具：零 Node 依赖、温和关开 AE、索引无 BOM", () => {
  const ps1 = read("tools/generate_plugin_presets.ps1");
  assert.match(ps1, /param\(/);
  assert.match(ps1, /Read-Host/);              // 关 AE 前必须让用户确认并保存
  assert.match(ps1, /CloseMainWindow\(\)/);    // 温和关闭，不强制结束
  assert.match(ps1, /Start-Process -FilePath \$AE \| Out-Null/);
  assert.match(ps1, /New-Object System\.Text\.UTF8Encoding\(\$false\)/);
  assert.match(ps1, /ConvertTo-Json/);
  assert.match(ps1, /preset_plugin_manifest\.json/);
  // 代码里不能依赖 Node / Python（注释里提到"不需要"不算）
  const ps1Code = ps1.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.doesNotMatch(ps1Code, /\bnode\b|\.mjs|python/i);
  const bat = read("tools/生成插件预设预览.bat");
  assert.match(bat, /-File "%PS1%"/);
  assert.match(bat, /%~dp0tools\\generate_plugin_presets\.ps1/); // 分发包里 bat 在根目录
  assert.match(bat, /pause/);
});

test("分发包会把一键工具带上，安装脚本与 README 都有说明", () => {
  const build = read("tools/build_release.mjs");
  assert.match(build, /DreamEngine\/tools/);
  for (const name of [
    "ae_watchdog.ps1",
    "generate_plugin_presets.ps1",
    "生成插件预设预览.bat",
    "run_plugin_preset_preview.jsx",
    "generate_plugin_effects.ps1",
    "run_plugin_preview.jsx",
  ]) {
    assert.ok(build.includes(`"${name}"`), `打包清单缺 ${name}`);
  }
  // 安装脚本已抽成独立源文件：能被 -WhatIf 演练、也能被将来的 exe 安装器复用
  assert.match(build, /install_dreamengine\.ps1/, "打包没引用独立的安装脚本");
  const installer = read("tools/install_dreamengine.ps1");
  assert.match(
    installer,
    /Copy-Item -Path \(Join-Path \$toolsSrc "\*"\)/,
    "安装脚本没有把 tools/ 部署到扩展目录",
  );
  assert.match(build, /生成插件预设预览\.bat/);
  assert.match(build, /不需要 Node/);
});

test("安装脚本：升级不删用户数据，PlayerDebugMode 覆盖所有 CEP 版本", () => {
  const installer = read("tools/install_dreamengine.ps1");

  // ① 升级不得清空用户数据。旧实现是 Remove-Item -Recurse 全删再覆盖，
  //    一次升级会把用户几小时的插件预览渲染结果清零。
  assert.match(installer, /\$KEEP = @\(/, "没有用户数据保护清单");
  for (const name of ["manifest.json", "plugin_manifest.json", "preset_plugin_manifest.json", "thumbs"]) {
    assert.ok(installer.includes(`"${name}"`), `KEEP 清单缺 ${name}`);
  }
  // 整目录删除只允许出现在 -Fresh 路径上，且必须带「输入 YES」二次确认
  const purges = installer.split("Remove-Item -Recurse -Force $Target").length - 1;
  assert.equal(purges, 1, "整目录删除出现了 " + purges + " 次，升级路径可能也在删");
  const purgeAt = installer.indexOf("Remove-Item -Recurse -Force $Target");
  const beforePurge = installer.slice(Math.max(0, purgeAt - 500), purgeAt);
  assert.match(beforePurge, /Read-Host/, "-Fresh 删除前没有二次确认");
  assert.match(beforePurge, /YES/, "-Fresh 删除前没有要求输入 YES");

  // ② AE 读的是「自身 CEP 版本对应」的键，只写 CSXS.11 等于在别的版本上没写
  assert.match(
    installer,
    /foreach \(\$v in @\(9, 10, 11, 12, 13, 14\)\)/,
    "PlayerDebugMode 没有覆盖 CSXS.9~14",
  );

  // ③ 开发机上扩展目录是 Junction，顺着链接递归删会毁掉仓库
  assert.match(installer, /ReparsePoint/, "没有 Junction / 符号链接检测");

  // ④ 「是否老用户」必须在复制扩展本体之前判断：复制会在目标里创建
  //    data/manifest.json（包里带了索引时），之后再判断会把全新安装误判成
  //    老用户、跳过 L1 部署 —— 表现为装完一张缩略图都没有。
  const hadIdx = installer.indexOf("$hadLocalManifest = Test-Path");
  const copyIdx = installer.indexOf('Copy-Item -Path (Join-Path $extSrc "*")');
  assert.ok(hadIdx > 0, "没有在复制前记录 $hadLocalManifest");
  assert.ok(copyIdx > 0, "找不到复制扩展本体的语句");
  assert.ok(hadIdx < copyIdx, "$hadLocalManifest 的判断晚于复制扩展本体");
  assert.match(
    installer,
    /if \(\$hadLocalManifest -and -not \$UpdateL1\)/,
    "L1 部署仍在用「当前文件是否存在」判断，会误判全新安装",
  );
});

/* ---------- 面板用户预设：按文件夹分层 ---------- */

test("面板用户预设按文件夹分层，可展开/收起", () => {
  const engine = read("cep/com.dreamengine.panel/engine/presets.jsx");
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const code = codeOf(lib);
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const i18n = read("cep/com.dreamengine.panel/js/i18n.js");

  // 索引里带上文件夹路径：新索引直接用 folderPath，旧索引用 relative 反推
  assert.match(engine, /,"folderPath":' \+ jsonText\(folderPath \|\| ""\)/, "presetJson 没写 folderPath");
  assert.match(engine, /external\.folderPath !== undefined/, "没有读索引里的 folderPath");
  assert.match(engine, /relParts\.pop\(\)/, "旧索引没有按 relative 反推目录");

  // 侧栏：用户预设单独成树，行带箭头
  assert.match(code, /function isUserPreset\(item\)/);
  assert.match(code, /function presetFolderPath\(item\)/);
  assert.match(code, /function presetFolderRow\(/);
  assert.match(code, /function presetFolderHidden\(/);
  assert.match(code, /state\.presetFolderCollapsed\[folder\.path\] = !folder\.collapsed/);
  // 展开/收起只重绘侧栏，不重建整墙卡片
  assert.match(code, /renderPresetSidebar\(lastPresetBase\)/);
  // 选中的目录按「本身或子目录」过滤
  assert.match(code, /aeKey\.indexOf\("用户预设:"\) === 0/);
  assert.match(code, /itemFolder\.indexOf\(wantFolder \+ "\/"\) !== 0/);
  // 计数含子目录：祖先目录逐级累加
  assert.match(code, /userFolders\[folderKey\] = \(userFolders\[folderKey\] \|\| 0\) \+ 1/);
  // 本地分类来自真实文件夹，空文件夹也显示并可移入预设
  assert.match(engine, /function collectFolders/);
  assert.match(engine, /,"folders":\[/);
  assert.match(code, /presetFolders: \[\]/);
  assert.match(code, /state\.presetFolders = data\.folders \|\| \[\]/);
  assert.match(code, /for \(var lf = 0; lf < allLibraryFolders\.length; lf\+\+\)/);

  assert.match(css, /\.category-main\s*\{/);
  assert.match(css, /\.category-toggle\s*\{/);
  assert.match(css, /\.no-flex-gap \.category-main/);
  assert.match(i18n, /"preset\.expand"/);
  assert.match(i18n, /"preset\.collapse"/);
});

test("预设右键菜单可直接应用，加号使用 pointerdown 且卡片不再保留 3D 上下文", () => {
  const lib = read("cep/com.dreamengine.panel/js/library.js");
  const code = codeOf(lib);
  const tilt = read("cep/com.dreamengine.panel/js/card_tilt.js");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const cardRule = css.match(/\.effect-card,\s*\.preset-card,\s*\.material-card\s*\{([\s\S]*?)\}/);
  const presetPlusStart = code.indexOf('addButton.title = L("preset.applyButton")');
  const presetPlusEnd = code.indexOf('thumb.appendChild(addButton)', presetPlusStart);
  const presetPlus = code.slice(presetPlusStart, presetPlusEnd);

  assert.match(code, /function openPresetCategoryMenu\(item, x, y\)/);
  assert.match(code, /menu\.appendChild\(menuTitle\(item\.name\)\)/);
  assert.match(code, /menuButton\(L\("preset\.applyButton"\)/);
  assert.match(tilt, /CONTROL_SELECTOR/);
  assert.match(tilt, /event\.target\.closest\(CONTROL_SELECTOR\)/);
  assert.ok(cardRule, "没有找到卡片公共规则");
  assert.doesNotMatch(cardRule[1], /transform-style:\s*preserve-3d/);
  assert.match(presetPlus, /addButton\.addEventListener\("pointerdown"[\s\S]*?applyPreset\(item\)/);
  const clickStart = presetPlus.indexOf('addButton.addEventListener("click"');
  const keydownStart = presetPlus.indexOf('addButton.addEventListener("keydown"');
  assert.ok(clickStart >= 0 && keydownStart > clickStart, "没有找到 click/keydown 处理段");
  assert.doesNotMatch(presetPlus.slice(clickStart, keydownStart), /applyPreset\(item\)/);
  assert.match(presetPlus, /addButton\.addEventListener\("keydown"[\s\S]*?applyPreset\(item\)/);
  assert.match(css, /\.card-plus\s*\{[\s\S]*?width:\s*26px;[\s\S]*?height:\s*26px;/);
});

test("模板预览的重复帧只等一次加载，仍保留原有播放时长", () => {
  const src = read("cep/com.dreamengine.panel/js/library.js");
  const preload = src.slice(src.indexOf("function preloadFrames("), src.indexOf("/* ---------- 预设库（M3）"));
  const events = new Map();
  const ctx = vm.createContext({
    frameImage(url) {
      return { addEventListener(type, cb) { if (type === "load") events.set(url, cb); } };
    }
  });
  vm.runInContext(preload, ctx);
  let played = 0;
  const urls = ["a", "b", "b", "b"];
  ctx.preloadFrames(urls, () => { played++; });
  events.get("a")();
  assert.equal(played, 0);
  events.get("b")();
  assert.equal(played, 1);
  assert.equal(urls.length, 4);
});

function templateEngine() {
  const files = new Map();
  const store = {
    readText: key => files.get(key) || "",
    writeText(key, text) { files.set(key, text); return "OK:" + key; },
    fileAt: key => ({ fsName: key, exists: files.has(key) }),
    writePermission: () => 1
  };
  class CompItem {}
  class FolderItem {}
  class File { constructor(path) { this.fsName = path; this.exists = true; } }
  class Folder extends File {}
  Folder.appPackage = { fsName: "After Effects/Support Files" };
  const target = Object.assign(new CompItem(), {
    id: 9, name: "目标", selectedLayers: [{ name: "文字", index: 2, selected: true }],
    time: 3, numLayers: 2
  });
  const project = { activeItem: target, file: null, dirty: true };
  const app = { project, version: "18.0x39" };
  const ctx = vm.createContext({ app, CompItem, FolderItem, File, Folder, ImportOptions: File });
  vm.runInContext(read("cep/com.dreamengine.panel/engine/store.jsx"), ctx);
  Object.assign(ctx.AEV_Store, store);
  vm.runInContext(read("cep/com.dreamengine.panel/engine/layer_templates.jsx"), ctx);
  const request = (action, args = {}) => JSON.parse(ctx.AEV_LayerTemplates.request(action, JSON.stringify(args)));
  return { files, app, project, target, request, CompItem, FolderItem };
}

test("保存模板先核对选区，取消另存工程时不创建模板文件", () => {
  const { files, project, target, request } = templateEngine();
  const context = request("context");
  assert.equal(context.dirty, true);
  assert.deepEqual(context.selected, [2]);
  let prompts = 0;
  project.saveWithDialog = () => { prompts++; return false; };
  const args = { context, name: "标题" };
  target.selectedLayers = [];
  assert.equal(request("prepare", args).reason, "changed");
  assert.equal(prompts, 0);
  assert.equal(request("prepare", { ...args, whole: true }).cancelled, true);
  assert.equal(prompts, 1);
  assert.equal(files.size, 0);
});

test("模板名称和分类独立于工程路径，高版本拦截和移出模板库保留引用文件", () => {
  const { files, request } = templateEngine();
  const dir = "templates/t12_ab/";
  const id = "t12_ab";
  files.set(dir + "info.json", JSON.stringify({ id, name: "A", version: "26.5", count: 3 }));
  files.set(dir + "template.aep", "aep");
  assert.equal(request("insert", { id }).reason, "newer_version");
  assert.equal(request("edit", { id: "../bad", name: "B" }).reason, "invalid_template");
  assert.equal(request("edit", { id, name: ' 新"标题" ', category: "文字" }).status, "ok");
  const info = JSON.parse(files.get(dir + "info.json"));
  assert.equal(info.name, '新"标题"');
  assert.equal(info.category, "文字");
  assert.equal(request("edit", { id, remove: true }).status, "ok");
  assert.equal(request("insert", { id }).reason, "missing");
  assert.equal(files.get(dir + "template.aep"), "aep");
});

test("插入图层途中失败会移除本次新增的图层和导入目录，恢复原选区", () => {
  const { app, project, target, files, request, CompItem, FolderItem } = templateEngine();
  const id = "t12_ab";
  files.set("templates/" + id + "/info.json", JSON.stringify({ id, version: "18.0", count: 2, anchor: 1 }));
  files.set("templates/" + id + "/template.aep", "aep");
  const donor = Object.assign(new CompItem(), {
    comment: "DreamEngine/" + id, numLayers: 2,
    layer: index => ({
      startTime: 0,
      copyToComp(dest) {
        if (index === 1) throw new Error("copy_failed");
        dest.numLayers++;
      }
    })
  });
  let cleaned = 0, depth = 0;
  target.layer = () => ({ remove() { target.numLayers--; } });
  project.importFile = () => Object.assign(new FolderItem(), {
    numItems: 1, item: () => donor, remove: () => { cleaned++; }
  });
  app.beginUndoGroup = () => { depth++; };
  app.endUndoGroup = () => { depth--; };
  assert.equal(request("insert", { id }).reason, "copy_failed");
  assert.equal(target.numLayers, 2);
  assert.equal(target.selectedLayers[0].selected, true);
  assert.equal(cleaned, 1);
  assert.equal(depth, 0);
});

/* ---------- 运行 ---------- */

let failed = 0;
for (const t of tests) {
  try {
    t.fn();
    console.log("[PASS] " + t.name);
  } catch (e) {
    failed++;
    console.log("[FAIL] " + t.name);
    console.log("       " + String(e.message || e).split("\n").slice(0, 6).join("\n       "));
  }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
if (failed > 0) process.exitCode = 1;
