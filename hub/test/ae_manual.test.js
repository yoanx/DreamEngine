const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createPaths } = require("../core/paths");
const uiPrefs = require("../core/ui_prefs");
const { findAfterFX, bestAfterFX, installationState, __internals } = require("../core/ae");

function makeAfterFX(dir, year) {
  const support = path.join(dir, `Adobe After Effects ${year}`, "Support Files");
  fs.mkdirSync(support, { recursive: true });
  const exe = path.join(support, "AfterFX.exe");
  fs.writeFileSync(exe, "");
  return exe;
}

function customRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ae-custom-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("多路径管理：迁移旧路径、去重、切换、移除、重新检测均保留其他安装", (t) => {
  const root = customRoot(t);
  const paths = createPaths({ docsDir: root, appData: root });
  const a = makeAfterFX(path.join(root, "第一套"), 2026);
  const b = makeAfterFX(path.join(root, "另一套"), 2026);
  const c = makeAfterFX(path.join(root, "Adobe"), 2021);
  const list = () => installationState(uiPrefs.read(paths), c, { roots: [], registered: [a, c] });
  uiPrefs.write(paths, { aeExe: a, theme: "light", panelNav: "classic" });
  assert.deepEqual(uiPrefs.read(paths).aePaths, [a]);
  assert.equal(uiPrefs.setAeExe(paths, b, { addOnly: true }).ok, true);
  assert.equal(uiPrefs.setAeExe(paths, b.replace(/\\/g, "/"), { addOnly: true }).duplicate, true);
  assert.equal(list().exe, a);
  assert.equal(list().installed.length, 3);
  assert.equal(list().installed.filter(row => row.saved).length, 2);
  assert.equal(list().installed.filter(row => row.version === "2026").length, 2);
  uiPrefs.setAeExe(paths, b);
  uiPrefs.setPanelLang(paths, "en");
  assert.equal(list().exe, b);
  assert.deepEqual(uiPrefs.read(paths).aePaths, [a, b]);
  uiPrefs.removeAePath(paths, a);
  assert.deepEqual(list().installed.map(row => row.exe), [c, b]);
  assert.ok(fs.existsSync(a));
  assert.equal(list().exe, b);
  uiPrefs.resetAeDetection(paths);
  assert.equal(list().installed.length, 3);
  assert.deepEqual(uiPrefs.read(paths).aePaths, [b]);
  uiPrefs.removeAePath(paths, b);
  assert.equal(list().exe, c);
  uiPrefs.setAeExe(paths, b);
  assert.ok(list().installed.some(row => row.exe === b));
  uiPrefs.clearAeExe(paths);
  assert.equal(list().exe, c);
  assert.deepEqual(uiPrefs.read(paths).aePaths, [b]);
  assert.equal(uiPrefs.read(paths).panelNav, "classic");
  assert.equal(uiPrefs.read(paths).theme, "light");
});

test("默认版本暂时不可用时保留其记录，恢复后优先使用，最后一套可移除", (t) => {
  const root = customRoot(t);
  const paths = createPaths({ docsDir: root, appData: root });
  const a = makeAfterFX(path.join(root, "外接盘"), 2021);
  const b = makeAfterFX(root, 2026);
  const list = () => installationState(uiPrefs.read(paths), "", { roots: [], registered: [b] });
  uiPrefs.setAeExe(paths, a);
  fs.unlinkSync(a);
  assert.deepEqual(list().missing, [a]);
  assert.equal(list().manualValid, false);
  assert.equal(list().exe, b);
  fs.writeFileSync(a, "");
  assert.equal(list().exe, a);
  uiPrefs.removeAePath(paths, a);
  uiPrefs.removeAePath(paths, b);
  assert.equal(list().exe, "");
  assert.deepEqual(list().installed, []);
});

test("自定义目录中的 InstallPath 可指向安装根、Support Files 或程序本身", (t) => {
  const exe = makeAfterFX(path.join(customRoot(t), "图像 制作", "自选目录"), "2025");
  const support = path.dirname(exe);
  for (const value of [path.dirname(support), support + path.sep, exe]) {
    const registered = __internals.adobeInstallCandidates(([, key]) => {
      if (!key.startsWith("HKCU\\SOFTWARE\\WOW6432Node")) throw new Error("key not found");
      return '    InstallPath    REG_SZ    "' + value + '"\r\n';
    });
    const found = findAfterFX({ roots: [], registered });
    assert.deepEqual(found.map((item) => item.exe), [exe]);
  }
});

test("直接扫描 Adobe 目录不重复拼接，兼容同级 AE 年份目录", (t) => {
  const root = customRoot(t);
  const adobe = path.join(root, "Adobe");
  const old = makeAfterFX(adobe, "2021");
  const latest = path.join(adobe, "AE2026", "Support Files", "AfterFX.exe");
  fs.mkdirSync(path.dirname(latest), { recursive: true });
  fs.writeFileSync(latest, "");
  const found = findAfterFX({ roots: [adobe], registered: [] });
  assert.deepEqual(found.map((entry) => entry.exe), [old, latest]);
  assert.equal(bestAfterFX({ installed: found }), latest);
});

test("卸载记录只采纳 AEFT 的安装目录，忽略同名字段和其它 Adobe 应用", (t) => {
  const folder = path.join(customRoot(t), "设计工具");
  const exe = makeAfterFX(folder, "2024");
  const key = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\";
  const roots = __internals.uninstallRoots(() => [
    key + "AEFT_24_1", "    InstallLocation    REG_SZ    " + folder,
    key + "PPRO_24_1", "    InstallLocation    REG_SZ    " + path.join(folder, "other"),
  ].join("\r\n"));
  assert.deepEqual(roots, [folder]);
  assert.equal(bestAfterFX({ roots, registered: [] }), exe);
});

test("手选版本优先于上次扫描，旧路径失效后用有效版本", (t) => {
  const home = customRoot(t);
  const old = makeAfterFX(path.join(home, "中文 目录"), "2021");
  const latest = makeAfterFX(home, "2026");
  const options = { roots: [], registered: [latest], manual: old, catalog: latest };
  assert.equal(bestAfterFX(options), old);
  assert.equal(bestAfterFX({ ...options, manual: "", catalog: old }), old);
  fs.unlinkSync(old);
  assert.equal(bestAfterFX({ ...options, catalog: old }), latest);
});

test("排除同名目录和伪后缀，避免误报安装成功", (t) => {
  const root = customRoot(t);
  const dir = path.join(root, "AfterFX.exe");
  const file = path.join(root, "OtherAfterFX.exe");
  fs.mkdirSync(dir);
  fs.writeFileSync(file, "");
  assert.deepEqual(findAfterFX({ roots: [], registered: [dir, file] }), []);
});

test("手动 AE 路径可以绕过默认目录扫描", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ae-manual-"));
  const exe = path.join(
    root,
    "AE2025",
    "Adobe After Effects 2025",
    "Support Files",
    "AfterFX.exe",
  );
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, "");
  try {
    const found = findAfterFX({ roots: [], registered: [], manual: [exe] });
    assert.equal(found.length, 1);
    assert.equal(found[0].exe, exe);
    assert.equal(found[0].version, "2025");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("手动 AE 路径优先于自动检测", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ae-priority-"));
  const autoExe = makeAfterFX(path.join(root, "Adobe"), "2021");
  const manualExe = makeAfterFX(path.join(root, "AE2025"), "2025");
  try {
    const got = bestAfterFX({
      roots: [root],
      registered: [],
      manual: [manualExe],
    });
    assert.equal(got, manualExe);
    assert.notEqual(got, autoExe);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("手动路径失效时回退到自动检测", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ae-fallback-"));
  const autoExe = makeAfterFX(path.join(root, "Adobe"), "2021");
  const missing = path.join(root, "AE2025", "Adobe After Effects 2025", "Support Files", "AfterFX.exe");
  try {
    const got = bestAfterFX({ roots: [root], registered: [], manual: [missing] });
    assert.equal(got, autoExe);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ui_prefs 持久化手动 AE 路径并保留面板语言", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ae-prefs-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });
  const exe = makeAfterFX(path.join(root, "AE2025"), "2025");
  try {
    const saved = uiPrefs.setAeExe(paths, exe);
    assert.equal(saved.ok, true);
    assert.equal(uiPrefs.read(paths).aeExe, exe);

    uiPrefs.setPanelLang(paths, "en");
    assert.equal(uiPrefs.read(paths).aeExe, exe);
    assert.equal(uiPrefs.read(paths).panelLang, "en");

    const cleared = uiPrefs.clearAeExe(paths);
    assert.equal(cleared.ok, true);
    assert.equal(uiPrefs.read(paths).aeExe, "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ui_prefs 拒绝非 AfterFX.exe 和不存在的路径", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ae-invalid-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });
  const other = path.join(root, "foo.exe");
  fs.writeFileSync(other, "");
  try {
    const wrongName = uiPrefs.setAeExe(paths, other);
    assert.equal(wrongName.ok, false);
    assert.equal(wrongName.reason, "invalid_ae_exe");

    const missing = uiPrefs.setAeExe(paths, path.join(root, "missing", "AfterFX.exe"));
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, "not_found");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
