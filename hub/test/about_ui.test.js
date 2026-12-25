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
  assert.doesNotMatch(detail, /about-tagline|AE 效果 \/ 预设 \/ 曲线 \/ 素材/, "详情区不再展示功能概述");
  assert.match(detail, /id="aboutTitle">DreamEngine<\/h2>[\s\S]*id="aboutVersion">v0\.3\.6</, "名称下方应紧跟版本号");
  assert.match(
    detail,
    /class="about-version-row"[\s\S]*id="aboutVersion">v0\.3\.6<\/span>[\s\S]*id="aboutCheckUpdate"[\s\S]*<\/div>\s*<small id="aboutUpdateStatus"/,
    "版本号与检查更新应在同一行（版本号在左、检查更新紧邻其右），状态文案在其下方",
  );
  assert.match(detail, /id="aboutUpdateStatus"/, "保留检查更新状态文案");
  assert.match(detail, /<small id="aboutUpdateStatus" hidden><\/small>/, "状态文案默认隐藏且不显示重复版本号");
  assert.doesNotMatch(detail, /当前版本/, "详情区默认不出现第二行版本号");
  assert.doesNotMatch(about, /当前版本 v/, "加载版本时不再写入默认状态文案");
  const setVersionBody = /function setVersion\(value\)\s*\{([^}]*)\}/.exec(about);
  assert.ok(setVersionBody, "缺少 setVersion");
  assert.doesNotMatch(setVersionBody[1], /setUpdateStatus/, "setVersion 不应触发状态文案");
  assert.match(about, /status\.hidden = !text/, "检查更新状态文案仅在需要时显示");
  assert.match(about, /setUpdateStatus\("正在连接 GitHub Releases…", "checking"\)/, "保留检查更新状态流程");
  assert.match(about, /\["aboutDouyin", "aboutGithub"\]/);
  assert.match(about, /byId\("aboutCopyQq"\)/);
  assert.match(about, /byId\("aboutCheckUpdate"\)/);
  assert.match(about, /loadAppVersion\(\)/);
  assert.doesNotMatch(about, /aboutDialog|btnOpenAbout|aboutClose|trapFocus/);
});

test("设置页左半与右侧统一底色并居中对称排布", () => {
  const settingsAbout = /#viewSettings \.settings-about\s*\{([^}]*display:\s*flex[^}]*)\}/s.exec(redesign);
  assert.ok(settingsAbout, "缺少设置页详情区样式");
  const block = settingsAbout[1];
  assert.match(block, /display:\s*flex/);
  assert.match(block, /flex-direction:\s*column/);
  assert.match(block, /align-items:\s*center/);
  assert.match(block, /justify-content:\s*safe center/);
  assert.match(block, /background:\s*transparent/);
  assert.doesNotMatch(block, /background:\s*#1b1e21|background:\s*var\(--surface/, "详情区不再使用灰色卡片底");
  assert.match(block, /border-right:\s*1px solid var\(--border\)/, "保留细分隔线");
  assert.match(redesign, /#viewSettings \.settings-about \.about-identity\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(redesign, /#viewSettings \.settings-about \.about-update\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(
    redesign,
    /#viewSettings \.settings-about \.about-version-row\s*\{[^}]*display:\s*flex[^}]*align-items:\s*center[^}]*justify-content:\s*center[^}]*gap:\s*10px/s,
    "版本号与检查更新同一行居中排布",
  );
  assert.match(redesign, /#viewSettings \.settings-about \.about-links\s*\{[^}]*max-width:\s*300px/s);
  assert.match(redesign, /#viewSettings \.settings-about \.about-link\s*\{[^}]*border-bottom:\s*1px solid var\(--border\)/s);
});

test("设置页右半保留全部原有设置项并独立纵向滚动", () => {
  const settings = settingsMarkup();
  const panelsAt = settings.indexOf('class="settings-panels"');
  const panels = settings.slice(panelsAt);
  for (const id of [
    "btnSyncAePresets", "btnEffectSyncCategories", "setPresetSync", "setEffectSync",
    "setAeExe", "setAeScriptPermission", "btnChooseAeExe", "btnClearAeExe", "btnRescanAe", "aeInstallations",
    "setPanelLang", "setTheme", "setCardStyle",
    "setPreviewRoot", "setPreviewSize", "btnChoosePreviewRoot", "btnResetPreviewRoot", "btnOpenPreviewRoot",
    "setPresets", "setPresetSize", "btnChoosePresetRoot", "btnResetPresetRoot", "btnOpenPresets",
    "setExtVersion", "btnOpenBg", "btnOpenProbe", "btnOpenExt",
    "setPanelReinstallStatus", "btnReinstallPanel",
    "setAeGuard",
  ]) {
    assert.match(panels, new RegExp(`id="${id}"`), `设置区缺少 ${id}`);
  }
  assert.equal((panels.match(/<div class="panel(?: [^"]*)?"[^>]*>/g) || []).length, 8, "右半设置区应保留 8 个设置分区");
  assert.match(redesign, /#viewSettings:not\(\[hidden\]\)\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/s);
  assert.match(redesign, /#viewSettings \.settings-panels\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(redesign, /#viewSettings \.settings-panels\s*\{[^}]*overflow-x:\s*hidden/s);
  assert.match(redesign, /#viewSettings \.settings-about\s*\{[^}]*height:\s*100%/s);
  assert.match(redesign, /#viewSettings \.settings-about\s*\{[^}]*overflow-y:\s*auto/s);
  assert.doesNotMatch(html, /id="aboutDialog"/);
  assert.doesNotMatch(html, /id="btnOpenAbout"/);
});
