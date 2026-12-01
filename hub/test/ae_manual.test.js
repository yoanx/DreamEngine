const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createPaths } = require("../core/paths");
const uiPrefs = require("../core/ui_prefs");
const { findAfterFX, bestAfterFX } = require("../core/ae");

function makeAfterFX(dir, year) {
  const support = path.join(dir, `Adobe After Effects ${year}`, "Support Files");
  fs.mkdirSync(support, { recursive: true });
  const exe = path.join(support, "AfterFX.exe");
  fs.writeFileSync(exe, "");
  return exe;
}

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
