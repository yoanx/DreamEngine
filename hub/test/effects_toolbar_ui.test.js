const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function headerMarkup(html) {
  const start = html.indexOf('id="libraryHeader"');
  return html.slice(start, html.indexOf("</section>", start));
}

function effectsViewMarkup(html) {
  return html.slice(html.indexOf('id="viewEffects"'), html.indexOf('id="viewRender"'));
}

test("效果页工具栏用独立刷新图标按钮，不再有「…」下拉菜单", () => {
  const html = read("renderer/index.html");
  const css = read("renderer/redesign.css");
  const app = read("renderer/app.js");
  const effectsView = effectsViewMarkup(html);

  assert.doesNotMatch(html, /class="toolbar-more"/);
  assert.doesNotMatch(html, /data-toolbar-menu/);
  assert.doesNotMatch(html, /class="toolbar-menu"/);
  assert.doesNotMatch(css, /\.toolbar-more/);
  assert.doesNotMatch(css, /\.toolbar-menu/);
  assert.doesNotMatch(app, /data-toolbar-menu/);
  assert.doesNotMatch(app, /closeToolbarMenus/);

  assert.match(
    effectsView,
    /<button class="tool-icon" id="btnEffectRefresh" type="button" title="刷新效果库" aria-label="刷新效果库">\s*<svg viewBox="0 0 24 24" aria-hidden="true">[\s\S]*?<\/svg>\s*<\/button>/,
  );
  assert.doesNotMatch(effectsView, /btnEffectSelectUnrendered/);
  assert.doesNotMatch(effectsView, /btnEffectPreviewImport/);
  assert.doesNotMatch(effectsView, /btnEffectPreviewExport/);
  assert.match(effectsView, /id="btnEffectRefresh"/);
  assert.match(read("renderer/index.html"), /id="btnRefresh"/);
  assert.match(app, /\$\("btnEffectRefresh"\)\.addEventListener\("click", refreshEffects\);/);
});

test("效果页右上角集中三个操作按钮，顺序与预设页一致", () => {
  const html = read("renderer/index.html");
  const header = headerMarkup(html);
  assert.match(
    header,
    /id="btnPresetPackageImport"[\s\S]*id="btnPresetPackageExport"[\s\S]*id="btnImport"/,
  );
  assert.match(
    header,
    /id="btnEffectSelectUnrendered"[\s\S]*id="btnEffectPreviewImport"[\s\S]*id="btnEffectPreviewExport"/,
  );
  assert.match(
    header,
    /<button class="btn ghost" id="btnEffectSelectUnrendered" type="button" hidden>选择未渲染<\/button>/,
  );
  assert.match(
    header,
    /<button class="btn ghost" id="btnEffectPreviewImport" type="button" hidden>导入预览包<\/button>/,
  );
  assert.match(
    header,
    /<button class="btn ghost" id="btnEffectPreviewExport" type="button" hidden>导出预览包<\/button>/,
  );
});

test("setView 统一管理预设页与效果页的右上角按钮显隐", () => {
  const app = read("renderer/app.js");
  assert.match(
    app,
    /for \(const id of \["btnImport", "btnPresetPackageImport", "btnPresetPackageExport"\]\) \{\s*const button = \$\(id\);\s*if \(button\) button\.hidden = target !== "presets";\s*\}/,
  );
  assert.match(
    app,
    /for \(const id of \["btnEffectSelectUnrendered", "btnEffectPreviewImport", "btnEffectPreviewExport"\]\) \{\s*const button = \$\(id\);\s*if \(button\) button\.hidden = target !== "effects";\s*\}/,
  );
});

test("效果页右上角按钮复用原事件处理函数，i18n 文案齐全", () => {
  const app = read("renderer/app.js");
  const i18n = read("renderer/i18n.js");
  assert.match(app, /\$\("btnEffectPreviewImport"\)\.addEventListener\("click", importEffectPreviewPackage\);/);
  assert.match(app, /\$\("btnEffectPreviewExport"\)\.addEventListener\("click", openEffectExportDialog\);/);
  assert.match(app, /\$\("btnEffectSelectUnrendered"\)\.addEventListener\("click", selectUnrenderedEffects\);/);
  for (const label of ["选择未渲染", "导入预览包", "导出预览包", "刷新效果库"]) {
    assert.match(i18n, new RegExp(`"${label}":\\s*"[^"]+"`));
  }
});

test("窄屏下右上角按钮允许换行，不挤破顶栏", () => {
  const css = read("renderer/redesign.css");
  assert.match(css, /\.library-head-actions \{[^}]*flex-wrap: wrap;/);
});
