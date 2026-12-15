const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const presets = require("../core/presets");
const presetCategories = require("../core/preset_categories");
const { createPaths } = require("../core/paths");

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-preset-folder-storage-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });
  fs.mkdirSync(paths.presets, { recursive: true });
  return { root, paths };
}

test("文件夹路径就是分类，空文件夹也进入分类列表", () => {
  const { root, paths } = workspace();
  try {
    fs.writeFileSync(path.join(paths.presets, "root.ffx"), "x", "utf8");
    fs.mkdirSync(path.join(paths.presets, "转场", "故障"), { recursive: true });
    fs.writeFileSync(path.join(paths.presets, "转场", "a.ffx"), "x", "utf8");
    fs.writeFileSync(path.join(paths.presets, "转场", "故障", "b.ffx"), "x", "utf8");
    fs.mkdirSync(path.join(paths.presets, "空分类", "子分类"), { recursive: true });

    const result = presets.list(paths);
    assert.deepEqual(
      new Set(result.folders),
      new Set(["转场", "转场/故障", "空分类", "空分类/子分类"]),
    );
    const byName = new Map(result.items.map((item) => [item.fileName, item]));
    assert.equal(byName.get("root.ffx").folderPath, "");
    assert.equal(byName.get("a.ffx").folderPath, "转场");
    assert.equal(byName.get("b.ffx").folderPath, "转场/故障");
    assert.equal(byName.get("b.ffx").category, "故障");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("导入、移动、创建和重命名分类都操作真实文件夹", () => {
  const { root, paths } = workspace();
  try {
    const source = path.join(root, "source.ffx");
    fs.writeFileSync(source, "x", "utf8");
    const imported = presets.importFiles([source], paths, "转场/故障");
    assert.equal(imported.imported.length, 1);
    assert.equal(fs.existsSync(path.join(paths.presets, "转场", "故障", "source.ffx")), true);

    const moved = presets.movePresetToCategory(paths, imported.imported[0], "文字");
    assert.equal(moved.ok, true);
    assert.equal(fs.existsSync(path.join(paths.presets, "文字", "source.ffx")), true);
    assert.equal(fs.existsSync(path.join(paths.presets, "转场", "故障", "source.ffx")), false);

    const created = presets.createCategoryFolder(paths, "新分类/子类");
    assert.equal(created.ok, true);
    assert.equal(fs.existsSync(path.join(paths.presets, "新分类", "子类")), true);

    const renamed = presets.renameCategoryFolder(paths, "新分类", "改名分类");
    assert.equal(renamed.ok, true);
    assert.equal(fs.existsSync(path.join(paths.presets, "改名分类", "子类")), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("旧分类归属迁移为真实文件夹", () => {
  const { root, paths } = workspace();
  try {
    const file = path.join(paths.presets, "old.ffx");
    fs.writeFileSync(file, "x", "utf8");
    const category = presetCategories.create(paths, "旧分类");
    assert.equal(category.ok, true);
    presetCategories.assign(paths, file, category.category.id);

    const result = presets.list(paths);
    const migrated = path.join(paths.presets, "旧分类", "old.ffx");
    assert.equal(fs.existsSync(migrated), true);
    assert.equal(fs.existsSync(file), false);
    assert.equal(result.items.find((item) => item.fileName === "old.ffx").folderPath, "旧分类");
    assert.equal(presetCategories.read(paths).assignments[presetCategories.pathKey(migrated)] || "", "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("扫描是只读操作，不清理失效收藏；显式删除才清理；非空分类不能删除", () => {
  const { root, paths } = workspace();
  try {
    const file = path.join(paths.presets, "分类", "a.ffx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "x", "utf8");
    presetCategories.toggleFavorite(paths, file);
    assert.equal(Object.keys(presetCategories.read(paths).favorites).length, 1);

    fs.unlinkSync(file);
    presets.list(paths);
    // 读接口不再写收藏表：只读目录、瞬时扫描失败或外部预设目录缺失时
    // 都不能静默清掉用户的收藏。
    assert.equal(Object.keys(presetCategories.read(paths).favorites).length, 1);

    // Hub 删除预设时走显式清理（main.js 的 presets:delete）
    assert.equal(presetCategories.removePath(paths, file).removed, true);
    assert.equal(Object.keys(presetCategories.read(paths).favorites).length, 0);

    fs.writeFileSync(file, "x", "utf8");
    const deleted = presets.deleteCategoryFolder(paths, "分类");
    assert.equal(deleted.ok, false);
    assert.equal(deleted.reason, "not_empty");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
