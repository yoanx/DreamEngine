const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createPaths } = require("../core/paths");
const presetPaths = require("../core/preset_paths");
const presets = require("../core/presets");

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-preset-paths-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });
  return { root, paths };
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text == null ? "x" : text, "utf8");
}

function writeJson(file, value) {
  write(file, JSON.stringify(value, null, 1));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

test("预设路径：默认目录不变，设置写入后 paths.presets 动态生效", () => {
  const { root, paths } = workspace();
  assert.equal(paths.presets, path.join(paths.userRoot, "presets"));

  const custom = path.join(root, "presets-d");
  presetPaths.writeSettings(paths, custom);
  assert.equal(presetPaths.currentRoot(paths), custom);
  assert.equal(paths.presets, custom);
  assert.equal(readJson(paths.presetSettings).root, custom);
  assert.equal(readJson(path.join(paths.dataDir, "preset_settings.json")).root, custom);

  presetPaths.writeSettings(paths, "");
  assert.equal(presetPaths.currentRoot(paths), path.join(paths.userRoot, "presets"));
});

test("用户设置缺失时读取扩展 data 中的镜像设置", () => {
  const { root, paths } = workspace();
  const mirrored = path.join(root, "mirror-presets");
  writeJson(path.join(paths.dataDir, "preset_settings.json"), { version: 1, root: mirrored });
  assert.equal(presetPaths.currentRoot(paths), mirrored);
});

test("切换预设根目录会复制完整目录、重映射元数据并删除旧目录", () => {
  const { root, paths } = workspace();
  const oldRoot = paths.presets;
  const target = path.join(root, "chosen-presets");
  fs.mkdirSync(target, { recursive: true });

  const preset = path.join(oldRoot, "分类", "demo.ffx");
  const sidecar = path.join(oldRoot, "分类", "readme.txt");
  write(preset, "preset");
  write(sidecar, "sidecar");

  writeJson(paths.presetCategories, {
    version: 1,
    categories: [{ id: "cat-1", name: "分类" }],
    assignments: { [preset.replace(/\\/g, "/").toLowerCase()]: "cat-1" },
    favorites: { [preset.replace(/\\/g, "/").toLowerCase()]: true },
  });
  writeJson(paths.presetCustomPreviews, {
    version: 1,
    items: {
      [preset.toLowerCase()]: {
        path: preset,
        webpSrc: "previews/presets/demo.webp",
        stillSrc: "previews/presets/demo.png",
      },
    },
  });
  writeJson(paths.presetManifest, {
    version: 1,
    items: [{ name: "demo", path: preset, src: "previews/presets/demo.png" }],
  });

  const result = presetPaths.migratePresetRoot(paths, target);
  assert.equal(result.ok, true);
  assert.equal(fs.existsSync(path.join(target, "分类", "demo.ffx")), true);
  assert.equal(fs.existsSync(path.join(target, "分类", "readme.txt")), true);
  assert.equal(fs.existsSync(oldRoot), false);
  assert.equal(paths.presets, target);

  const moved = path.join(target, "分类", "demo.ffx");
  const categories = readJson(paths.presetCategories);
  assert.equal(categories.assignments[moved.replace(/\\/g, "/").toLowerCase()], "cat-1");
  assert.equal(categories.favorites[moved.replace(/\\/g, "/").toLowerCase()], true);

  const custom = readJson(paths.presetCustomPreviews);
  const customRow = custom.items[moved.toLowerCase()];
  assert.ok(customRow);
  assert.equal(customRow.path, moved);

  const manifest = readJson(paths.presetManifest);
  assert.equal(manifest.items[0].path, moved);
});

test("目标目录非空时拒绝迁移且保留原预设", () => {
  const { root, paths } = workspace();
  const oldRoot = paths.presets;
  write(path.join(oldRoot, "keep.ffx"), "keep");
  const target = path.join(root, "occupied");
  write(path.join(target, "other.ffx"), "other");

  const result = presetPaths.migratePresetRoot(paths, target);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "target_not_empty");
  assert.equal(fs.existsSync(path.join(oldRoot, "keep.ffx")), true);
  assert.equal(paths.presets, oldRoot);
});

test("Hub 预设列表跟随迁移后的当前根目录", () => {
  const { root, paths } = workspace();
  write(path.join(paths.presets, "old.ffx"), "old");
  const target = path.join(root, "listed-presets");
  const result = presetPaths.migratePresetRoot(paths, target);
  assert.equal(result.ok, true);
  write(path.join(target, "new.ffx"), "new");

  const listed = presets.list(paths).items.filter((item) => !item.external);
  assert.deepEqual(
    listed.map((item) => item.path).sort(),
    [path.join(target, "new.ffx"), path.join(target, "old.ffx")].sort(),
  );
});

test("保存设置失败时回滚迁移，旧预设仍保留", () => {
  const { root, paths } = workspace();
  const oldRoot = paths.presets;
  write(path.join(oldRoot, "keep.ffx"), "keep");
  const target = path.join(root, "rollback-target");
  const originalRename = fs.renameSync;
  fs.renameSync = function (from, to) {
    if (to === paths.presetSettings) throw new Error("settings locked");
    return originalRename.call(fs, from, to);
  };
  try {
    const result = presetPaths.migratePresetRoot(paths, target);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "migration_failed");
  } finally {
    fs.renameSync = originalRename;
  }
  assert.equal(fs.existsSync(path.join(oldRoot, "keep.ffx")), true);
  assert.equal(fs.existsSync(target), false);
  assert.equal(paths.presets, oldRoot);
});

test("恢复默认会把自定义目录迁回默认目录并清空覆盖设置", () => {
  const { root, paths } = workspace();
  const custom = path.join(root, "custom-presets");
  fs.mkdirSync(custom, { recursive: true });
  write(path.join(custom, "nested", "a.ffx"), "a");
  presetPaths.writeSettings(paths, custom);

  const result = presetPaths.resetPresetRoot(paths);
  assert.equal(result.ok, true);
  assert.equal(fs.existsSync(path.join(paths.userRoot, "presets", "nested", "a.ffx")), true);
  assert.equal(fs.existsSync(custom), false);
  assert.equal(paths.presets, path.join(paths.userRoot, "presets"));
  assert.equal(readJson(paths.presetSettings).root, "");
});
