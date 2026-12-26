#!/usr/bin/env node
/* ============================================================
 * engine 层测试
 *
 * 覆盖范围：
 *   · render_config 与仓库根 config/render_params.jsxinc 的数值一致性（防漂移）
 *   · recipe 的启发式取值与 no-preview 判定（纯函数，可在 node 内实跑）
 *   · previewgen 的容量规划与失败策略（源码契约 + 纯函数）
 *   · store 的写权限自检必须走 app.preferences，不得再用不存在的 app.settings
 *   · bridge 的 engine 加载顺序（依赖必须先于依赖方）
 *   · queue 的状态机与持久化格式
 *
 * 这些都不是"跑一遍看有没有报错"，而是把 M0 的实测结论与设计约束固化成断言。
 * ============================================================ */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = resolve(import.meta.dirname, "..");
const ENGINE = "cep/com.dreamengine.panel/engine";

function read(relativePath) {
  return readFileSync(resolve(ROOT, relativePath), "utf8");
}

/** 剥掉注释后再做"代码里不得出现 X"类断言。
 *  否则注释里提到 copyToComp / app.settings 这类词会造成误报。
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** 在同一 context 内按顺序求值多个 ES3 模块，返回该 context */
function loadModules(relativePaths, extra) {
  const context = vm.createContext(Object.assign({}, extra || {}));
  for (const rel of relativePaths) {
    vm.runInContext(read(rel), context, { filename: rel });
  }
  return context;
}

const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

/* ---------- 1. 定版参数一致性 ---------- */

function numericField(source, field) {
  const match = source.match(new RegExp(field + ":\\s*(\\d+)"));
  return match ? Number(match[1]) : null;
}

test("render_config 与 config/render_params.jsxinc 数值一致", () => {
  const shipped = read("config/render_params.jsxinc");
  const embedded = read(`${ENGINE}/render_config.jsx`);
  const fields = [
    "columns",
    "cellSize",
    "width",
    "height",
    "effectsPerSheet",
    "frameCount",
    "fps",
    "totalEffects",
    "staticEffects",
    "animatedEffects",
    "aerenderConcurrency",
  ];
  for (const field of fields) {
    assert.equal(
      numericField(embedded, field),
      numericField(shipped, field),
      `字段 ${field} 在扩展副本与仓库配置之间不一致`,
    );
  }
  assert.match(embedded, /pngOutputTemplate: "DreamEngine PNG Sequence"/);
});

/* ---------- 2. recipe 纯函数 ---------- */

test("recipe 的启发式只处理语义明确的四类属性", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;

  const color = recipe.heuristicValue("color");
  assert.equal(color.length, 3);

  // TwoD 实测会触发 AE 内部脚本异常（CC 系列 Center 是 0–1 归一化坐标），必须跳过
  assert.equal(recipe.heuristicValue("twoD", null, null, 256), undefined);
  assert.equal(recipe.heuristicValue("checkbox"), true);
  assert.equal(recipe.heuristicValue("oneD", 0, 100), 50);
  assert.equal(recipe.heuristicValue("oneD", null, 100), undefined);
  assert.equal(recipe.heuristicValue("other"), undefined);
});

test("recipe 把表达式控件族与音频族判为不渲图", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;
  assert.equal(recipe.isNoPreview("Expression Controls"), true);
  assert.equal(recipe.isNoPreview("表达式控制"), true);
  assert.equal(recipe.isNoPreview("Audio"), true);
  assert.equal(recipe.isNoPreview("音频"), true);
  assert.equal(recipe.isNoPreview("Blur & Sharpen"), false);
  assert.equal(recipe.isNoPreview("模糊和锐化"), false);
});

test("recipe 展示时点取合成中点", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  assert.equal(ctx.AEV_Recipe.presentationTime({ duration: 2 }), 1);
});

test("materials 能识别脚本，表达式扩展名不进入素材分类", () => {
  const ctx = loadModules([`${ENGINE}/materials.jsx`]);
  const materials = ctx.AEV_Materials;
  assert.equal(materials.classify("tool.jsx", "C:/Media/scripts/tool.jsx"), "script");
  assert.equal(materials.classify("tool.jsxbin", "C:/Media/scripts/tool.jsxbin"), "script");
  assert.equal(materials.classify("blink.expression"), "");
  assert.equal(materials.classify("notes.txt", "C:/Media/notes.txt"), "");
});

test("素材视频预览持续 5 秒", () => {
  const source = read("cep/com.dreamengine.panel/js/materials.js");
  assert.match(source, /state\.videoTimer = setTimeout\(pauseAll, 5000\)/);
});

test("materials findFfmpeg 去掉 PATH 目录末尾的斜杠与反斜杠", () => {
  // AE 2026 的 ExtendScript 解析不了 /[\\/]+$/，所以这里必须走字符串循环；
  // 顺带锁住带引号、带尾反斜杠的 PATH 条目仍能拼出正确的 ffmpeg 路径。
  const pathText = '"C:\\Tools\\ffmpeg\\bin\\";D:/other/;';
  class FileMock {
    constructor(p) {
      this.path = String(p);
      this.exists = this.path === "C:\\Tools\\ffmpeg\\bin/ffmpeg.exe";
    }
  }
  const ctx = loadModules([`${ENGINE}/materials.jsx`], {
    $: { getenv: (name) => (name === "PATH" ? pathText : "") },
    File: FileMock,
  });
  assert.equal(ctx.AEV_Materials.findFfmpeg(), "C:\\Tools\\ffmpeg\\bin/ffmpeg.exe");
});

test("es3check 拦截 AE 2026 ExtendScript 解析不了的字符类 \\\\/ 正则", () => {
  const dir = mkdtempSync(join(tmpdir(), "dreamengine-es3-"));
  const file = join(dir, "slash-in-class.jsx");
  try {
    writeFileSync(file, "var x = value.replace(/[\\\\/]+$/, \"\");\n", "utf8");
    const run = spawnSync(
      process.execPath,
      [join(ROOT, "tools", "es3check.mjs"), file],
      { encoding: "utf8" }
    );
    assert.equal(run.status, 1,
      "es3check 应把 /[\\\\/]/ 判为 AE 2026 ExtendScript 语法错误\n" + run.stdout);
    assert.match(run.stdout, /regex-slash-in-class/);
  } finally {
    rmSync(file, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- 3. previewgen ---------- */

test("previewgen 的容量规划使用 2x2、720px 与 24 帧", () => {
  const ctx = loadModules([
    `${ENGINE}/render_config.jsx`,
    `${ENGINE}/previewgen.jsx`,
  ]);
  const gen = ctx.AEV_PreviewGen;

  const full = gen.plan(4);
  assert.equal(full.sheets, 1);
  assert.equal(full.perSheet, 4);
  assert.equal(full.frames, 24);
  assert.equal(full.totalRenders, 24);

  const overshoot = gen.plan(5);
  assert.equal(overshoot.sheets, 2);
  assert.equal(overshoot.totalRenders, 48);

  assert.equal(gen.plan(0).sheets, 0);

  const conf = gen.config();
  assert.equal(conf.contactSheet.cellSize, 720);
  assert.equal(conf.contactSheet.columns, 2);
  assert.equal(conf.contactSheet.width, 1440);
  assert.equal(conf.contactSheet.height, 1440);
  assert.equal(conf.animatedPreview.frameCount, 24);
  assert.equal(conf.animatedPreview.fps, 24);
});

test("previewgen 在模板列表缺失 PNG 时尝试内置 Hidden PNG 模板", () => {
  const ctx = loadModules([`${ENGINE}/previewgen.jsx`]);
  const gen = ctx.AEV_PreviewGen;
  assert.equal(gen.pngTemplate({ templates: ["Lossless", "PNG Sequence"] }), "PNG Sequence");
  assert.equal(gen.pngTemplate({ templates: ["无损", "高品质"] }), null);

  const calls = [];
  const outputModule = {
    templates: ["Lossless", "高品质"],
    applyTemplate(name) {
      calls.push(name);
      if (name !== "_HIDDEN Legacy PNG Sequence") throw new Error("not available");
    },
  };
  assert.equal(gen.applyPngTemplate(outputModule), "_HIDDEN Legacy PNG Sequence");
  assert.ok(calls.includes("_HIDDEN Legacy PNG Sequence"));

  const source = read(`${ENGINE}/previewgen.jsx`);
  assert.match(source, /throw new Error\("no_png_template"\)/);
});

test("previewgen 的临时合成清理不依赖 undo", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  assert.doesNotMatch(code, /\.copyToComp\(/);
  assert.match(code, /finally \{/);
  assert.match(code, /cells\[c\]\.remove\(\)/);
  assert.match(code, /queueItem\.remove\(\)/);
  assert.match(code, /cleanupArtifacts\(!!targetComp\)/);
});

test("渲染结束后只清内部对象，不删除预览文件", () => {
  const removed = [];
  let disposed = 0;
  function CompItem(name) {
    this.name = name;
  }
  CompItem.prototype.remove = function remove() {
    removed.push(this.name);
  };
  function FootageItem(name, path) {
    this.name = name;
    this.mainSource = { file: { name, fsName: path } };
  }
  FootageItem.prototype.remove = function remove() {
    removed.push(this.name);
  };

  const items = [
    new CompItem("DE_asset_photo_128"),
    new CompItem("DE_cell_000_00"),
    new CompItem("用户自己的合成"),
    new FootageItem("batch_000_0000.png", "C:/DreamEngine/data/thumbs/batch_000_0000.png"),
    new FootageItem("batch_1107_0000.png", "C:/DreamEngine/data/thumbs/batch_1107_0000.png"),
    new FootageItem("batch_999_0000.png", "C:/Media/batch_999_0000.png"),
  ];
  const app = {
    project: {
      numItems: items.length,
      item(index) {
        return items[index - 1];
      },
    },
  };
  const ctx = loadModules([`${ENGINE}/previewgen.jsx`], {
    app,
    CompItem,
    FootageItem,
    AEV_Assets: {
      dispose() {
        disposed++;
      },
    },
  });
  const report = JSON.parse(ctx.AEV_PreviewGen.cleanupArtifacts());
  assert.equal(report.removed, 4);
  assert.deepEqual(removed, [
    "batch_1107_0000.png",
    "batch_000_0000.png",
    "DE_cell_000_00",
    "DE_asset_photo_128",
  ]);
  assert.equal(disposed, 1);
});

test("清理会删除模板工程留下的额外 PNG 渲染队列项", () => {
  const removed = [];
  const comp = { name: "DE_RENDER_TARGET" };
  const items = [
    {
      comp,
      remove() { removed.push("template"); },
    },
    {
      comp,
      remove() { removed.push("duplicate"); },
    },
  ];
  const app = {
    project: {
      numItems: 0,
      item() { return null; },
      renderQueue: {
        numItems: items.length,
        item(index) { return items[index - 1]; },
      },
    },
  };
  const ctx = loadModules([`${ENGINE}/previewgen.jsx`], {
    app,
    CompItem: function CompItem() {},
    FootageItem: function FootageItem() {},
  });
  const report = JSON.parse(ctx.AEV_PreviewGen.cleanupArtifacts());
  assert.deepEqual(removed, ["duplicate"]);
  assert.equal(report.removed, 1);
});

test("模板专用 AE 清理只保留 DE_RENDER_TARGET 合成", () => {
  const removed = [];
  function CompItem(name) { this.name = name; }
  CompItem.prototype.remove = function remove() { removed.push(this.name); };
  function FootageItem(name) {
    this.name = name;
    this.mainSource = { file: { name, fsName: "C:/temp/" + name } };
  }
  FootageItem.prototype.remove = function remove() { removed.push(this.name); };
  const items = [
    new CompItem("DE_RENDER_TARGET"),
    new FootageItem("bg"),
    new FootageItem("template_render_[0000-0002].png"),
  ];
  const app = {
    project: {
      numItems: items.length,
      item(index) { return items[index - 1]; },
      renderQueue: { numItems: 1, item() { return null; } },
    },
  };
  const ctx = loadModules([`${ENGINE}/previewgen.jsx`], { app, CompItem, FootageItem });
  const report = JSON.parse(ctx.AEV_PreviewGen.cleanupArtifacts(true));
  assert.deepEqual(removed.sort(), ["bg", "template_render_[0000-0002].png"]);
  assert.equal(report.removed, 2);
});

test("Lumetri 颜色用饱和度调整替代渲染（真渲会挂死 AE）", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;
  assert.equal(recipe.isSurrogate("ADBE Lumetri"), true);
  assert.equal(recipe.effectNameFor("ADBE Lumetri"), "ADBE HUE SATURATION");
  const steps = recipe.stepsFor("ADBE Lumetri");
  assert.ok(steps && steps.length > 0, "替代方案要有参数");
  assert.ok(steps[0].names.includes("主饱和度"), "用饱和度代表 Lumetri");

  // 普通效果不受影响
  assert.equal(recipe.isSurrogate("ADBE Glo2"), false);
  assert.equal(recipe.effectNameFor("ADBE Glo2"), "ADBE Glo2");
  assert.equal(recipe.stepsFor("ADBE Glo2"), recipe.recipes["ADBE Glo2"]);
});

test("viewmodel 把 Lumetri 留在候选里（走替代方案），但排除会挂死的效果", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  // Lumetri 有替代方案，可以渲染
  assert.equal(view.isExcludable({ matchName: "ADBE Lumetri", category: "颜色校正" }), false);
  // 这些是真会挂死的
  assert.equal(view.isExcludable({ matchName: "ADBE Echo", category: "时间" }), true);
  assert.equal(view.isExcludable({ matchName: "ADBE AudWave", category: "" }), true);
  assert.equal(view.isExcludable({ matchName: "CC Hair", category: "模拟" }), true);
});

test("配方覆盖常用内置效果，每条都带参数名与值", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipes = ctx.AEV_Recipe.recipes;
  const keys = Object.keys(recipes);
  assert.ok(keys.length >= 45, `配方数量应 ≥ 45，实际 ${keys.length}`);
  for (const key of keys) {
    const steps = recipes[key];
    assert.ok(Array.isArray(steps) && steps.length > 0, `${key} 配方为空`);
    for (const step of steps) {
      assert.ok(step.names && step.names.length >= 1, `${key} 缺参数名`);
      assert.notEqual(step.value, undefined, `${key} 缺参数值`);
      for (const name of step.names) {
        assert.equal(typeof name, "string");
        assert.ok(name.length > 0, `${key} 有空白参数名`);
      }
    }
  }

  // 参数名必须与本机真实名字一致：
  //   ADBE 内置效果在中文界面下返回中文，CC 系列是第三方插件风格、始终返回英文。
  assert.ok(recipes["ADBE Gaussian Blur 2"][0].names.includes("模糊度"));
  assert.ok(recipes["CC Radial Blur"][0].names.includes("Amount"));
});

test("previewgen 用 24fps 合成时间轴生成 1 秒预览", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  assert.match(code, /var CELL_FPS = 24;/);
  assert.match(code, /var durationSeconds = frames \/ CELL_FPS;/);
  assert.match(code, /queueItem\.timeSpanDuration = durationSeconds;/);
  assert.doesNotMatch(code, /timeSpanDuration = frames \/ fps/);
  assert.match(code, /asset\.duration = Math\.max/);
});

test("previewgen 把队列时间段限制在合成范围内，避免 AE 空白帧警告", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  assert.match(code, /displayStartTime/);
  assert.match(code, /neededEnd/);
  assert.match(code, /durationSeconds = Math\.min/);
});

test("previewgen 渲染前清掉同名历史帧", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  assert.match(code, /getFiles\(baseName \+ "_\*\.png"\)/);
});

test("previewgen 的标准素材尺寸必须是整数（AE 2021 addSolid 硬要求）", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  // addSolid(color, name, width, height, pixelAspect)：宽高不能是小数
  assert.doesNotMatch(
    code,
    /addSolid\([^)]*,\s*size \*/,
    "addSolid 的尺寸参数不得直接乘以比例，必须先 Math.round",
  );
  assert.match(code, /Math\.round\(size \* 0\.59\)/);
  assert.match(code, /Math\.round\(size \* 0\.23\)/);
});

test("manifest v2 同时支持单文件与帧序列", () => {
  const source = read(`${ENGINE}/previewgen.jsx`);
  assert.match(source, /"version":2/);
  assert.match(source, /"frameSrc":/);
  assert.match(source, /"src":/);
});

/* ---------- 4. store ---------- */

test("store 的写权限自检走 app.preferences，不再使用不存在的 app.settings", () => {
  const code = stripComments(read(`${ENGINE}/store.jsx`));
  assert.doesNotMatch(code, /app\.settings/);
  assert.match(code, /app\.preferences\.getPrefAsLong/);
  assert.match(code, /Pref_SCRIPTING_FILE_NETWORK_SECURITY/);
});

/** 最小内存文件系统，用来在 node 里跑 store.jsx 的写探测 */
function makeFsMock(allowWrite) {
  const written = new Set();
  class FileMock {
    constructor(path) {
      this.path = path;
      this.exists = written.has(path);
    }
    get fsName() {
      return this.path;
    }
    get parent() {
      return new (class {
        constructor(p) {
          this.fsName = p;
          this.exists = true;
        }
        create() {
          return true;
        }
      })(this.path.replace(/\/[^/]*$/, ""));
    }
    open() {
      if (!allowWrite) return false;
      written.add(this.path);
      this.exists = true;
      return true;
    }
    write() {}
    close() {}
    remove() {
      written.delete(this.path);
      this.exists = false;
      return true;
    }
  }
  class FolderMock {
    constructor(path) {
      this.fsName = path;
      this.exists = true;
    }
    create() {
      return true;
    }
  }
  FolderMock.myDocuments = { fsName: "C:/docs" };
  return { File: FileMock, Folder: FolderMock, written };
}

test("store 写权限以实际写文件为准，首选项只做快速否决", () => {
  const cases = [
    { pref: -1, allowWrite: true, expected: 1, label: "首选项读不到但能写" },
    { pref: 0, allowWrite: true, expected: 0, label: "首选项明确关闭" },
    { pref: 1, allowWrite: false, expected: 0, label: "首选项开着但写不进去" },
    { pref: null, allowWrite: false, expected: null, label: "两层都无法判定" },
  ];
  for (const item of cases) {
    const fs = makeFsMock(item.allowWrite);
    const app =
      item.pref === null
        ? {}
        : { preferences: { getPrefAsLong: () => item.pref } };
    const ctx = loadModules([`${ENGINE}/store.jsx`], {
      app,
      File: fs.File,
      Folder: fs.Folder,
    });
    assert.equal(
      ctx.AEV_Store.writePermission(),
      item.expected,
      `${item.label} 应返回 ${item.expected}`,
    );
  }
});

test("store 把所有数据写在 我的文档/DreamEngine 下", () => {
  const source = read(`${ENGINE}/store.jsx`);
  assert.match(source, /var ROOT_NAME = "DreamEngine";/);
  assert.match(source, /Folder\.myDocuments\.fsName/);
});

test("store 写入后保留 AE File.rename 指向的新文件", () => {
  const fs = makeFsMock(true);
  fs.File.prototype.rename = function (dest) {
    fs.written.delete(this.path);
    this.path = dest;
    fs.written.add(dest);
    return true;
  };
  const { AEV_Store: store } = loadModules([`${ENGINE}/store.jsx`], fs);
  for (const phase of ["opening", "rendering"]) {
    const result = store.writeText("templates/test/progress.json", JSON.stringify({ phase }));
    assert.match(result, /^OK:/);
    assert.deepEqual([...fs.written], ["C:/docs/DreamEngine/templates/test/progress.json"]);
  }
});

/* ---------- 5. bridge 加载顺序 ---------- */

test("bridge 只加载面板需要的只读预览模块", () => {
  const source = read("cep/com.dreamengine.panel/js/bridge.js");
  const order = ["render_config", "store", "names", "assets", "recipe", "previewgen", "catalog"].map(
    (name) => source.indexOf(`engine/${name}.jsx`),
  );
  for (const index of order) assert.notEqual(index, -1, "加载清单缺少模块");
  for (let i = 1; i < order.length; i++) {
    assert.ok(order[i] > order[i - 1], "engine 模块顺序必须满足依赖（config → store → names → assets → recipe → previewgen）");
  }
  assert.doesNotMatch(source, /engine\/queue\.jsx/, "面板不应加载渲染队列模块");
});

/* ---------- names.jsx ---------- */

test("names 解析 TSV 并跳过表头", () => {
  const ctx = loadModules([`${ENGINE}/names.jsx`]);
  const names = ctx.AEV_Names;
  const tsv = [
    "matchName\tnameEn\tnameZh\tcategoryEn\tcategoryZh\tpluginHint\tnameZhSource",
    "ADBE Gaussian Blur 2\tGaussian Blur\t高斯模糊\tBlur & Sharpen\t模糊和锐化\t内置\thelpx",
    "S_Glow\tS_Glow\t\tSapphire\tSapphire\tSapphire\tcommunity",
  ].join("\n");
  const rows = names.parseTsv(tsv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].matchName, "ADBE Gaussian Blur 2");
  assert.equal(rows[0].nameZh, "高斯模糊");
  assert.equal(rows[1].nameZh, "");

  const index = names.buildIndex(rows);
  assert.equal(names.resolve(index, "ADBE Gaussian Blur 2", "x", "zh").name, "高斯模糊");
  assert.equal(names.resolve(index, "ADBE Gaussian Blur 2", "x", "en").name, "Gaussian Blur");
  // 第三方无中文时：中文模式回退英文，不机翻
  assert.equal(names.resolve(index, "S_Glow", "x", "zh").name, "S_Glow");
});

test("names 对表外效果走 L-C 兜底，显示本机名", () => {
  const ctx = loadModules([`${ENGINE}/names.jsx`]);
  const names = ctx.AEV_Names;
  const index = names.buildIndex([]);
  const resolved = names.resolve(index, "XX Unknown", "本机显示名", "zh");
  assert.equal(resolved.name, "本机显示名");
  assert.equal(resolved.level, "fallback");
  assert.equal(resolved.source, "local");
});

test("names 覆盖率统计命中与未命中", () => {
  const ctx = loadModules([`${ENGINE}/names.jsx`]);
  const names = ctx.AEV_Names;
  const index = names.buildIndex([{ matchName: "A", nameEn: "A" }, { matchName: "B", nameEn: "B" }]);
  const report = names.coverage(index, ["A", "B", "C", "D"]);
  assert.equal(report.total, 4);
  assert.equal(report.hit, 2);
  assert.equal(report.miss, 2);
  assert.equal(report.ratio, 50);
  assert.deepEqual(Array.from(report.missSamples), ["C", "D"]);
});

/* ---------- recipe 场景与指纹 ---------- */

test("recipe 按效果类型推断场景，文本类落 text", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;
  assert.equal(recipe.sceneFor("ADBE Text Animator"), "text");
  assert.equal(recipe.sceneFor("Anything", "文本"), "text");
  assert.equal(recipe.sceneFor("ADBE 3D Tracker", "3D 通道"), "3d-camera");
  assert.equal(recipe.sceneFor("ADBE Stroke"), "shape-mask");
  assert.equal(recipe.sceneFor("CC Radial Blur", "模糊和锐化"), "footage-2d");
  assert.equal(recipe.sceneFor("Anything", "音频"), "no-preview");
  assert.equal(recipe.sceneFor("Anything", "表达式控制"), "no-preview");
});

test("转场类效果单独识别：Sapphire / 复数 Transitions 分类走 transition 场景", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;
  // 插件转场需要前景 + 背景两层，且背景要换成第二张照片
  assert.equal(recipe.sceneFor("S_Glow", "Sapphire Transitions"), "transition");
  assert.equal(recipe.sceneFor("RG Transition", "Transitions"), "transition");
  assert.equal(recipe.isSapphireTransition("S_Glow", "Sapphire Transitions"), true);
  // AE 内置转场的分类是单数 Transition，不是插件转场，不能误判
  assert.equal(recipe.sceneFor("ADBE Linear Wipe", "Transition"), "footage-2d");
});

test("两层输入类效果单独识别，不能落到 footage-2d", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;
  // 这些效果在单层合成里「加上了但画面不变」，必须补第二图层
  for (const matchName of [
    "ADBE Displacement Map",
    "ADBE Compound Blur",
    "ADBE Set Matte3",
    "ADBE Calculations",
    "CC Composite",
    "CC Vector Blur",
    "ADBE Gradient Wipe",
  ]) {
    assert.equal(recipe.sceneFor(matchName), "two-layer-input", `${matchName} 应判为两层输入`);
  }
  // 只生成部分内容、留白要露出下层画面的
  for (const matchName of ["ADBE Fill", "ADBE Ramp", "ADBE 4ColorGradient", "ADBE Scribble Fill"]) {
    assert.equal(recipe.sceneFor(matchName), "adjustment", `${matchName} 应判为调整层`);
  }
});

test("场景布局描述准确：两层输入要背景+图案，转场第二输入用第二张照片", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;

  const two = recipe.layoutFor("two-layer-input");
  assert.equal(two.needBg, true);
  assert.equal(two.needSource, true);
  assert.equal(two.base, "photo");
  assert.equal(two.sourceKind, "pattern", "置换/复合模糊类仍用高对比图案");

  const transition = recipe.layoutFor("transition");
  assert.equal(transition.base, "photo");
  assert.equal(transition.needBg, true);
  assert.equal(transition.needSource, true);
  assert.equal(transition.sourceKind, "photo-alt", "转场第二输入用另一张照片");

  const adj = recipe.layoutFor("adjustment");
  assert.equal(adj.needBg, true);
  assert.equal(adj.needSource, false);

  const plain = recipe.layoutFor("footage-2d");
  assert.equal(plain.needBg, false);
  assert.equal(plain.needSource, false);

  // 未知场景必须退化成最保守的单层布局，不能返回 undefined
  const unknown = recipe.layoutFor("no-such-scene");
  assert.equal(unknown.base, "photo");
  assert.equal(unknown.needBg, false);
  assert.equal(unknown.needSource, false);
  assert.equal(unknown.sourceKind, "pattern");
});

test("bindLayers 只碰图层选择器，不动其它参数", () => {
  const types = { LAYER_INDEX: 6413, OneD: 6410, COLOR: 6411, CHECKBOX: 6416, TWO_D: 6412 };
  const ctx = loadModules([`${ENGINE}/recipe.jsx`], { PropertyValueType: types });
  const recipe = ctx.AEV_Recipe;

  const touched = [];
  function prop(name, type) {
    return {
      name,
      propertyValueType: type,
      numProperties: 0,
      setValue: (v) => touched.push(name + "=" + v),
    };
  }
  const group = {
    numProperties: 2,
    property: (i) =>
      [
        prop("置换图层", types.LAYER_INDEX),
        prop("最大水平置换", types.OneD),
      ][i - 1],
  };

  const bound = recipe.bindLayers(group, 2);
  assert.equal(bound, 1, "只应绑定 1 个图层选择器");
  assert.deepEqual(touched, ["置换图层=2"]);
});

test("recipe 场景到素材类型映射完整", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;
  assert.equal(recipe.assetKindFor("text"), "text");
  assert.equal(recipe.assetKindFor("solid-2d"), "solid");
  assert.equal(recipe.assetKindFor("shape-mask"), "shape");
  // 其余场景先用复合画面顶上（转场前景也是 photo，第二输入另算 sourceKind）
  for (const scene of ["footage-2d", "adjustment", "two-layer-input", "transition", "3d-camera"]) {
    assert.equal(recipe.assetKindFor(scene), "photo");
  }
});

test("缓存指纹随配方版本与素材版本变化，且不包含 AE 版本", () => {
  const ctx = loadModules([`${ENGINE}/recipe.jsx`]);
  const recipe = ctx.AEV_Recipe;
  const a = recipe.cacheKey("ADBE Glo2", "photo-v3", 256, 6);
  const b = recipe.cacheKey("ADBE Glo2", "photo-v3", 256, 6);
  const c = recipe.cacheKey("ADBE Glo2", "photo-v3", 256, 12);
  const d = recipe.cacheKey("ADBE Glo2", "photo-v4", 256, 6);
  assert.equal(a, b, "同输入必须同指纹");
  assert.notEqual(a, c, "帧数变化要换指纹");
  assert.notEqual(a, d, "素材版本变化要换指纹");
  assert.match(a, /^[0-9a-z]+$/);
});

/** 只读文件系统的 mock，用于在 node 里跑 previewgen.staleList */
function makeReadFs(text) {
  class FileMock {
    constructor(p) {
      this.path = p;
      this.exists = true;
      this.encoding = "";
      this._lines = text.split(/\r?\n/);
      this._cursor = 0;
    }
    get fsName() {
      return this.path;
    }
    open() {
      return true;
    }
    get eof() {
      return this._cursor >= this._lines.length;
    }
    readln() {
      const line = this._lines[this._cursor];
      this._cursor++;
      return line;
    }
    close() {}
  }
  return FileMock;
}

test("staleList 按指纹判定过期，不按 AE 版本跳过条目", () => {
  const header = "matchName\tsheet\tcell\tframes\tframeTemplate\tkey";
  // 先算出一条「当前配方下仍然有效」的真指纹
  const seed = loadModules([
    `${ENGINE}/render_config.jsx`,
    `${ENGINE}/recipe.jsx`,
    `${ENGINE}/previewgen.jsx`,
  ]);
  const cellSize = seed.AEV_PreviewGen.config().contactSheet.cellSize;
  const goodKey = seed.AEV_PreviewGen.itemKey("CC Lens", cellSize, 6);
  assert.ok(goodKey && goodKey.length > 0, "指纹不应为空");

  const tsv = [
    header,
    `CC Lens\t1\t0\t6\tthumbs/batch_001_%04d.png\t${goodKey}\t23`,
    "ADBE Glo2\t1\t1\t6\tthumbs/batch_001_%04d.png\tdeadbeef\t23",
    "ADBE Twirl\t1\t2\t6\tthumbs/batch_001_%04d.png\t\t23",
    "ADBE Twist\t1\t3\t6\tthumbs/batch_001_%04d.png\tdeadbeef\t21",
  ].join("\n");

  const ctx = loadModules(
    [`${ENGINE}/render_config.jsx`, `${ENGINE}/recipe.jsx`, `${ENGINE}/previewgen.jsx`],
    { File: makeReadFs(tsv), app: { version: "23.6.0" } },
  );
  const report = JSON.parse(ctx.AEV_PreviewGen.staleList("X:/ext"));
  assert.equal(report.checked, 4);
  assert.deepEqual(report.stale, ["ADBE Glo2", "ADBE Twist"], "旧 AE 版本的缓存也按指纹检查");
});

test("writeManifest 同步写 previews.tsv，供 AE 侧校验缓存", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  // ExtendScript 没有 JSON.parse，校验只能在 AE 侧读 TSV 做
  assert.match(code, /data\/previews\.tsv/);
  assert.match(code, /indexRows/);
  assert.match(code, /function itemKey/);
  assert.match(code, /function staleList/);
  assert.doesNotMatch(code, /aeMajor/);
});

test("writeManifest 保留旧条目指纹，只给新渲染条目计算新指纹", () => {
  const written = {};
  function FileMock(path) {
    this.path = String(path);
    this.exists = true;
    this.fsName = this.path;
    this.text = "";
  }
  FileMock.prototype.open = () => true;
  FileMock.prototype.write = function write(text) {
    this.text += String(text);
    written[this.path] = this.text;
  };
  FileMock.prototype.close = () => {};
  FileMock.prototype.remove = () => true;

  const ctx = loadModules(
    [
      `${ENGINE}/render_config.jsx`,
      `${ENGINE}/recipe.jsx`,
      `${ENGINE}/assets.jsx`,
      `${ENGINE}/previewgen.jsx`,
    ],
    { File: FileMock },
  );
  const tsv = [
    "CC Lens\t1\t0\t36\tthumbs/batch_001_%04d.png\t23\told-key",
    "ADBE Glo2\t1\t1\t36\tthumbs/batch_001_%04d.png\t23\t",
  ].join("\n");
  const report = JSON.parse(ctx.AEV_PreviewGen.writeManifest(tsv, "X:/ext", ""));
  assert.equal(report.status, "ok");

  const manifest = JSON.parse(written["X:/ext/data/manifest.json"]);
  assert.equal(manifest.items[0].key, "old-key");
  assert.ok(manifest.items[1].key && manifest.items[1].key !== "old-key");
  assert.equal(manifest.items[0].fps, 24);
  assert.equal(manifest.items[0].duration, 1.5);
  assert.equal(manifest.items[0].effectPreviewVersion, 2);
  const index = written["X:/ext/data/previews.tsv"].split(/\r?\n/);
  assert.equal(index[1].split("\t")[5], "old-key");
});

test("L1 包里的 manifest 与 previews.tsv 条目一致，且都带指纹", () => {
  const manifest = JSON.parse(read("dist/L1/manifest.json"));
  const lines = read("dist/L1/previews.tsv").trim().split(/\r?\n/);
  const header = lines.shift().split("\t");
  assert.deepEqual(header.slice(0, 6), [
    "matchName",
    "sheet",
    "cell",
    "frames",
    "frameTemplate",
    "key",
  ]);
  assert.equal(lines.length, manifest.items.length, "两份索引的条目数必须一致");

  const byName = new Map(manifest.items.map((item) => [item.matchName, item]));
  let renderFrameKept = 0;
  for (const item of manifest.items) {
    assert.ok(item.key && item.key.length > 0, `${item.matchName} 缺指纹`);
  }
  for (const line of lines) {
    const cells = line.split("\t");
    const item = byName.get(cells[0]);
    assert.ok(item, `previews.tsv 里的 ${cells[0]} 不在 manifest 中`);
    assert.ok(cells[5] && cells[5].length > 0, `${cells[0]} 在 previews.tsv 里缺指纹`);
    assert.equal(cells[5], item.key, `${cells[0]} 两份索引的指纹必须一致`);

    // frames 列是**渲染帧数**，manifest 的 frames 是存储帧数。
    // 打包把静态格子从 6 帧压成 1 帧后，渲染帧数必须保留下来——
    // 否则 staleList 会拿 1 帧去比对按 6 帧算的指纹，把有效预览全判成过期。
    const renderFrames = Number(cells[3]);
    const storedFrames = item.frames || 1;
    assert.ok(renderFrames >= storedFrames, `${cells[0]} 渲染帧数不应小于存储帧数`);
    if (renderFrames > 1) renderFrameKept++;
  }
  assert.ok(renderFrameKept > 0, "previews.tsv 里应当记着渲染帧数（多帧渲染的条目）");
});

/* ---------- assets / catalog 静态契约 ---------- */

test("assets 按类型生成五套素材并复用缓存", () => {
  const code = stripComments(read(`${ENGINE}/assets.jsx`));
  assert.match(code, /var VERSION = "photo-v5";/);
  assert.match(code, /function buildPhoto/);
  assert.match(code, /function buildText/);
  assert.match(code, /function buildSolid/);
  assert.match(code, /function buildShape/);
  // 两层输入类效果需要高对比图案当第二输入
  assert.match(code, /function buildPattern/);
  assert.match(code, /resolvedKind === "pattern"/);
  // 转场预览需要和 photo 明显不同的第二张照片
  assert.match(code, /function buildPhotoAlt/);
  assert.match(code, /resolvedKind === "photo-alt"/);
  // 导入的 GIF 是带时间轴的 footage：延长 outPoint 后还要循环，否则停在最后一帧
  assert.match(code, /function loopAnimatedFootage/);
  assert.match(code, /layer\.timeRemapEnabled = true;/);
  assert.match(code, /loopOut\("cycle"\)/);
  assert.match(code, /cache\[key\(kind, size, background\)\] = \{ item: comp, deps: deps \|\| \[\] \};/);
  assert.match(code, /function dispose\(\)/);
  assert.match(code, /entry\.item\.remove\(\)/);
});

test("photo-alt 是独立素材：暖色第二画面，供转场后景使用", () => {
  class PropMock {
    constructor() { this.value = [0, 0, 0]; }
    setValue(value) { this.value = value; }
  }
  class LayerMock {
    constructor(kind) { this.kind = kind; this.transform = {}; }
    property(name) {
      if (name === "ADBE Transform Group") {
        const transform = this.transform;
        return {
          property(propName) {
            if (!transform[propName]) transform[propName] = new PropMock();
            return transform[propName];
          },
        };
      }
      if (name === "ADBE Mask Parade") {
        return { addProperty: () => ({ property: () => ({ setValue() {} }) }) };
      }
      if (name === "ADBE Text Properties") {
        return { property: () => ({ value: {}, setValue() {} }) };
      }
      return new PropMock();
    }
    moveToEnd() {}
  }
  class CompMock {
    constructor(name) { this.name = name; this.created = []; }
    get numLayers() { return this.created.length; }
    get layers() {
      const self = this;
      return {
        addSolid(color, name) {
          const layer = new LayerMock("solid:" + name);
          self.created.push(layer);
          return layer;
        },
        addText() {
          const layer = new LayerMock("text");
          self.created.push(layer);
          return layer;
        },
      };
    }
  }

  const ctx = loadModules([`${ENGINE}/assets.jsx`], {
    Shape: class Shape {},
    app: {
      project: {
        items: {
          addComp: (name) => new CompMock(name),
        },
      },
    },
  });

  const alt = ctx.AEV_Assets.getFresh("photo-alt", 64);
  assert.equal(alt.name, "DE_asset_photo_alt_64");
  // 暖色底 + 4 根竖条 + 圆 + 文字，和 photo 的层数/内容都不同
  assert.ok(alt.numLayers >= 6, "photo-alt 应有底、竖条、圆和文字");

  const plain = ctx.AEV_Assets.getFresh("photo", 64);
  assert.equal(plain.name, "DE_asset_photo_64");
  assert.notEqual(alt.name, plain.name);
});

test("photo 背景优先使用随包默认图，特殊素材仍保持专用类型", () => {
  class FileMock {
    constructor(path) {
      this.fsName = String(path || "").replace(/\\/g, "/");
      this.exists = this.fsName === "C:/ext/assets/preview-default.png";
    }
  }
  const ctx = loadModules([`${ENGINE}/assets.jsx`], { File: FileMock });
  const assets = ctx.AEV_Assets;
  assert.equal(
    assets.resolveBackground("photo", "C:/ext"),
    "C:/ext/assets/preview-default.png",
  );
  assert.equal(assets.resolveBackground("text", "C:/ext"), "");
  assert.equal(assets.resolveBackground("", "C:/ext"), "");
});

test("getFresh 导入的背景 footage 可以按批单独释放", () => {
  const removed = [];
  class FileMock {
    constructor(path) {
      this.path = String(path || "").replace(/\\/g, "/");
      this.fsName = this.path;
      this.exists = /preview-default\.png$/.test(this.path);
    }
  }
  class ImportOptionsMock {
    constructor(file) { this.file = file; }
  }
  function FootageMock(name) {
    this.name = name;
    this.width = 1920;
    this.height = 1080;
    this.duration = 0.1;
    this.frameRate = 30;
    this.mainSource = { isStill: true, file: { name, fsName: name } };
  }
  FootageMock.prototype.remove = function remove() { removed.push(this.name); };
  function LayerMock() {}
  LayerMock.prototype.property = function property() { return { property: () => ({ setValue() {} }) }; };
  function CompMock(name) {
    this.name = name;
    this.numLayers = 0;
  }
  CompMock.prototype.layers = {
    add() { return new LayerMock(); },
  };
  CompMock.prototype.remove = function remove() { removed.push(this.name); };
  let imported = 0;
  const ctx = loadModules([`${ENGINE}/assets.jsx`], {
    File: FileMock,
    ImportOptions: ImportOptionsMock,
    app: {
      project: {
        importFile() { imported++; return new FootageMock("bg-" + imported); },
        items: { addComp: (name) => new CompMock(name) },
      },
    },
  });
  const assets = ctx.AEV_Assets;
  const first = assets.getFresh("photo", 64, "C:/ext/assets/preview-default.png");
  const second = assets.getFresh("photo", 64, "C:/ext/assets/preview-default.png");
  assert.equal(imported, 2, "每次 getFresh 都要导入一份独立背景");
  assert.notEqual(first, second);
  assert.equal(assets.disposeTemporary(), 2, "两批导入的 footage 都应被移除");
  assert.deepEqual(removed, ["bg-1", "bg-2"]);
  assert.equal(assets.disposeTemporary(), 0, "重复释放不应报错或重复移除");
  assert.equal(removed.length, 2);
});

test("专用渲染实例按批清 AE 图像缓存与撤销栈", () => {
  const purged = [];
  const ctx = loadModules([`${ENGINE}/assets.jsx`], {
    app: { purge: (target) => purged.push(target) },
    PurgeTarget: { IMAGE_CACHES: "image", UNDO_CACHES: "undo", ALL_CACHES: "all" },
  });
  assert.equal(ctx.AEV_Assets.purgeCaches(), true);
  assert.deepEqual(purged, ["image", "undo"], "只清内存缓存，不清磁盘缓存");
});

test("cleanupArtifacts 只在专用模板工程里清 AE 缓存", () => {
  const purged = [];
  const app = {
    project: {
      numItems: 0,
      item() { return null; },
      renderQueue: { numItems: 0, item() { return null; } },
    },
  };
  const ctx = loadModules([`${ENGINE}/previewgen.jsx`], {
    app,
    CompItem: function CompItem() {},
    FootageItem: function FootageItem() {},
    AEV_Assets: { dispose() {}, purgeCaches() { purged.push(1); } },
  });
  ctx.AEV_PreviewGen.cleanupArtifacts(false);
  assert.equal(purged.length, 0, "用户正在用的 AE 不能被清缓存");
  ctx.AEV_PreviewGen.cleanupArtifacts(true);
  assert.equal(purged.length, 1, "专用模板工程每批结束应清一次");
});

test("面板预览缓存有上限，并在离开预览视图/面板隐藏时释放", () => {
  const lib = stripComments(read("cep/com.dreamengine.panel/js/library.js"));
  assert.match(lib, /var FRAME_IMAGE_LIMIT = \d+/, "帧图预加载缓存必须有条数上限");
  assert.match(lib, /frameImageOrder\.shift\(\)/, "超过上限时要淘汰最旧的帧图");
  assert.match(lib, /var PREVIEW_DATA_CACHE_MAX_CHARS = \d+ \* 1024 \* 1024/,
    "外部预览 base64 缓存必须有字节预算");
  assert.match(lib, /delete state\.previewDataCache\[oldest\]/, "超出预算时要淘汰最旧的 base64");
  assert.match(lib, /function clearPreviewCaches\(\)/);
  assert.match(lib, /if \(document\.hidden\) \{[\s\S]{0,200}clearPreviewCaches\(\)/,
    "面板隐藏时应释放预览缓存");
  assert.match(lib, /view === "curve" \|\| view === "materials"\) clearPreviewCaches\(\)/,
    "切到曲线/素材库时应释放预览缓存");
});

test("预设与效果批量渲染结束时释放 getFresh 导入的素材", () => {
  const preset = stripComments(read(`${ENGINE}/preset_preview.jsx`));
  const gen = stripComments(read(`${ENGINE}/previewgen.jsx`));
  assert.match(preset, /AEV_Assets\.disposeTemporary\(\)/);
  assert.match(gen, /AEV_Assets\.disposeTemporary\(\)/);
  assert.match(preset, /AEV_Assets\.purgeCaches\(\)/);
  assert.match(gen, /AEV_Assets\.purgeCaches\(\)/);
});

test("自定义效果背景只改变通用画面类效果的缓存指纹", () => {
  function FileMock(path) {
    this.path = String(path);
    this.exists = /\.png$/i.test(this.path);
    this.fsName = this.path;
    this.length = 4096;
    this.modified = { getTime: () => 123456 };
  }
  const ctx = loadModules(
    [
      `${ENGINE}/render_config.jsx`,
      `${ENGINE}/recipe.jsx`,
      `${ENGINE}/assets.jsx`,
      `${ENGINE}/previewgen.jsx`,
    ],
    { File: FileMock },
  );
  const gen = ctx.AEV_PreviewGen;
  const photoDefault = gen.itemKey("ADBE Glo2", 128, 6, "");
  const photoCustom = gen.itemKey("ADBE Glo2", 128, 6, "C:/Backgrounds/custom.png");
  const textDefault = gen.itemKey("ADBE Numbers2", 128, 6, "");
  const textCustom = gen.itemKey("ADBE Numbers2", 128, 6, "C:/Backgrounds/custom.png");
  assert.notEqual(photoDefault, photoCustom);
  assert.equal(textDefault, textCustom, "文字类效果仍使用专用文字素材");
});

test("AE 面板顶栏去掉 Logo 详情入口，四视图切换整行居中", () => {
  const html = read("cep/com.dreamengine.panel/index.html");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const about = read("cep/com.dreamengine.panel/js/about.js");

  assert.doesNotMatch(html, /id="brandMark"/);
  assert.doesNotMatch(html, /class="brand-mark"/);
  assert.match(html, /<header class="topbar">\s*<span class="brand-name">DreamEngine<\/span>\s*<nav class="view-switch"/);
  assert.doesNotMatch(about, /brandMark/);

  const topbarBlock = css.match(/\.topbar \{[^}]*\}/s);
  assert.ok(topbarBlock, "找不到 .topbar 规则");
  assert.match(topbarBlock[0], /justify-content:\s*center/);
  assert.match(topbarBlock[0], /position:\s*relative/);

  const switchBlock = css.match(/\.view-switch \{[^}]*\}/s);
  assert.ok(switchBlock, "找不到 .view-switch 规则");
  assert.match(switchBlock[0], /justify-content:\s*center/);
  assert.doesNotMatch(switchBlock[0], /margin-left:\s*4px/);

  const brandBlock = css.match(/\.brand-name \{[^}]*\}/s);
  assert.ok(brandBlock, "找不到 .brand-name 规则");
  assert.match(brandBlock[0], /position:\s*absolute/);
  assert.match(brandBlock[0], /left:\s*16px/);
  assert.doesNotMatch(css, /\.brand-mark\b/);
  assert.match(css, /\.no-flex-gap \.topbar > \.view-switch \{ margin-left: 0; \}/);
});

test("AE 面板设置页不再暴露预览维护模块", () => {
  const html = read("cep/com.dreamengine.panel/index.html");
  const prefs = read("cep/com.dreamengine.panel/js/prefs.js");
  const library = read("cep/com.dreamengine.panel/js/library.js");
  const previewgen = read(`${ENGINE}/previewgen.jsx`);
  const assets = read(`${ENGINE}/assets.jsx`);

  assert.doesNotMatch(html, /settings\.maintenance/);
  for (const id of [
    "btnEffectBackground",
    "btnEffectBackgroundClear",
    "btnGenerate",
    "btnRefresh",
    "btnRetry",
    "btnOpenQueue",
  ]) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`), `${id} 仍在设置页`);
  }
  assert.doesNotMatch(library, /addEventListener\("click", generateMissing\)/);
  assert.doesNotMatch(library, /addEventListener\("click", chooseEffectBackground\)/);
  assert.doesNotMatch(library, /AEV_Queue/);
  assert.doesNotMatch(html, /id="btnQueue"/);

  // 面板不再维护预览，但离线渲染引擎仍保留背景处理能力。
  assert.match(prefs, /effectBackground: effectBackground/);
  assert.match(previewgen, /File\.openDialog\("选择效果预览背景"\)/);
  assert.match(previewgen, /DreamEngine\/backgrounds/);
  assert.match(
    previewgen,
    /var key = row\.key \|\| itemKey\(row\.matchName, cellSize, row\.frames, background\)/,
  );
  assert.match(assets, /function buildImportedPhoto/);
  assert.match(assets, /new ImportOptions\(source\)/);
  assert.match(assets, /app\.project\.importFile\(importOptions\)/);
  assert.match(assets, /\.sequence\s*=\s*false/);
});

test("预设预览把自定义背景作为单张图片导入，不尝试图片序列", () => {
  const src = stripComments(read("cep/com.dreamengine.panel/engine/preset_preview.jsx"));
  assert.match(src, /var importOptions = new ImportOptions\(file\)/);
  assert.match(src, /importOptions\.sequence\s*=\s*false/);
  // GIF 自定义背景：先开时间重映射（按源素材原速建关键帧）再延长 outPoint，
  // 顺序反了会把整段源素材拉伸到预览时长，变成慢放。
  const loopAt = src.indexOf("AEV_Assets.loopAnimatedFootage(layer, imported)");
  const outAt = src.indexOf("layer.outPoint = need;");
  assert.ok(loopAt >= 0 && outAt > loopAt, "loopAnimatedFootage 必须先于 outPoint 延长");
});

test("上传效果背景会复制到 DreamEngine 管理目录", () => {
  const copied = [];
  function FileMock(path) {
    this.fsName = String(path);
    this.path = String(path);
    this.name = this.path.split(/[\\/]/).pop();
    this.exists = false;
  }
  const source = new FileMock("C:/Users/test/Pictures/blue.png");
  source.exists = true;
  source.copy = function copy(target) {
    copied.push(target.fsName);
    target.exists = true;
    return true;
  };
  FileMock.openDialog = () => source;
  function FolderMock(path) {
    this.fsName = String(path);
    this.exists = false;
  }
  FolderMock.prototype.create = function create() {
    this.exists = true;
    return true;
  };
  FolderMock.myDocuments = { fsName: "C:/Users/test/Documents" };

  const ctx = loadModules([`${ENGINE}/previewgen.jsx`], {
    File: FileMock,
    Folder: FolderMock,
  });
  const report = JSON.parse(ctx.AEV_PreviewGen.pickBackground());
  assert.equal(report.status, "ok");
  assert.match(report.path, /DreamEngine\/backgrounds\/blue\.png$/);
  assert.deepEqual(copied, [report.path]);

  // GIF 动图同样允许：复制保留原文件，AE 侧按 footage 导入后循环播放
  const gif = new FileMock("C:/Users/test/Pictures/loop.gif");
  gif.exists = true;
  gif.copy = source.copy;
  FileMock.openDialog = () => gif;
  const gifReport = JSON.parse(ctx.AEV_PreviewGen.pickBackground());
  assert.equal(gifReport.status, "ok");
  assert.match(gifReport.path, /DreamEngine\/backgrounds\/loop\.gif$/);
});

test("效果预览背景选择会跨面板会话保存", () => {
  const values = {};
  const windowMock = {
    localStorage: {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null;
      },
      setItem(key, value) {
        values[key] = String(value);
      },
    },
  };
  const ctx = loadModules(
    ["cep/com.dreamengine.panel/js/prefs.js"],
    { window: windowMock },
  );
  assert.equal(ctx.AEV_Prefs.effectBackground(), "");
  ctx.AEV_Prefs.setEffectBackground("C:/Users/test/Documents/DreamEngine/backgrounds/blue.png");
  assert.equal(
    ctx.AEV_Prefs.effectBackground(),
    "C:/Users/test/Documents/DreamEngine/backgrounds/blue.png",
  );
});

test("两层输入场景会真的搭出两层：第二输入层 + 效果层", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  // 顺序必须是「背景 → 第二输入 → 效果层」，AE 里后加的在上面，
  // 于是效果层在第 1 层、第二输入层在第 2 层，图层选择器绑 2 才有意义。
  assert.match(code, /layout = AEV_Recipe\.layoutFor\(AEV_Recipe\.sceneFor\(matchName, category\)\)/);
  assert.match(code, /if \(layout\.needBg\) \{/);
  assert.match(code, /if \(layout\.needSource\) \{/);
  // 第二输入按 layout.sourceKind 选素材：置换/模糊用 pattern，转场用 photo-alt
  assert.match(code, /var sourceKind = layout\.sourceKind \|\| "pattern";/);
  assert.match(code, /cell\.layers\.add\(sceneOf\(sourceKind\)\)/);
  assert.doesNotMatch(code, /cell\.layers\.add\(sceneOf\("pattern"\)\)/);
  assert.match(code, /AEV_Recipe\.bindLayers\(effectGroup, 2\)/);
  // 背景层必须是纯色：遮罩吃掉上层时露出的颜色要和上层明显不同
  assert.match(code, /cell\.layers\.add\(sceneOf\("solid"\)\)/);
  // 第二输入层要隐藏，否则会盖住效果结果
  assert.match(code, /sourceLayer\.enabled = false;/);
});

test("catalog 参数树带深度与数量上限，且用完即删", () => {
  const code = stripComments(read(`${ENGINE}/catalog.jsx`));
  assert.match(code, /var MAX_DEPTH = 3;/);
  assert.match(code, /var MAX_PARAMS = 200;/);
  assert.match(code, /comp\.remove\(\)/);
  assert.match(code, /getParamTreeJson/);
  assert.match(code, /canVaryOverTime/);
});

test("catalog 记录 AE 主版本与效果自身版本", () => {
  const ctx = loadModules([`${ENGINE}/catalog.jsx`], {
    app: {
      version: "23.6.0",
      effects: [
        { matchName: "ADBE Glo2", displayName: "发光", category: "风格化", version: "23.0" },
      ],
    },
  });
  const data = JSON.parse(ctx.AEV_Catalog.getCatalogJson(true));
  assert.equal(data.aeVersion, "23.6.0");
  assert.equal(data.aeMajor, 23);
  assert.equal(data.effects[0].version, "23.0");
});

/* ---------- 6. queue ---------- */

test("queue 用 TSV 持久化，避免 ExtendScript 解析 JSON", () => {
  const code = stripComments(read(`${ENGINE}/queue.jsx`));
  assert.match(code, /var QUEUE_FILE = "cache\/queue\.tsv";/);
  assert.match(code, /var SEP = "\\t";/);
  assert.doesNotMatch(code, /JSON\.parse/);
});

test("queue 的状态机符合 pending → rendering → cached/failed", () => {
  const source = read(`${ENGINE}/queue.jsx`);
  for (const status of ['"pending"', '"rendering"', '"cached"', '"failed"']) {
    assert.ok(source.includes(status), `缺少状态 ${status}`);
  }
  assert.match(source, /var MAX_ATTEMPTS = 2;/);
});

test("queue 的 drain 一次只渲一张网并返回本批名单", () => {
  const source = read(`${ENGINE}/queue.jsx`);
  assert.match(source, /var limit = \(options && options\.limit\) \|\| perSheet;/);
  assert.match(source, /namesJson\.join\(","\)/);
  assert.match(source, /\\"names\\":\[/);
  assert.match(source, /renderBatch\(batch, sheetIndex, options\)/);
});

test("queue 能重新打开过期条目，且与失败重试区分开", () => {
  const source = read(`${ENGINE}/queue.jsx`);
  // 过期 ≠ 失败：配方改了不是渲染出错，重开时 attempts 要归零、不记 reason 为错误
  assert.match(source, /function reopen/);
  assert.match(source, /setStatus\(queue, name, "pending", "stale"\)/);
  assert.match(source, /reopen: reopen,/);
  // 仍然保留 retryFailed 的语义
  assert.match(source, /function retryFailed/);
});

/* ---------- 7. 面板侧 ---------- */

test("manifest 的 sheets.src 指向真实存在的帧文件", () => {
  const code = stripComments(read(`${ENGINE}/previewgen.jsx`));
  // 帧序列网的实体文件是 batch_XXX_0000.png，写 batch_XXX.png 会指向不存在的文件
  assert.match(code, /_0000\.png/);
});

test("面板优先渲染看得出差异的分类，并跳过 3D 通道族", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;

  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE 3D Tracker", category: "3D Channel" }), true);
  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE 3D Glasses", category: "透视" }), true);
  // CS 前缀实测渲染报「滤镜无效」，整批会随之失败
  assert.equal(view.isPoorPreviewTarget({ matchName: "CS CrossBlur", category: "模糊和锐化" }), true);
  // CC Drizzle 实测在 2048 整网 × 6 帧下渲染挂起
  assert.equal(view.isPoorPreviewTarget({ matchName: "CC Drizzle", category: "模拟" }), true);
  // 音频族在无音频输入时无法求值：ADBE AudWave 一渲染就挂死
  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE AudWave", category: "" }), true);
  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE AudSpect", category: "生成" }), true);
  // CC Hair 是毛发模拟：打上关键帧后每帧都要重算，AE 直接挂死
  assert.equal(view.isPoorPreviewTarget({ matchName: "CC Hair", category: "模拟" }), true);
  // 文本生成器在 addProperty 时弹模态对话框，会卡死批量渲染
  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE Numbers2", category: "文本" }), true);
  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE Timecode", category: "文本" }), true);
  // Apply Color LUT2 渲染时弹「选择 LUT 文件」对话框，整批卡死
  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE Apply Color LUT2", category: "颜色校正" }), true);
  assert.equal(view.isPoorPreviewTarget({ matchName: "ADBE Gaussian Blur 2", category: "模糊和锐化" }), false);

  const blur = view.previewRank({ matchName: "ADBE Gaussian Blur 2", category: "模糊和锐化" });
  const unknown = view.previewRank({ matchName: "XX Something", category: "未收录分类" });
  const poor = view.previewRank({ matchName: "ADBE 3D Tracker", category: "3D Channel" });
  assert.ok(blur < unknown, "常用分类应排在未知分类之前");
  assert.ok(unknown < poor, "未知分类应排在已排除项之前");
});

test("候选按分类轮转，首批覆盖多个类别", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const list = [
    { matchName: "A1", category: "模糊和锐化" },
    { matchName: "A2", category: "模糊和锐化" },
    { matchName: "A3", category: "模糊和锐化" },
    { matchName: "B1", category: "扭曲" },
    { matchName: "C1", category: "颜色校正" },
  ];
  // Array.from 把 vm realm 的数组转成本 realm，否则 deepStrictEqual 会因原型不同而失败
  const out = Array.from(view.interleaveByCategory(list), (item) => item.matchName);
  assert.deepEqual(out.slice(0, 3), ["A1", "C1", "B1"], "首批应各分类各取一个");
  assert.equal(out[3], "A2", "之后继续填第二轮的模糊类");
  assert.equal(out.length, 5, "不得丢条目");
});

test("viewmodel 的 no-preview 规则与 recipe 保持一致", () => {
  const viewmodel = read("cep/com.dreamengine.panel/js/viewmodel.js");
  const recipe = read(`${ENGINE}/recipe.jsx`);
  for (const token of ["expression controls", "表达式控制", "audio", "音频"]) {
    assert.ok(viewmodel.toLowerCase().includes(token.toLowerCase()), `viewmodel 缺少 ${token}`);
    assert.ok(recipe.toLowerCase().includes(token.toLowerCase()), `recipe 缺少 ${token}`);
  }
});

test("面板对多帧预览按帧序列取图，而不是依赖 sprite 的 sheet.src", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(library, /frameSrc/);
  assert.match(library, /replace\("%04d", zeroPad\(index, 4\)\)/);
  assert.match(library, /setInterval/);
});

test("面板优先播放单文件动画 WebP，不再预加载 24 张拼图帧", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  assert.match(library, /preview\.webpSrc/);
  assert.match(library, /preview\.stillSrc/);
  assert.match(library, /Number\(preview\.effectPreviewVersion\) === 2/);
  assert.match(library, /Number\(preview\.frames\) === 24/);
  assert.match(library, /Number\(preview\.fps\) === 24/);
  assert.match(library, /var isAnimated =\s*previewCurrent &&/);
  assert.match(library, /preview-webp/);
  assert.match(library, /animated\.src = dataUrl\(preview\.webpSrc\)/);
  assert.match(library, /animated\.src = stillUrl/);
  assert.match(css, /\.preview-webp/);
});

test("面板只标记过期预览，不排队或触发渲染", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(library, /AEV_PreviewGen\.staleList/);
  assert.match(library, /AEV_PreviewGen\.cleanupArtifacts/);
  assert.doesNotMatch(library, /AEV_Queue/);
  assert.doesNotMatch(library, /renderBatch|writeManifest|generateMissing/);
  assert.match(library, /state\.stale\[data\.stale\[i\]\] = true/);
});

test("面板显示当前 AE 效果清单，并选用最后一个有效预览", () => {
  const html = read("cep/com.dreamengine.panel/index.html");
  const library = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(library, /previewVariants/);
  assert.match(library, /choosePreview\(/);
  assert.doesNotMatch(library, /catalogMajor|preview\.aeMajor/);
  // 顶部筛选/排序工具条已删：固定显示全部已安装效果、按分类排列
  assert.doesNotMatch(html, /id="showAll"/);
  assert.doesNotMatch(html, /id="pluginFilter"/);
  assert.match(library, /sortItems\(visible, "category"/);
});

test("viewmodel 给过期条目打标记，图仍然照常显示", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const effect = { matchName: "ADBE Glo2", displayName: "Glow", category: "风格化" };
  const preview = { matchName: "ADBE Glo2", src: "thumbs/batch_000.png", x: 0, y: 0 };
  const stale = { "ADBE Glo2": true };

  const item = view.buildItem(effect, {}, { "ADBE Glo2": preview }, stale);
  assert.equal(item.hasPreview, true, "过期也要继续显示旧图");
  assert.equal(item.stale, true);

  const fresh = view.buildItem(effect, {}, { "ADBE Glo2": preview }, {});
  assert.equal(fresh.stale, false);

  // 没有预览时谈不上过期
  const missing = view.buildItem(effect, {}, {}, stale);
  assert.equal(missing.hasPreview, false);
  assert.equal(missing.stale, false);
});

test("多个预览存在时选择最后一个有效项，不检查 AE 版本", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const variants = [
    { matchName: "ADBE Glo2", aeMajor: 21, src: "old.png" },
    { matchName: "ADBE Glo2", aeMajor: 23, src: "current.png" },
  ];
  assert.equal(view.choosePreview(variants).src, "current.png");
  assert.equal(
    view.choosePreview([
      { matchName: "ADBE Twirl", src: "first.png" },
      { matchName: "ADBE Twirl" },
      { matchName: "ADBE Twirl", src: "last.png" },
    ]).src,
    "last.png",
  );
  assert.equal(view.choosePreview([]), null);
});

test("排序：按名称首字母（中文按拼音）", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const items = [
    { matchName: "X1", nameEn: "Zeta", nameZh: "斑马纹", category: "风格化" },
    { matchName: "X2", nameEn: "Alpha", nameZh: "爱丽丝", category: "风格化" },
    { matchName: "X3", nameEn: "Mango", nameZh: "芒果", category: "风格化" },
  ];
  const byEn = Array.from(view.sortItems(items, "name", "en"), (i) => i.matchName);
  assert.deepEqual(byEn, ["X2", "X3", "X1"], "英文按字母序");

  // 中文按拼音：爱丽丝(ai) < 斑马纹(ban) < 芒果(mang)
  const byZh = Array.from(view.sortItems(items, "name", "zh"), (i) => i.matchName);
  assert.deepEqual(byZh, ["X2", "X1", "X3"], "中文按拼音序");
});

test("排序：按分类时同分类排在一起，类内按名称", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const items = [
    { matchName: "A", nameEn: "Zed", nameZh: "泽德", category: "扭曲" },
    { matchName: "B", nameEn: "Abe", nameZh: "艾比", category: "颜色校正" },
    { matchName: "C", nameEn: "Mid", nameZh: "米德", category: "扭曲" },
  ];
  const out = Array.from(view.sortItems(items, "category", "zh"), (i) => i.matchName);
  assert.equal(out.length, 3);
  // 同分类的两条必须相邻（分类名排序：扭 n < 颜 y，所以扭曲在前）
  const categories = out.map((key) => (key === "B" ? "颜色校正" : "扭曲"));
  assert.equal(categories[0], "扭曲");
  assert.equal(categories[1], "扭曲", "同分类必须相邻");
  assert.equal(categories[2], "颜色校正");
  // 类内按名称：艾比(ai) < 泽德(zé) < 米德(mǐ) → 扭曲类内应是 B? 不，是 米德 与 泽德
  const twisted = out.filter((key) => key !== "B").map((key) => (key === "A" ? "泽德" : "米德"));
  assert.deepEqual(twisted, ["米德", "泽德"], "类内按名称排序");
});

test("分类键用 AE 原始分类名，显示名走名字表映射", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const item = {
    matchName: "ADBE Glo2",
    nameEn: "Glow",
    nameZh: "发光",
    category: "风格化",
    categoryZh: "风格化",
    categoryEn: "Stylize",
  };
  // 键取原始分类（切语言不变），显示名取本地化
  assert.equal(view.categoryKey(item), "风格化");
  assert.equal(view.categoryLabel(item, "en"), "Stylize");
  assert.equal(view.categoryLabel(item, "zh"), "风格化");

  // 没有分类的归到「未分类」
  assert.equal(view.categoryKey({ matchName: "X" }), "未分类");
});

test("分类顺序取自 catalog 首次出现顺序", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const order = Array.from(view.categoryOrder([
    { matchName: "A", category: "模糊和锐化" },
    { matchName: "B", category: "颜色校正" },
    { matchName: "C", category: "模糊和锐化" },
    { matchName: "D", category: "扭曲" },
  ]));
  assert.deepEqual(order, ["模糊和锐化", "颜色校正", "扭曲"]);
});

test("分类计数用于侧栏", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  const stats = view.categoryCounts(
    [
      { matchName: "A", category: "模糊和锐化" },
      { matchName: "B", category: "模糊和锐化" },
      { matchName: "C", category: "扭曲" },
    ],
    "zh",
  );
  assert.equal(stats.counts["模糊和锐化"], 2);
  assert.equal(stats.counts["扭曲"], 1);
});

/* ---------- 预览定位：统一 cover，不再整网切片 ---------- */

test("面板不再按整网切片，预览统一 cover 居中", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(library, /thumb\.style\.backgroundSize = "cover"/);
  assert.match(library, /thumb\.style\.backgroundPosition = "center"/);
  // 切片逻辑必须彻底移除，否则又会把单图当整网放大。
  // 注释里还会提到旧实现（说明为什么删），所以断言前先剥掉注释。
  const code = library
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(code, /spriteSlice/);
  assert.doesNotMatch(code, /sheetByIndex/);
  assert.doesNotMatch(code, /backgroundPosition = "-" \+ preview\.x/);
});

test("viewmodel 不再导出 spriteSlice", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  assert.equal(typeof ctx.AEV_ViewModel.spriteSlice, "undefined");
});

test("帧序列缺 src 时用第 0 帧兜底，而不是从 sheets 反查", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(library, /preview\.frameSrc\)\.replace\("%04d", "0000"\)/);
  assert.doesNotMatch(library, /preview\.src = sheet\.src/);
});

test("未分类的效果被排除（用户要求不要）", () => {
  const ctx = loadModules(["cep/com.dreamengine.panel/js/viewmodel.js"], { window: {} });
  const view = ctx.AEV_ViewModel;
  // AE 对一批效果不返回分类字段
  assert.equal(view.isExcludable({ matchName: "ADBE CM MoodLightAmorph", category: "" }), true);
  assert.equal(view.isExcludable({ matchName: "ADBE Color Swirl", category: "  " }), true);
  // 有分类的正常效果不受影响
  assert.equal(view.isExcludable({ matchName: "ADBE Gaussian Blur 2", category: "模糊和锐化" }), false);
});


test("面板提供分视图的每行卡片数 +/- 按钮，并写进当前视图 CSS 变量", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  assert.match(library, /byId\("thumbSizeUp"\)\.addEventListener/);
  assert.match(library, /byId\("thumbSizeDown"\)\.addEventListener/);
  assert.match(library, /changeThumbColumns/);
  assert.match(library, /--view-size/);
  assert.match(library, /thumbColumns:\s*\{ effects: 0, presets: 0, materials: 0 \}/);
  assert.match(library, /view === "curve"/);
  const html = read("cep/com.dreamengine.panel/index.html");
  assert.match(html, /id="sizeSliderWrap"/);
  assert.match(html, /id="thumbSizeUp"/);
  assert.match(html, /id="thumbSizeDown"/);
  assert.match(html, /id="thumbSizeValue"/);
  assert.doesNotMatch(html, /type="range"/);
  const css = read("cep/com.dreamengine.panel/css/style.css");
  // 网格列数由 JS 写入；--view-size 是反推出的实际卡片宽度
  assert.match(css, /--view-size/);
  assert.match(css, /\.preset-grid\s*\{[^}]*var\(--view-size/s);
  assert.match(css, /\.materials-grid/);
  // 左侧栏与右侧各自独立滚动：body 固定高度 + overflow hidden
  assert.match(css, /body \{[^}]*height: 100vh[^}]*overflow: hidden/s);
});

test("网格回退列宽用固定值，JS 再按每行卡片数覆盖为等分列", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const library = read("cep/com.dreamengine.panel/js/library.js");
  const gridBlock = css.match(/\.grid \{[^}]*\}/s);
  assert.ok(gridBlock, "找不到 .grid 规则");
  // JS 执行前的回退仍用固定宽度，避免空网格按内容塌缩
  assert.doesNotMatch(
    gridBlock[0],
    /minmax\([^)]*,\s*1fr\)/,
    "回退列宽不能用 1fr：JS 执行前会让空网格失去尺寸",
  );
  assert.match(gridBlock[0], /var\(--view-size/);
  // 运行后由每行卡片数 N 等分可用宽度，卡片铺满面板
  assert.match(
    library,
    /grid\.style\.gridTemplateColumns = "repeat\(" \+ columns \+ ", minmax\(0, 1fr\)\)"/,
  );
});

test("侧栏不被拉成与右栏等高（滚动条不该贯穿整个面板）", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const sidebarBlock = css.match(/\.sidebar \{[^}]*\}/s);
  assert.ok(sidebarBlock, "找不到 .sidebar 规则");
  assert.match(sidebarBlock[0], /align-self: flex-start/);
  assert.match(sidebarBlock[0], /max-height: 100%/);
});

test("侧栏宽度随面板收缩，窄面板下主区不被挤没", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  // 旧写法是把 clamp 直接写进 .workspace 的自定义属性，但 CEP 11（Chromium 74）
  // 不认 clamp：自定义属性要到 use 时才解析，那里会整条失效（列宽退化 auto），
  // 而且不会触发 var(--category-width, 176px) 的兜底。所以现在改成
  // 「固定值兜底 + @supports 内升级为 clamp」，断言也跟着改成两段都验。
  const workspaceBlock = css.match(/\.workspace \{[^}]*\}/s)[0];
  assert.match(workspaceBlock, /--category-width:\s*\d+px/, "老内核需要固定值兜底");
  assert.doesNotMatch(workspaceBlock, /--category-width:\s*clamp\(/, "clamp 不能直接写进自定义属性");

  const supportsBlock = css.match(/@supports \(width: clamp\([^)]*\)\) \{[^}]*\.workspace \{[^}]*\}/s);
  assert.ok(supportsBlock, "现代内核应在 @supports 里升级为 clamp");
  assert.match(supportsBlock[0], /--category-width:\s*clamp\(/);

  const sidebarBlock = css.match(/\.sidebar \{[^}]*\}/s)[0];
  assert.doesNotMatch(sidebarBlock, /flex: 0 0 168px/);
  assert.match(sidebarBlock, /flex: 0 0 var\(--category-width/);
  // 主区要有最小宽度，保证至少能显示预览
  const mainBlock = css.match(/\nmain \{[^}]*\}/s)[0];
  assert.match(mainBlock, /min-width: \d+px/);
});

test("每行卡片数按面板宽度限制列数、按视图持久化并保持文字自适应", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  const prefs = read("cep/com.dreamengine.panel/js/prefs.js");
  const css = read("cep/com.dreamengine.panel/css/style.css");
  // 列数上下限：最小卡片宽 56px；单卡不过宽（效果/预设 360px，素材 180px）
  assert.match(library, /var THUMB_MIN_CARD = 56;/);
  assert.match(library, /var THUMB_MAX = 360;/);
  assert.match(library, /var MATERIAL_THUMB_MAX = 180;/);
  assert.match(library, /var THUMB_GRID_GAP = 8;/);
  assert.match(library, /function availableThumbWidth/);
  assert.match(library, /function thumbColumnBounds/);
  assert.match(library, /Math\.max\(bounds\.min, Math\.min\(bounds\.max, preferred\)\)/);
  // 按钮改动写入偏好列数并持久化；旧 thumbSizes 只作迁移，不删除
  assert.match(library, /function changeThumbColumns/);
  assert.match(library, /AEV_Prefs\.setThumbColumns\(view, next\)/);
  assert.match(library, /AEV_Prefs\.thumbSize\(view\)/);
  assert.match(prefs, /function thumbColumns\(kind\)/);
  assert.match(prefs, /function setThumbColumns\(kind, columns\)/);
  assert.match(prefs, /value >= 1 && value <= 24/);
  assert.match(prefs, /doc\.thumbColumns\[kind\] = Math\.round\(value\)/);
  assert.match(prefs, /doc\.thumbSizes\[kind\]/);
  // 实际卡片宽度继续驱动字号、内边距与 compact
  assert.match(library, /--card-font-main/);
  assert.match(library, /--card-font-meta/);
  assert.match(library, /--card-text-pad/);
  assert.match(library, /classList\.toggle\("compact"/);
  assert.match(css, /font-size:\s*var\(--card-font-main\)/);
  assert.match(css, /font-size:\s*var\(--card-font-meta\)/);
  assert.match(css, /\.grid\.compact \.card-name/);
  // 输出当前列数，到达上下限时禁用对应按钮；面板尺寸变化时重算
  assert.match(library, /output\.textContent = String\(columns\)/);
  assert.match(library, /down\.disabled = columns <= bounds\.min/);
  assert.match(library, /up\.disabled = columns >= bounds\.max/);
  assert.match(library, /addEventListener\("resize"/);
});

test("预设角标在窄卡片里保持单行并省略，不竖排撑高", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const badgeBlock = css.match(/\.preset-badge \{[^}]*\}/s);
  assert.ok(badgeBlock, "找不到 .preset-badge 规则");
  assert.match(badgeBlock[0], /max-width:\s*100%/);
  assert.match(badgeBlock[0], /overflow:\s*hidden/);
  assert.match(badgeBlock[0], /text-overflow:\s*ellipsis/);
  assert.match(badgeBlock[0], /white-space:\s*nowrap/);
});

test("内容滚动区共用细滚动条，不露出系统大滚动条", () => {
  const css = read("cep/com.dreamengine.panel/css/style.css");
  const scrollbarBlock = css.match(
    /\.curve-presets::-webkit-scrollbar,[\s\S]*?\{[^}]*\}/s,
  );
  assert.ok(scrollbarBlock, "曲线预设区没有细滚动条规则");
  assert.match(scrollbarBlock[0], /\.materials-main::-webkit-scrollbar/);
  assert.match(scrollbarBlock[0], /width:\s*[45]px/);
  assert.match(scrollbarBlock[0], /height:\s*[45]px/);
  const trackBlock = css.match(
    /\.curve-presets::-webkit-scrollbar-track,[\s\S]*?\{[^}]*\}/s,
  );
  assert.ok(trackBlock, "缺少透明滚动轨道规则");
  assert.match(trackBlock[0], /\.materials-main::-webkit-scrollbar-track/);
  assert.match(trackBlock[0], /background:\s*transparent/);
  const thumbBlock = css.match(
    /\.curve-presets::-webkit-scrollbar-thumb,[\s\S]*?\{[^}]*\}/s,
  );
  assert.ok(thumbBlock, "缺少细滚动滑块规则");
  assert.match(thumbBlock[0], /\.materials-main::-webkit-scrollbar-thumb/);
  assert.match(thumbBlock[0], /border:\s*0/);
  // 设置抽屉已删，不该再留着它的滚动条选择器
  assert.doesNotMatch(css, /\.settings-scroll/);
});

test("最近使用是独立分类：效果视图与普通分类单选互斥", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  // 点「最近使用」：选中它并清掉分类筛选；再点一次保持选中，不是开关
  assert.match(library, /state\.recentEffectsOnly = true;\s*state\.category = "";/);
  assert.doesNotMatch(library, /state\.recentEffectsOnly = !state\.recentEffectsOnly/);
  // 点普通分类：取消最近使用；收藏行的独立开关行为不变
  assert.match(library, /state\.category = key;\s*state\.recentEffectsOnly = false;/);
  assert.match(library, /if \(favoriteRow\) state\.effectFavoritesOnly = !state\.effectFavoritesOnly;/);
  // 「全部分类」的 active 不能和最近使用同时成立
  assert.match(library, /!state\.category && !state\.recentEffectsOnly/);
});

test("最近使用是独立分类：预设视图与普通分类单选互斥", () => {
  const library = read("cep/com.dreamengine.panel/js/library.js");
  // 点「最近使用」：选中它、分类固定为 all；再点一次保持选中
  assert.match(library, /state\.presetRecentOnly = true;\s*state\.presetCategory = "all";/);
  assert.doesNotMatch(library, /state\.presetRecentOnly = !state\.presetRecentOnly/);
  // 点其他分类（含文件夹行）：取消最近使用
  assert.match(library, /state\.presetCategory = id;\s*state\.presetRecentOnly = false;/);
  // 「全部」行 active：presetCategory 为 all 且不在最近使用
  assert.match(library, /state\.presetCategory === id && !state\.presetRecentOnly/);
});

/* ---------- 运行 ---------- */

let failed = 0;
for (const { name, fn } of tests) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
  } catch (error) {
    failed++;
    console.error(`[FAIL] ${name}`);
    console.error(String((error && error.stack) || error));
  }
}

console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exitCode = failed === 0 ? 0 : 1;
