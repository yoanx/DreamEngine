#!/usr/bin/env node
/* DreamEngine Hub 安装包契约测试。
 * 验证可重复生成的构建配置、干净资源目录和安装器预览迁移行为。
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const HUB = resolve(ROOT, "hub");
const require = createRequire(import.meta.url);
const sharp = require(resolve(HUB, "node_modules/sharp"));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const read = (path) => readFileSync(path, "utf8");

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

const pkg = readJson(resolve(HUB, "package.json"));

test("Hub package 暴露资源准备、目录打包和 NSIS 安装器命令", () => {
  assert.equal(pkg.scripts["build:resources"], "node ../tools/prepare_hub_bundle.mjs");
  assert.equal(pkg.scripts.pack, "node ../tools/build_hub.mjs --dir");
  assert.equal(pkg.scripts.dist, "node ../tools/build_hub.mjs --win nsis");
  const builder = read(resolve(ROOT, "tools/build_hub.mjs"));
  assert.match(builder, /ELECTRON_BUILDER_BINARIES_MIRROR/);
  assert.match(builder, /npmmirror\.com/);
  assert.match(builder, /DreamEngine.*build-cache|build-cache.*DreamEngine/);
  assert.match(builder, /electronDist/);
  assert.match(builder, /ELECTRON_BUILDER_CACHE/);
  assert.match(builder, /electron_config_cache/);
  assert.ok(existsSync(resolve(ROOT, "tools/prepare_hub_bundle.mjs")));
  assert.ok(existsSync(resolve(ROOT, "tools/sign_config.mjs")));
  assert.ok(existsSync(resolve(ROOT, "tools/seed_build_cache.mjs")));
});

test("Hub package 固定 electron-builder 并声明应用身份", () => {
  assert.match(pkg.devDependencies["electron-builder"], /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.build.appId, "com.dreamengine.hub");
  assert.equal(pkg.build.productName, "DreamEngine Hub");
  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.include, "build/installer.nsh");
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, true);
  assert.deepEqual(pkg.build.nsis.installerLanguages, ["zh_CN", "en_US"]);
  assert.equal(pkg.build.nsis.multiLanguageInstaller, true);
  assert.equal(pkg.build.nsis.displayLanguageSelector, true);
});

test("Hub 的 PowerShell 脚本带 UTF-8 BOM，兼容 Windows PowerShell 5", () => {
  for (const name of [
    "ae_watchdog.ps1",
    "ae_crash_guard.ps1",
    "manual_probe.ps1",
    "dump_plugin_effect_params.ps1",
    "ae_render_template.ps1",
    "generate_plugin_presets.ps1",
    "generate_plugin_effects.ps1",
    "install_dreamengine.ps1",
    "uninstall_dreamengine.ps1",
  ]) {
    const bytes = readFileSync(resolve(ROOT, "tools", name));
    assert.deepEqual(
      [...bytes.subarray(0, 3)],
      [0xEF, 0xBB, 0xBF],
      `${name} 缺少 UTF-8 BOM，Windows PowerShell 5 会按 ANSI 错误解析中文`,
    );
  }
});

const migrationBytes = readFileSync(resolve(ROOT, "hub/installer/migrate_previews.ps1"));
assert.deepEqual([...migrationBytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
const permissionBytes = readFileSync(resolve(ROOT, "hub/installer/check_ae_script_permission.ps1"));
assert.deepEqual([...permissionBytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);

test("Hub 窗口、程序和安装器统一使用品牌图标", () => {
  assert.equal(pkg.build.win.icon, "assets/icon.ico");
  assert.equal(pkg.build.nsis.installerIcon, "assets/icon.ico");
  assert.equal(pkg.build.nsis.uninstallerIcon, "assets/icon.ico");
  assert.equal(pkg.build.nsis.installerHeaderIcon, "assets/icon.ico");
  assert.ok(existsSync(resolve(HUB, "assets/icon.ico")));
  assert.ok(existsSync(resolve(HUB, "assets/icon.png")));
  assert.match(read(resolve(HUB, "main.js")), /icon:\s*path\.join\(__dirname,\s*"assets",\s*"icon\.ico"\)/);
  assert.match(read(resolve(HUB, "renderer/index.html")), /brand-mark\.png/);
});

test("安装器资源包含面板、字体、L1、离线渲染工具和安装脚本", () => {
  const resources = pkg.build.extraResources.map((item) => item.to);
  assert.ok(resources.includes("panel"));
  assert.ok(resources.includes("tools"));
  assert.ok(resources.includes("installer"));

  execFileSync(process.execPath, [resolve(ROOT, "tools/prepare_hub_bundle.mjs")], {
    cwd: ROOT,
    stdio: "pipe",
  });

  const release = resolve(HUB, "build/release");
  assert.ok(existsSync(resolve(release, "panel/extension/index.html")));
  assert.ok(existsSync(resolve(HUB, "assets/fonts/NotoSansSC-VF.ttf")));
  assert.ok(existsSync(resolve(release, "panel/extension/css/fonts/NotoSansSC-VF.ttf")));
  assert.ok(existsSync(resolve(release, "panel/extension/css/fonts/OFL.txt")));
  assert.ok(existsSync(resolve(release, "panel/extension/js/about.js")));
  assert.ok(existsSync(resolve(release, "panel/extension/js/sidebar_resize.js")));
  assert.ok(existsSync(resolve(release, "panel/extension/engine/previewgen.jsx")));
  for (const asset of ["engine/layer_templates.jsx", "engine/template_worker.jsx", "js/layer_templates.js", "css/layer_templates.css"]) {
    assert.ok(existsSync(resolve(release, "panel/extension", asset)), asset);
  }
  assert.ok(existsSync(resolve(release, "panel/extension/assets/preview-default.png")));
  assert.ok(existsSync(resolve(HUB, "renderer/about.js")));
  assert.ok(existsSync(resolve(HUB, "renderer/i18n.js")));
  assert.ok(existsSync(resolve(release, "panel/extension/data/names.json")));
  assert.ok(existsSync(resolve(release, "panel/l1/manifest.json")));
  // 预览已统一为单文件动画：产物目录是 anim/，不再是 frames/
  assert.ok(existsSync(resolve(release, "panel/previews/effects/webp/builtin/anim")));
  assert.ok(existsSync(resolve(release, "tools/ae_watchdog.ps1")));
  assert.ok(existsSync(resolve(release, "tools/ae_crash_guard.ps1")));
  assert.ok(existsSync(resolve(release, "tools/manual_probe.ps1")));
  assert.ok(existsSync(resolve(release, "tools/manual_probe.jsx")));
  assert.ok(existsSync(resolve(release, "tools/dump_plugin_effect_params.ps1")));
  assert.ok(existsSync(resolve(release, "tools/generate_plugin_presets.ps1")));
  assert.ok(existsSync(resolve(release, "tools/DreamEnginePNG.aep")));
  assert.ok(existsSync(resolve(release, "tools/run_plugin_preset_preview.jsx")));
  assert.ok(existsSync(resolve(release, "tools/run_plugin_preset_loader.jsx")));
  assert.ok(existsSync(resolve(release, "tools/generate_plugin_effects.ps1")));
  assert.ok(existsSync(resolve(release, "tools/run_plugin_preview.jsx")));
  assert.ok(existsSync(resolve(release, "tools/run_plugin_preview_loader.jsx")));
  assert.ok(existsSync(resolve(release, "tools/ae_render_template.ps1")));
  assert.ok(existsSync(resolve(release, "tools/build_png_template.jsx")));
  assert.ok(existsSync(resolve(release, "tools/run_template_builder_loader.jsx")));
  assert.ok(existsSync(resolve(release, "tools/migrate_previews.ps1")));
  assert.ok(existsSync(resolve(release, "installer/migrate_previews.ps1")));
  assert.ok(existsSync(resolve(release, "installer/install_dreamengine.ps1")));
  assert.ok(existsSync(resolve(release, "installer/uninstall_dreamengine.ps1")));
  assert.ok(existsSync(resolve(release, "tools/check_ae_script_permission.ps1")));
  assert.ok(existsSync(resolve(release, "installer/check_ae_script_permission.ps1")));
});

test("面板源码和安装包不包含开发探针", () => {
  const panelJs = resolve(ROOT, "cep/com.dreamengine.panel/js");
  const releaseJs = resolve(HUB, "build/release/panel/extension/js");
  const isProbe = (name) => /^t\d+_.*probe\.js$/i.test(name);
  assert.deepEqual(readdirSync(panelJs).filter(isProbe), []);
  assert.deepEqual(readdirSync(releaseJs).filter(isProbe), []);
});

test("干净资源不夹带开发机的运行时预览和索引", () => {
  const data = resolve(HUB, "build/release/panel/extension/data");
  assert.equal(existsSync(resolve(data, "thumbs")), false);
  assert.equal(existsSync(resolve(data, "manifest.json")), false);
  assert.equal(existsSync(resolve(data, "plugin_manifest.json")), false);
  assert.equal(existsSync(resolve(data, "preset_manifest.json")), false);
  assert.equal(existsSync(resolve(data, "preset_plugin_manifest.json")), false);
});

test("安装包保留旧版预览，补齐 AE 2026，跨版本共用同一份 WebP", async () => {
  const release = resolve(ROOT, "hub/build/release/panel");
  const manifestPath = resolve(release, "presets/manifest.json");
  const previewRoot = resolve(release, "previews/bundled/presets");
  assert.ok(existsSync(manifestPath));
  assert.ok(existsSync(previewRoot));
  const manifest = readJson(manifestPath);
  const report = readJson(resolve(release, "presets/build-report.json"));
  const identity = require(resolve(release, "extension/js/preset_identity.js"));
  const keys = new Set();
  const files = new Set();
  let bytes = 0;
  assert.equal(manifest.items.length, report.items);
  assert.ok(manifest.items.length >= 615 + 73);
  for (const item of manifest.items) {
    const key = identity.key(item);
    assert.ok(key && !keys.has(key), "缺少或重复的预设标识 " + key);
    keys.add(key);
    assert.equal(item.src, item.stillSrc);
    assert.ok(item.stillFrame >= 0 && item.stillFrame < item.frames, key);
    if (item.frames > 1) {
      assert.ok(item.webpSrc, key);
    } else {
      assert.equal(item.frameSrc.replace("%04d", "0000"), item.src);
    }
    for (const file of [item.stillSrc, item.webpSrc].filter(Boolean)) {
      assert.match(file, /^previews\/bundled\/presets\/[^/]+\/[^/]+\.webp$/);
      assert.ok(!files.has(file), "预览路径冲突 " + file);
      files.add(file);
      bytes += statSync(resolve(release, file)).size;
    }
    if (key.startsWith("adobe express/out/")) {
      assert.ok(item.frames > 1, key);
      const meta = await sharp(resolve(release, item.webpSrc)).metadata();
      assert.equal(meta.pages, item.frames, key);
    }
  }
  assert.equal([...keys].filter(k => k.startsWith("adobe express/")).length, 27);
  assert.equal([...keys].filter(k => k.startsWith("text/number counters/")).length, 4);
  assert.equal(files.size, report.files);
  assert.equal(bytes, report.bytes);
  assert.equal(manifest.items.filter(i => i.animated).length, report.animated);
  assert.match(read(resolve(ROOT, "tools/install_dreamengine.ps1")), /bundled_preset_manifest\.json/);
});
test("L1 打包根据实际 WebP 页数生成静态预览索引", async () => {
  const root = mkdtempSync(join(tmpdir(), "de-l1-static-index-"));
  try {
    const data = join(root, "data");
    const out = join(root, "L1");
    const builtin = join(data, "thumbs", "webp", "builtin");
    const stills = join(builtin, "stills");
    mkdirSync(stills, { recursive: true });

    await sharp({
      create: { width: 10, height: 10, channels: 4, background: "#ff0000" },
    }).webp().toFile(join(builtin, "ADBE Static.webp"));
    const dynamicFrames = await Promise.all(["#ff0000", "#0000ff"].map((background) =>
      sharp({
        create: { width: 10, height: 10, channels: 4, background },
      }).png().toBuffer()));
    await sharp(dynamicFrames, { join: { animated: true } })
      .webp({ delay: [42, 42] })
      .toFile(join(builtin, "ADBE Animated.webp"));
    await sharp({
      create: { width: 10, height: 10, channels: 4, background: "#ff0000" },
    }).webp().toFile(join(stills, "ADBE Static.webp"));
    await sharp(await sharp({
      create: { width: 10, height: 10, channels: 4, background: "#ff0000" },
    }).png().toBuffer()).webp().toFile(join(stills, "ADBE Animated.webp"));

    const item = (matchName) => ({
      matchName,
      plugin: "内置",
      sheet: 0,
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      frames: 24,
      fps: 24,
      effectPreviewVersion: 2,
      webpSrc: `thumbs/webp/builtin/${matchName}.webp`,
      stillSrc: `thumbs/webp/builtin/stills/${matchName}.webp`,
    });
    writeFileSync(
      join(data, "plugin_manifest.json"),
      JSON.stringify({ version: 1, items: [item("ADBE Static"), item("ADBE Animated")] }),
      "utf8",
    );

    execFileSync(process.execPath, [resolve(ROOT, "tools/package_effect_l1.mjs"), data, out, join(out, "previews")], {
      cwd: ROOT,
      stdio: "pipe",
    });

    const manifest = readJson(join(out, "manifest.json"));
    // 单帧效果：只出封面，不生成动画文件
    assert.equal(manifest.items[0].format, "webp-still");
    assert.equal(manifest.items[0].webpSrc, undefined);
    assert.equal(manifest.items[0].frameSrc, undefined);
    assert.ok(existsSync(join(out, "previews/effects/webp/builtin/stills/ADBE Static.webp")));
    // 多帧效果：一个动画文件，页数等于源页数，不再有帧序列目录
    assert.equal(manifest.items[1].format, "webp-animated");
    assert.equal(manifest.items[1].frames, 2);
    assert.equal(manifest.items[1].frameSrc, undefined);
    assert.equal(manifest.items[1].webpSrc, "previews/effects/webp/builtin/anim/ADBE Animated.webp");
    assert.ok(existsSync(join(out, "previews/effects/webp/builtin/anim/ADBE Animated.webp")));
    assert.equal(existsSync(join(out, "previews/effects/webp/builtin/frames")), false);
    assert.equal(existsSync(join(out, "thumbs")), false);
    const index = readJson(join(out, "animated.json"));
    assert.deepEqual(index.items, [{ matchName: "ADBE Static", animated: false }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("L1 包内的动态效果保留多帧 WebP 序列并排除静态名单", () => {
  const manifest = readJson(resolve(ROOT, "dist/L1/manifest.json"));
  const animated = manifest.items.find((item) => item.matchName === "APC Radio Waves");
  assert.ok(animated);
  assert.equal(animated.format, "webp-animated");
  assert.ok(animated.frames > 1);
  assert.match(animated.webpSrc, /\.webp$/);
  assert.equal(animated.frameSrc, undefined);
  const staticNames = new Set(
    readJson(resolve(ROOT, "dist/L1/animated.json")).items.map((item) => item.matchName),
  );
  assert.equal(staticNames.has(animated.matchName), false);
});

// 隔离权限检测和文档目录。读到开发机已开启的脚本权限会在测试中启动真实 AE 扫描插件。
function runInstaller(root, source, target, ...options) {
  const env = {
    ...process.env,
    APPDATA: join(root, "appdata"),
    LOCALAPPDATA: join(root, "localappdata"),
    TEMP: join(root, "temp"),
    TMP: join(root, "temp"),
  };
  for (const folder of [env.APPDATA, env.LOCALAPPDATA, env.TEMP]) mkdirSync(folder, { recursive: true });
  execFileSync("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    resolve(ROOT, "tools/install_dreamengine.ps1"),
    "-Source", source, "-Target", target, "-DocumentsRoot", join(root, "docs"),
    "-NoDebugMode", "-Quiet", ...options,
  ], { cwd: ROOT, env, stdio: "pipe" });
}

test("-UpdateL1 用安装包内 WebP 覆盖同名旧文件", () => {
  const root = mkdtempSync(join(tmpdir(), "de-install-l1-overwrite-"));
  try {
    const source = join(root, "source");
    const target = join(root, "target");
    const l1 = join(source, "l1");
    const l1Builtin = join(l1, "thumbs", "webp", "内置");
    const targetBuiltin = join(target, "data", "thumbs", "webp", "内置");
    mkdirSync(join(source, "extension"), { recursive: true });
    mkdirSync(join(target, "data"), { recursive: true });
    mkdirSync(l1Builtin, { recursive: true });
    mkdirSync(targetBuiltin, { recursive: true });
    writeFileSync(join(source, "extension", "index.html"), "<!doctype html>", "utf8");
    writeFileSync(join(l1, "manifest.json"), JSON.stringify({
      version: 2,
      items: [{ matchName: "ADBE Preview", frames: 24, fps: 24 }],
    }), "utf8");
    writeFileSync(
      join(l1, "animated.json"),
      JSON.stringify({
        version: 1,
        items: [{ matchName: "ADBE Preview", animated: false }],
      }),
      "utf8",
    );
    writeFileSync(join(target, "data", "manifest.json"), JSON.stringify({
      version: 2,
      items: [],
    }), "utf8");
    writeFileSync(join(l1Builtin, "ADBE Preview.webp"), "packaged", "utf8");
    writeFileSync(join(targetBuiltin, "ADBE Preview.webp"), "old", "utf8");
    writeFileSync(join(target, "data", "preset_manifest.json"), "user-presets", "utf8");

    const release = resolve(HUB, "build/release/panel");
    const item = readJson(join(release, "presets/manifest.json")).items.find(i => i.path.includes("/Adobe Express/Out/"));
    mkdirSync(join(source, "presets"), { recursive: true });
    writeFileSync(join(source, "presets/manifest.json"), JSON.stringify({ version: 1, items: [item] }));
    for (const file of [item.src, item.webpSrc]) {
      mkdirSync(dirname(join(source, file)), { recursive: true });
      writeFileSync(join(source, file), readFileSync(join(release, file)));
    }
    writeFileSync(join(target, "data/bundled_preset_manifest.json"), '{"version":1,"items":[]}');
    runInstaller(root, source, target, "-UpdateL1");

    assert.deepEqual(readJson(join(target, "data/bundled_preset_manifest.json")).items, [item]);
    for (const file of [item.src, item.webpSrc]) {
      assert.deepEqual(readFileSync(join(target, "data", file)), readFileSync(join(release, file)));
    }
    assert.equal(readFileSync(join(targetBuiltin, "ADBE Preview.webp"), "utf8"), "packaged");
    assert.deepEqual(
      readJson(join(target, "data", "animated.json")),
      { version: 1, items: [{ matchName: "ADBE Preview", animated: false }] },
    );
    assert.equal(readFileSync(join(target, "data", "preset_manifest.json"), "utf8"), "user-presets");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("升级时旧内置索引会自动切换为安装包内的 WebP 帧序列", () => {
  const root = mkdtempSync(join(tmpdir(), "de-install-l1-sequence-"));
  try {
    const source = join(root, "source");
    const target = join(root, "target");
    const l1 = join(source, "l1");
    const frameRelative = "previews/effects/webp/builtin/frames/ADBE Preview_0000.webp";
    mkdirSync(join(source, "extension"), { recursive: true });
    mkdirSync(l1, { recursive: true });
    mkdirSync(join(source, "previews/effects/webp/builtin/frames"), { recursive: true });
    mkdirSync(join(target, "data"), { recursive: true });
    writeFileSync(join(source, "extension", "index.html"), "<!doctype html>", "utf8");
    writeFileSync(join(l1, "manifest.json"), JSON.stringify({
      version: 2,
      items: [{
        matchName: "ADBE Preview",
        frameSrc: "previews/effects/webp/builtin/frames/ADBE Preview_%04d.webp",
        frames: 1,
        fps: 24,
        format: "webp-sequence",
      }],
    }), "utf8");
    writeFileSync(join(source, frameRelative), "packaged-frame", "utf8");
    writeFileSync(join(target, "data", "manifest.json"), JSON.stringify({
      version: 2,
      items: [{ matchName: "ADBE Preview", webpSrc: "thumbs/webp/builtin/ADBE Preview.webp" }],
    }), "utf8");
    writeFileSync(join(target, "data", "preset_manifest.json"), "user-presets", "utf8");

    runInstaller(root, source, target);

    assert.equal(readFileSync(join(target, "data", frameRelative), "utf8"), "packaged-frame");
    assert.equal(readJson(join(target, "data", "manifest.json")).items[0].format, "webp-sequence");
    assert.equal(readFileSync(join(target, "data", "preset_manifest.json"), "utf8"), "user-presets");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("安装升级自动迁移原始 L1、效果和预设预览", () => {
  const root = mkdtempSync(join(tmpdir(), "de-install-preview-migration-"));
  try {
    const source = join(root, "source");
    const target = join(root, "target");
    const l1 = join(source, "l1");
    const data = join(target, "data");
    const customRoot = join(root, "chosen-previews");
    mkdirSync(join(source, "extension"), { recursive: true });
    mkdirSync(join(l1, "thumbs", "webp", "builtin", "stills"), { recursive: true });
    mkdirSync(join(data, "thumbs"), { recursive: true });
    writeFileSync(join(source, "extension", "index.html"), "<!doctype html>", "utf8");
    writeFileSync(join(l1, "names.json"), "{}", "utf8");
    writeFileSync(join(l1, "manifest.json"), JSON.stringify({
      version: 2,
      cellSize: 10,
      columns: 1,
      width: 10,
      height: 10,
      items: [{
        matchName: "ADBE Preview",
        src: "thumbs/builtin_0000.png",
        frameSrc: "thumbs/builtin_%04d.png",
        frames: 1,
        fps: 24,
        webpSrc: "thumbs/webp/builtin/ADBE Preview.webp",
        stillSrc: "thumbs/webp/builtin/stills/ADBE Preview.webp",
      }],
      sheets: [{ index: 0, src: "thumbs/builtin_0000.png" }],
    }), "utf8");
    writeFileSync(join(l1, "thumbs", "builtin_0000.png"), "builtin", "utf8");
    writeFileSync(join(l1, "thumbs", "webp", "builtin", "ADBE Preview.webp"), "webp", "utf8");
    writeFileSync(join(l1, "thumbs", "webp", "builtin", "stills", "ADBE Preview.webp"), "still", "utf8");
    writeFileSync(join(data, "thumbs", "plugin_0000.png"), "plugin", "utf8");
    writeFileSync(join(data, "thumbs", "preset_0000.png"), "preset", "utf8");
    writeFileSync(join(data, "manifest.json"), JSON.stringify({ version: 2, items: [] }), "utf8");
    writeFileSync(join(data, "plugin_manifest.json"), JSON.stringify({
      version: 1,
      items: [{ matchName: "Plugin", frameSrc: "thumbs/plugin_%04d.png", frames: 1 }],
    }), "utf8");
    writeFileSync(join(data, "preset_manifest.json"), JSON.stringify({
      version: 1,
      items: [{ name: "Preset", frameSrc: "thumbs/preset_%04d.png", frames: 1 }],
    }), "utf8");
    writeFileSync(join(data, "preview_settings.json"), JSON.stringify({ version: 1, root: customRoot }), "utf8");
    writeFileSync(join(data, "previews.tsv"), "matchName\tsheet\tcell\tframes\tframeTemplate\tkey\r\n", "utf8");
    writeFileSync(join(data, "plugin_previews.tsv"), "matchName\tsheet\tcell\tframes\tframeTemplate\tkey\r\nPlugin\t0\t0\t1\tthumbs/plugin_%04d.png\tkey\r\n", "utf8");

    runInstaller(root, source, target, "-UpdateL1");

    assert.ok(existsSync(join(customRoot, "effects", "builtin_0000.png")));
    assert.ok(existsSync(join(customRoot, "effects", "plugin_0000.png")));
    assert.ok(existsSync(join(customRoot, "presets", "preset_0000.png")));
    assert.ok(existsSync(join(customRoot, "effects", "webp", "builtin", "ADBE Preview.webp")));
    const builtin = readJson(join(data, "manifest.json"));
    assert.equal(builtin.items[0].src, "previews/effects/builtin_0000.png");
    assert.equal(builtin.items[0].frameSrc, "previews/effects/builtin_%04d.png");
    assert.equal(builtin.sheets[0].src, "previews/effects/builtin_0000.png");
    assert.equal(readJson(join(data, "plugin_manifest.json")).items[0].frameSrc, "previews/effects/plugin_%04d.png");
    assert.equal(readJson(join(data, "preset_manifest.json")).items[0].frameSrc, "previews/presets/preset_%04d.png");
    assert.match(readFileSync(join(data, "plugin_previews.tsv"), "utf8"), /previews\/effects\/plugin_%04d\.png/);
    assert.equal(existsSync(join(data, "thumbs", "plugin_0000.png")), false);
    assert.equal(existsSync(join(data, "thumbs", "preset_0000.png")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("安装时检测 AE 脚本写入/网络权限", () => {
  const root = mkdtempSync(join(tmpdir(), "de-ae-permission-"));
  try {
    const disabledDir = join(root, "23.0");
    const enabledDir = join(root, "24.0");
    mkdirSync(disabledDir, { recursive: true });
    mkdirSync(enabledDir, { recursive: true });
    writeFileSync(
      join(disabledDir, "Adobe After Effects 23.0 设置.txt"),
      '"Pref_SCRIPTING_FILE_NETWORK_SECURITY" = "0"\r\n',
      "utf8",
    );
    writeFileSync(
      join(enabledDir, "Adobe After Effects 24.0 设置.txt"),
      '"Pref_SCRIPTING_FILE_NETWORK_SECURITY" = "1"\r\n',
      "utf8",
    );
    const output = join(root, "permission.json");
    execFileSync("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resolve(ROOT, "hub/installer/check_ae_script_permission.ps1"),
      "-PrefsRoot",
      root,
      "-OutputPath",
      output,
      "-Quiet",
    ], { stdio: "pipe" });
    const report = readJson(output);
    assert.equal(report.status, "disabled");
    assert.equal(report.items.length, 2);
    assert.equal(report.items.find((item) => item.version === "23.0").enabled, false);
    assert.equal(report.items.find((item) => item.version === "24.0").enabled, true);
    let failCode = 0;
    try {
      execFileSync("powershell.exe", [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        resolve(ROOT, "hub/installer/check_ae_script_permission.ps1"),
        "-PrefsRoot",
        root,
        "-FailWhenDisabled",
        "-Quiet",
      ], { stdio: "pipe" });
    } catch (error) {
      failCode = error.status;
    }
    assert.equal(failCode, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("NSIS 安装和卸载复用脚本，卸载清理范围覆盖 CEP 本地存储", () => {
  const nsis = read(resolve(HUB, "build/installer.nsh"));
  const installer = read(resolve(ROOT, "tools/install_dreamengine.ps1"));
  const uninstaller = read(resolve(ROOT, "tools/uninstall_dreamengine.ps1"));
  assert.match(nsis, /!macro customInstall/);
  assert.match(nsis, /install_dreamengine\.ps1/);
  assert.match(nsis, /-Source/);
  assert.match(nsis, /-Quiet/);
  assert.match(nsis, /powershell\.exe/);
  assert.match(nsis, /!macro customUnInstall/);
  assert.match(nsis, /uninstall_dreamengine\.ps1/);
  assert.match(nsis, /check_ae_script_permission\.ps1/);
  assert.match(nsis, /FailWhenDisabled/);
  assert.match(nsis, /LangString DREAMENGINE_AE_PERMISSION 2052/);
  assert.match(nsis, /LangString DREAMENGINE_AE_PERMISSION 1033/);
  assert.match(nsis, /-PanelLang/);
  assert.match(installer, /ae-script-permission\.json/);
  assert.match(installer, /ui_prefs\.json/);
  assert.match(installer, /theme = "dark"/);
  assert.match(installer, /existing\.theme/);
  assert.match(installer, /generate_plugin_effects\.ps1/);
  assert.match(installer, /-CatalogOnly/);
  assert.match(installer, /Test-AeRunning/);
  assert.match(nsis, /\$\{isUpdated\}/);
  assert.match(installer, /install-state\.json/);
  assert.match(installer, /migrate_previews\.ps1/);
  assert.match(installer, /New-Item -ItemType Directory -Force -Path \$userPresets/);
  assert.match(read(resolve(ROOT, "tools/prepare_hub_bundle.mjs")), /migrate_previews\.ps1/);
  assert.match(installer, /Copy-TreeFast \$l1Thumbs/);
  assert.match(installer, /PlayerDebugMode/);
  assert.match(uninstaller, /cep_cache/);
  assert.match(uninstaller, /com\.dreamengine\.panel\.main/);
  assert.match(uninstaller, /DreamEngineProbe/);
});

for (const t of tests) {
  try {
    await t.fn();
    passed++;
    console.log("[PASS] " + t.name);
  } catch (error) {
    failed++;
    console.log("[FAIL] " + t.name);
    console.log("       " + String(error.message || error).split("\n").slice(0, 8).join("\n       "));
  }
}

console.log(`\n${passed}/${passed + failed} passed`);
if (failed > 0) process.exitCode = 1;
