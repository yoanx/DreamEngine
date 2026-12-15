const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadI18n() {
  const context = {
    window: {},
    document: {
      documentElement: { setAttribute() {} },
      body: { nodeType: 1, childNodes: [] },
    },
    MutationObserver: undefined,
  };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync(path.resolve(__dirname, "../renderer/i18n.js"), "utf8"),
    context,
  );
  return context.window.AEV_HubI18n;
}

test("Hub i18n 覆盖静态界面和常见动态状态", () => {
  const i18n = loadI18n();
  i18n.setLanguage("en");
  assert.equal(i18n.t("预设库"), "Presets");
  assert.equal(i18n.t("设置"), "Settings");
  assert.equal(i18n.t("使用文档"), "Usage Guide");
  assert.equal(i18n.t("卡片呈现方式"), "Card layout");
  assert.equal(i18n.t("卡片内显示"), "Overlay on thumbnail");
  assert.equal(i18n.t("已选择 3 个预设"), "Selected 3 presets");
  assert.equal(i18n.t("预览渲染 (4)"), "Preview render (4)");
  assert.equal(i18n.t("已生成 8 条动画预览"), "Generated 8 animated previews");
  assert.equal(i18n.t("未开启（AE 23.0）"), "Disabled (AE 23.0)");
  assert.equal(i18n.t("已选 0 项"), "Selected 0 items");
  assert.equal(i18n.t("已选 3 个预设"), "Selected 3 presets");
  assert.equal(i18n.t("已收藏 3 个所选预设"), "Added 3 selected presets to favorites");
  assert.equal(i18n.t("已将 3 个预设移动到分类"), "Moved 3 presets to the category");
  assert.equal(
    i18n.t("确定删除所选的 3 个预设？对应的 .ffx 文件会从预设库中移除。"),
    "Delete the 3 selected presets? Their .ffx files will be removed from the library.",
  );
  assert.equal(
    i18n.t("确定删除预设「A」？对应的 .ffx 文件会从预设库中移除。"),
    'Delete preset "A"? The .ffx file will be removed from the library.',
  );
  i18n.setLanguage("zh");
  assert.equal(i18n.t("预设库"), "预设库");
});
