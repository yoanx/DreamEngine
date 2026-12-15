const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "renderer", "index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "renderer", "app.js"), "utf8");
const i18n = fs.readFileSync(path.join(root, "renderer", "i18n.js"), "utf8");
const style = fs.readFileSync(path.join(root, "renderer", "style.css"), "utf8");
const redesign = fs.readFileSync(path.join(root, "renderer", "redesign.css"), "utf8");

test("左侧导航在使用文档按钮之上沉底，入口位于设置上方", () => {
  const docsIndex = html.indexOf('data-view="docs"');
  const settingsIndex = html.indexOf('data-view="settings"');
  assert.ok(docsIndex > 0, "缺少使用文档入口");
  assert.ok(docsIndex < settingsIndex, "使用文档应位于设置按钮上方");
  assert.match(html, /class="tab rail-docs" data-view="docs" title="使用文档" aria-label="使用文档"/);
  assert.match(redesign, /\.tabs \.rail-docs \{ margin-top: auto; \}/);
  assert.doesNotMatch(redesign, /\.tabs \.rail-settings \{ margin-top: auto; \}/);
});

test("使用文档页面接入现有视图切换", () => {
  assert.match(html, /<section class="view" id="viewDocs" hidden data-i18n-ignore>/);
  assert.match(app, /docs: \{ eyebrow: "GUIDE", title: "使用文档" \}/);
  assert.match(app, /\$\("viewDocs"\)\.hidden = target !== "docs";/);
  assert.match(style, /#viewRender, #viewSettings, #viewDocs \{ overflow-y: auto;/);
  assert.match(style, /\.docs-section h2/);
  assert.match(style, /\.docs-tip/);
});

test("使用文档按配置、渲染、Hub、AE 面板的顺序组织", () => {
  const headings = ["1</span>配置", "2</span>渲染", "3</span>HUB 使用", "4</span>AE 面板使用"];
  let cursor = -1;
  for (const heading of headings) {
    const index = html.indexOf(heading);
    assert.ok(index > cursor, `缺少或顺序错误：${heading}`);
    cursor = index;
  }
  assert.match(html, /窗口 → 扩展 → DreamEngine/);
  assert.match(html, /允许脚本写入文件和访问网络/);
  assert.match(html, /卡片呈现方式/);
});

test("使用文档按钮文案走 i18n", () => {
  assert.match(i18n, /"使用文档": "Usage Guide"/);
  assert.match(i18n, /"卡片呈现方式": "Card layout"/);
  assert.match(i18n, /"卡片下方显示": "Below thumbnail"/);
  assert.match(i18n, /"卡片内显示": "Overlay on thumbnail"/);
  /* 正文固定中文，不被界面语言逐词翻译 */
  assert.match(i18n, /data-i18n-ignore/);
});
