const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "renderer", "index.html"), "utf8");
const about = fs.readFileSync(path.join(root, "renderer", "about.js"), "utf8");
const redesign = fs.readFileSync(path.join(root, "renderer", "redesign.css"), "utf8");

function settingsMarkup() {
  const start = html.indexOf('<section class="view" id="viewSettings"');
  assert.ok(start > 0, "缺少设置页");
  const end = html.indexOf("\n  </section>", start);
  assert.ok(end > start, "设置页缺少结束标签");
  return html.slice(start, end);
}

test("Hub 顶栏 Logo 保留展示但不再作为详情/关于入口", () => {
  const topbar = html.slice(0, html.indexOf("</header>"));
  assert.doesNotMatch(topbar, /id="brandMark"/);
  assert.doesNotMatch(topbar, /aboutDialog/);
  assert.doesNotMatch(topbar, /<button[^>]*class="brand-mark"/);
  assert.match(topbar, /<span class="brand-mark" aria-hidden="true">\s*<img src="brand-mark\.png" alt="">\s*<\/span>/);
});

test("设置页左半直接嵌入原 aboutDialog 的详情/关于内容", () => {
  const settings = settingsMarkup();
  const aboutAt = settings.indexOf('class="about-card settings-about"');
  const panelsAt = settings.indexOf('class="settings-panels"');
  assert.ok(aboutAt > 0, "设置页缺少详情/关于区域");
  assert.ok(panelsAt > aboutAt, "详情/关于区域应位于设置项区域左侧");
  const detail = settings.slice(0, panelsAt);
  assert.doesNotMatch(detail, /modal-mask|about-mask|role="dialog"|aboutClose/);
  for (const id of [
    "aboutTitle", "aboutVersion", "aboutUpdate", "aboutUpdateStatus",
    "aboutCheckUpdate", "aboutDouyin", "aboutGithub", "aboutCopyQq",
    "aboutQqNumber", "aboutCopyQqLabel",
  ]) {
    assert.match(detail, new RegExp(`id="${id}"`), `详情区缺少 ${id}`);
  }
  assert.match(detail, /AE 效果 \/ 预设 \/ 曲线 \/ 素材/);
  assert.match(about, /\["aboutDouyin", "aboutGithub"\]/);
  assert.match(about, /byId\("aboutCopyQq"\)/);
  assert.match(about, /byId\("aboutCheckUpdate"\)/);
  assert.match(about, /loadAppVersion\(\)/);
  assert.doesNotMatch(about, /aboutDialog|btnOpenAbout|aboutClose|trapFocus/);
});

test("设置页右半保留全部原有设置项并独立纵向滚动", () => {
  const settings = settingsMarkup();
  const panelsAt = settings.indexOf('class="settings-panels"');
  const panels = settings.slice(panelsAt);
  for (const id of [
    "btnSyncAePresets", "btnEffectSyncCategories", "setPresetSync", "setEffectSync",
    "setAeExe", "setAeScriptPermission", "btnChooseAeExe", "btnClearAeExe",
    "setPanelLang", "setTheme", "setCardStyle",
    "setPreviewRoot", "setPreviewSize", "btnChoosePreviewRoot", "btnResetPreviewRoot", "btnOpenPreviewRoot",
    "setPresets", "setPresetSize", "btnChoosePresetRoot", "btnResetPresetRoot", "btnOpenPresets",
    "setExtVersion", "btnOpenBg", "btnOpenProbe", "btnOpenExt",
    "setAeGuard",
  ]) {
    assert.match(panels, new RegExp(`id="${id}"`), `设置区缺少 ${id}`);
  }
  assert.equal((panels.match(/<div class="panel">/g) || []).length, 7, "右半设置区应保留 7 个设置分区");
  assert.match(redesign, /#viewSettings:not\(\[hidden\]\)\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/s);
  assert.match(redesign, /#viewSettings \.settings-panels\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(redesign, /#viewSettings \.settings-panels\s*\{[^}]*overflow-x:\s*hidden/s);
  assert.match(redesign, /#viewSettings \.settings-about\s*\{[^}]*height:\s*100%/s);
  assert.match(redesign, /#viewSettings \.settings-about\s*\{[^}]*overflow-y:\s*auto/s);
  assert.doesNotMatch(html, /id="aboutDialog"/);
  assert.doesNotMatch(html, /id="btnOpenAbout"/);
});
