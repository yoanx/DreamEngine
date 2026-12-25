const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { createPaths } = require("../core/paths");
const sources = require("../core/preset_sources");
const presets = require("../core/presets");
const custom = require("../core/custom_previews");
const identity = require("../core/preset_identity");

const panel = path.resolve(__dirname, "../../cep/com.dreamengine.panel");
const read = (p) => fs.readFileSync(path.join(panel, p), "utf8");
const norm = presets.norm;
function write(file, text = "ffx") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-versions-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = createPaths({ docsDir: path.join(root, "docs"), appData: path.join(root, "app") });
  function install(dir, name, year) {
    const home = path.join(root, dir, "Support Files");
    const exe = write(path.join(home, "AfterFX.exe"));
    const effect = write(path.join(home, "Presets/Text/3D Text", name + ".ffx"));
    const user = write(path.join(paths.docsDir, "Adobe/After Effects " + year, "User Presets/Mine", name + ".ffx"));
    return { home, exe, effect, user };
  }
  const first = install("Custom AE 2021", "3D 从摄像机后下飞", 2021);
  const last = install("Other/AE 2026", "3D 从相机后面飞入", 2026);
  const local = write(path.join(paths.presets, "3D 从相机后面飞入.ffx"));
  return { paths, first, last, local };
}

// 以临时真实文件系统承载 ExtendScript 的 File、Folder，直接运行发布的 JSX。
function engine(paths) {
  class Folder {
    constructor(p) { this.fsName = path.resolve(p); this.exists = fs.existsSync(p); }
    getFiles() {
      return fs.readdirSync(this.fsName, { withFileTypes: true }).map((row) =>
        new (row.isDirectory() ? Folder : File)(path.join(this.fsName, row.name)));
    }
  }
  class File {
    constructor(p) {
      this.fsName = path.resolve(p);
      this.exists = fs.existsSync(p);
      this.name = encodeURI(path.basename(p));
      this.length = this.exists ? fs.statSync(p).size : 0;
    }
    open() { this.offset = 0; return this.exists; }
    read(n) {
      const data = fs.readFileSync(this.fsName, this.encoding === "BINARY" ? "latin1" : "utf8");
      if (!n) return data;
      const start = this.offset;
      this.offset += n;
      return data.slice(start, this.offset);
    }
    close() {}
  }
  Folder.myDocuments = new Folder(paths.docsDir);
  const app = {};
  const ctx = vm.createContext({ Folder, File, app });
  vm.runInContext(read("engine/presets.jsx"), ctx);
  return (ae, version) => {
    app.version = version;
    Folder.appPackage = new Folder(ae.home);
    return JSON.parse(ctx.AEV_Presets.libraryJson()).items;
  };
}

function panelPreviews(paths) {
  const js = read("js/library.js");
  const ctx = vm.createContext({
    state: {}, window: {}, AEV_Prefs: { pathKey: norm },
    loadOptionalJson(p, cb) {
      const file = path.join(paths.extDir, p);
      cb(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
    },
    engine(expr, cb) { cb(JSON.stringify(custom.read(paths))); },
    parseEngineResult: JSON.parse,
  });
  vm.runInContext(read("js/preset_identity.js"), ctx);
  vm.runInContext(js.slice(js.indexOf("function loadPresetIndex("), js.indexOf("function refreshPresetPreviews(")), ctx);
  ctx.loadPresetIndex();
  return ctx.previewForPreset;
}

test("无 Hub、缓存切换、缓存过期或损坏时，面板始终使用本宿主和本年份用户目录", (t) => {
  const { paths, first, last, local } = setup(t);
  const list = engine(paths);
  const check = (ae, version) => assert.deepEqual(list(ae, version).map(i => i.path), [local, ae.effect, ae.user]);
  check(first, "18.0");
  check(last, "26.1");
  for (const ae of [first, last, first]) {
    const result = sources.scanAePresets(paths, { aeExe: ae.exe });
    assert.equal(result.count, 2);
    check(first, "18.0");
    check(last, "26.1");
    assert.equal(norm(sources.readCatalog(paths).aeExe), norm(ae.exe));
  }
  assert.equal(sources.scanAePresets(paths, { aeExe: last.exe }).cached, true);
  const file = sources.catalogFile(paths, first.exe);
  const doc = sources.readCatalog(paths, first.exe);
  assert.notEqual(file, sources.catalogFile(paths, last.exe));
  // 证明 JSX 确实读了同一份缓存，且不混入其他安装目录中的路径。
  doc.items[0] = { ...doc.items.find(i => i.sourceKind === "install"), source: "cache" };
  doc.items[1] = { path: last.effect, sourceKind: "install" };
  write(file, JSON.stringify(doc));
  assert.equal(list(first, "18.0").find(i => i.sourceKind === "install").source, "cache");
  check(first, "18.0");
  write(file, JSON.stringify({ ...doc, scannedMs: Date.now() - 601000, items: [] }));
  check(first, "18.0");
  write(file, "{");
  check(first, "18.0");
  const same = { ...first, home: path.join(paths.docsDir, "portable/Support Files") };
  same.effect = write(path.join(same.home, "Presets/深层/a/b/c/d/e/f/便携.ffx"));
  check(same, "18.4");
  assert.equal(list(same, "22.0").some(i => i.sourceKind === "user"), false);
});

test("同版本不同安装路径分别缓存，切换只更新 Hub 当前快照", (t) => {
  const { paths, first } = setup(t);
  const other = path.join(paths.docsDir, "AE 2021/Support Files");
  const exe = write(path.join(other, "AfterFX.exe"));
  const file = write(path.join(other, "Presets/Other.ffx"));
  for (const target of [first.exe, exe, first.exe, exe]) {
    sources.scanAePresets(paths, { aeExe: target });
    const install = presets.list(paths).items.filter(i => i.sourceKind === "install");
    assert.deepEqual(install.map(i => norm(i.path)), [norm(target === exe ? file : first.effect)]);
  }
  assert.equal(sources.scanAePresets(paths, { aeExe: first.exe }).cached, true);
});

test("单独用其他安装渲染时选择该版本的内置文件，不改变默认预设库或混用 Adobe 用户预设", (t) => {
  const { paths, first, last, local } = setup(t);
  sources.scanAePresets(paths, { aeExe: first.exe });
  const rows = presets.renderRows(paths, [first.effect, first.user, local], true);
  for (let i = 0; i < 2; i++) {
    const plan = presets.renderPlanForAe(paths, rows, last.exe);
    assert.deepEqual(plan.rows.map(row => norm(row[0])), [norm(last.effect), norm(local)]);
    assert.deepEqual(plan.skipped.map(row => row.key), [first.user]);
    assert.deepEqual(plan.targets.map(([from, to]) => [norm(from), norm(to)]), [[norm(first.effect), norm(last.effect)]]);
    assert.equal(norm(sources.readCatalog(paths).aeExe), norm(first.exe));
    assert.equal(norm(sources.readCatalog(paths, last.exe).aeExe), norm(last.exe));
  }
});

test("改名、分类移动和完整副本共享预览，其他同名分类及两个用户库不串图", (t) => {
  const { paths, first, last } = setup(t);
  const copy = write(path.join(last.home, "Presets/Copy/Text/3D Text", path.basename(last.effect)));
  const different = write(path.join(last.home, "Presets/Edited/Text/3D Text", path.basename(last.effect)), "abc");
  const unrelated = write(path.join(last.home, "Presets/Shapes", path.basename(last.effect)));
  const moved = write(path.join(last.home, "Presets/Legacy/分离 XYZ 位置.ffx"));
  const old = path.join(first.home, "Presets/Transform/分离 XYZ 位置.ffx");
  const src = "previews/bundled/presets/one.webp";
  write(paths.bundledPresetManifest, JSON.stringify({ items: [
    { path: first.effect, src }, { path: old, src: "moved.webp" },
  ] }));
  const lookup = panelPreviews(paths);
  const list = engine(paths);
  function verify(rows) {
    for (const item of rows) {
      const expected = [last.effect, copy].includes(item.path) ? src : item.path === moved ? "moved.webp" : undefined;
      assert.equal(lookup(item)?.src, expected, item.path);
    }
  }
  verify(list(last, "26"));
  sources.scanAePresets(paths, { aeExe: last.exe });
  verify(list(last, "26"));
  const items = presets.list(paths).items;
  const get = (p) => items.find(i => norm(i.path) === norm(p));
  assert.equal(get(last.effect).thumb, get(copy).thumb);
  assert.equal(get(last.effect).rendered, true);
  assert.equal(get(moved).rendered, true);
  for (const item of items.filter(i => !i.external || i.sourceKind === "user")) assert.equal(item.rendered, false);
  assert.equal(get(different).rendered, false);
  assert.equal(get(unrelated).rendered, false);
  assert.equal(presets.renderRows(paths, [last.effect, copy], false).length, 0);
  assert.equal(presets.renderRows(paths, [last.effect, copy], true).length, 1);
});

test("跨版本使用同一个离线渲染槽和同一份自定义预览", (t) => {
  const { paths, first, last } = setup(t);
  const id = identity.key({ path: first.effect });
  const src = "previews/presets/test/preset_1001_0000.png";
  write(paths.presetPluginManifest, JSON.stringify({ items: [
    { path: first.effect, previewKey: id, src, folder: "test", sheet: 1001 },
  ] }));
  write(paths.bundledPresetManifest, JSON.stringify({ items: [{ path: last.effect, src: "old.webp" }] }));
  sources.scanAePresets(paths, { aeExe: last.exe });
  const installed = () => presets.list(paths).items.find(i => i.sourceKind === "install");
  assert.equal(norm(installed().thumb), norm(path.join(paths.dataDir, src)));
  assert.equal(panelPreviews(paths)(installed()).src, src);
  const rows = presets.renderRows(paths, [last.effect], true);
  assert.equal(rows[0][0], last.effect);
  assert.deepEqual(rows[0].slice(2), [id, first.effect]);
  const stillSrc = "previews/presets/custom/one.webp";
  write(path.join(paths.dataDir, stillSrc));
  custom.set(paths, first.effect, { stillSrc });
  assert.equal(installed().custom, true);
  assert.equal(panelPreviews(paths)(installed()).stillSrc, stillSrc);
  custom.set(paths, last.effect, { stillSrc });
  assert.equal(Object.keys(custom.read(paths).items).length, 1);
  assert.equal(custom.remove(paths, last.effect).removed, true);
  assert.equal(custom.resolve(paths, first.effect), null);
  const frame = write(path.join(paths.dataDir, src));
  write(paths.entries, ["one", first.effect, 1001].join("\t") + "\n");
  assert.equal(presets.clearPreview(last.effect, paths).removed, 1);
  assert.equal(fs.existsSync(frame), false);
  assert.equal(fs.readFileSync(paths.entries, "utf8").trim(), "");
  assert.equal(panelPreviews(paths)(installed()).src, "old.webp");
});

test("离线渲染器跨版重渲仍传入当前宿主文件，只更新一行预览记录", (t) => {
  const { paths, first, last } = setup(t);
  const runner = read("../../tools/run_plugin_preset_preview.jsx");
  const calls = [];
  class File {
    constructor(file) { this.file = path.resolve(file); this.exists = fs.existsSync(this.file); }
    open(mode) { this.mode = mode; return true; }
    read() { return fs.readFileSync(this.file, "utf8"); }
    write(text) { fs.writeFileSync(this.file, text, { flag: this.mode }); }
    close() {}
  }
  class Folder {
    constructor(p) { this.fsName = p; this.exists = fs.existsSync(p); }
  }
  Folder.myDocuments = new Folder(paths.docsDir);
  Folder.userData = new Folder(paths.appData);
  const ctx = vm.createContext({
    File, Folder, $: { evalFile() {} }, app: { quit() {} },
    AEV_PresetPreview: {
      renderJson(file, sheet, opts) {
        calls.push([file, sheet, opts.folder, opts.replaceShared]);
        return JSON.stringify({ status: "ok", frames: 1 });
      },
    },
  });
  vm.runInContext(read("engine/plugin_state.jsx"), ctx);
  for (const file of runner.match(/engine\/\w+\.jsx/g)) write(path.join(paths.extDir, file));
  fs.mkdirSync(paths.dataDir, { recursive: true });
  for (const ae of [first, last]) {
    sources.scanAePresets(paths, { aeExe: ae.exe });
    const [row] = presets.renderRows(paths, [ae.effect], true);
    write(paths.presetFolderMap, row.join("\t"));
    write(paths.todo, ae.effect);
    write(path.join(paths.probe, "preset_plugin_force.txt"), "selection");
    vm.runInContext(runner, ctx);
    const records = fs.readFileSync(paths.entries, "utf8").trim().split(/\r?\n/).filter(s => !s.startsWith("#"));
    assert.equal(records.length, 1);
    const cells = records[0].split("\t");
    assert.equal(cells[1], ae.effect);
    assert.equal(cells[13], identity.key({ path: first.effect }));
    write(paths.presetPluginManifest, JSON.stringify({ items: [
      { path: cells[1], sheet: Number(cells[2]), folder: cells[12], previewKey: cells[13], src: "preview.png" },
    ] }));
  }
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], [last.effect, calls[0][1], calls[0][2], true]);
});
