const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createPaths } = require("../core/paths");
const uiPrefs = require("../core/ui_prefs");

test("AE 导航从旧偏好默认进入圆形布局，切换时保留语言、主题、卡片及 AE 路径", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "de-panel-nav-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const paths = { uiPrefs: path.join(dir, "prefs.json") };
  assert.equal(uiPrefs.read(paths).panelNav, "orbit");
  const old = { version: 1, panelLang: "en", theme: "light", cardStyle: "overlay", aeExe: "AfterFX.exe" };
  uiPrefs.write(paths, old);
  assert.equal(uiPrefs.read(paths).panelNav, "orbit");
  assert.equal(uiPrefs.setPanelNav(paths, "classic").ok, true);
  assert.equal(uiPrefs.setPanelNav(paths, "bad").ok, false);
  assert.deepEqual(uiPrefs.read(paths), { ...old, panelNav: "classic", aePaths: [], hiddenAePaths: [] });
  uiPrefs.setTheme(paths, "dark");
  assert.equal(uiPrefs.read(paths).panelNav, "classic");
  assert.equal(uiPrefs.setPanelNav(paths, "orbit").ok, true);
  assert.deepEqual(uiPrefs.read(paths), { ...old, theme: "dark", panelNav: "orbit", aePaths: [], hiddenAePaths: [] });
});

test("ui_prefs：缺文件回退中文，非法语言不落盘", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ui-prefs-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });

  assert.equal(uiPrefs.read(paths).panelLang, "zh");

  const saved = uiPrefs.setPanelLang(paths, "en");
  assert.equal(saved.ok, true);
  assert.equal(uiPrefs.read(paths).panelLang, "en");

  const rejected = uiPrefs.setPanelLang(paths, "fr");
  assert.equal(rejected.ok, false);
  assert.equal(uiPrefs.read(paths).panelLang, "en");

  const doc = JSON.parse(fs.readFileSync(paths.uiPrefs, "utf8"));
  assert.equal(doc.panelLang, "en");
});

test("ui_prefs：主题默认深色，可切换浅色并保留其他偏好", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ui-theme-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });

  assert.equal(uiPrefs.read(paths).theme, "dark");
  uiPrefs.setPanelLang(paths, "en");
  const saved = uiPrefs.setTheme(paths, "light");
  assert.equal(saved.ok, true);
  assert.equal(uiPrefs.read(paths).theme, "light");
  assert.equal(uiPrefs.read(paths).panelLang, "en");

  const rejected = uiPrefs.setTheme(paths, "pink");
  assert.equal(rejected.ok, false);
  assert.equal(uiPrefs.read(paths).theme, "light");
});

test("ui_prefs 与面板读的是同一个文件", () => {
  const paths = createPaths({ docsDir: "C:/docs", appData: "C:/appdata" });
  assert.ok(paths.uiPrefs.replace(/\\/g, "/").endsWith("/DreamEngine/ui_prefs.json"));

  const lib = fs.readFileSync(
    path.join(__dirname, "..", "..", "cep", "com.dreamengine.panel", "js", "library.js"),
    "utf8",
  );
  assert.match(lib, /"\/DreamEngine\/ui_prefs\.json"/);
  assert.match(lib, /panelLang/);
  assert.match(lib, /theme/);
  assert.match(lib, /data-theme/);
});

test("ui_prefs：卡片呈现方式默认卡片下方，可切换卡片内并保留其他偏好", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-ui-card-style-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });

  assert.equal(uiPrefs.read(paths).cardStyle, "below");
  uiPrefs.setPanelLang(paths, "en");
  uiPrefs.setTheme(paths, "light");

  const saved = uiPrefs.setCardStyle(paths, "overlay");
  assert.equal(saved.ok, true);
  assert.equal(uiPrefs.read(paths).cardStyle, "overlay");
  assert.equal(uiPrefs.read(paths).theme, "light");
  assert.equal(uiPrefs.read(paths).panelLang, "en");

  const rejected = uiPrefs.setCardStyle(paths, "above");
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, "invalid_card_style");
  assert.equal(uiPrefs.read(paths).cardStyle, "overlay");
});

test("Hub 设置页提供卡片呈现方式并接入共享偏好", () => {
  const root = path.join(__dirname, "..");
  const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
  assert.match(main, /ui-prefs:setCardStyle/);
  assert.match(main, /uiPrefs\.setCardStyle\(paths, cardStyle\)/);

  const preload = fs.readFileSync(path.join(root, "preload.js"), "utf8");
  assert.match(
    preload,
    /setCardStyle: \(cardStyle\) => ipcRenderer\.invoke\("ui-prefs:setCardStyle", cardStyle\)/,
  );

  const html = fs.readFileSync(path.join(root, "renderer", "index.html"), "utf8");
  assert.match(html, /<select class="input" id="setCardStyle"/);
  assert.match(html, /<option value="below">卡片下方显示<\/option>/);
  assert.match(html, /<option value="overlay">卡片内显示<\/option>/);

  const app = fs.readFileSync(path.join(root, "renderer", "app.js"), "utf8");
  assert.match(app, /function applyCardStyle/);
  assert.match(app, /document\.documentElement\.dataset\.cardStyle = value/);
  assert.match(app, /applyCardStyle\(prefs && prefs\.cardStyle\)/);
  assert.match(app, /\$\("setCardStyle"\)\.addEventListener\("change"/);

  const css = fs.readFileSync(path.join(root, "renderer", "redesign.css"), "utf8");
  assert.match(css, /\[data-card-style="overlay"\] \.card-body/);
  assert.match(css, /linear-gradient\(transparent, rgba\(0, 0, 0, \.78\)\)/);
});

test("Hub 标题栏覆盖层跟随主题切换", () => {
  const main = fs.readFileSync(
    path.join(__dirname, "..", "main.js"),
    "utf8",
  );
  assert.match(main, /function titleBarOverlayFor/);
  assert.match(main, /mainWindow\.setTitleBarOverlay/);
  assert.match(main, /titleBarOverlay: titleBarOverlayFor/);
  assert.match(main, /ui-prefs:setTheme[\s\S]*applyTitleBarTheme/);
});
