const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createPaths } = require("../core/paths");
const customPreviews = require("../core/custom_previews");
const presets = require("../core/presets");
const presetPackage = require("../core/preset_package");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dreamengine-custom-preview-"));
  const paths = createPaths({ docsDir: path.join(root, "docs"), appData: path.join(root, "appdata") });
  fs.mkdirSync(paths.presets, { recursive: true });
  fs.mkdirSync(path.join(paths.dataDir, "previews/presets/custom"), { recursive: true });
  const preset = path.join(paths.presets, "demo.ffx");
  fs.writeFileSync(preset, "ffx");
  return { root, paths, preset };
}

test("自定义预览元数据可写入并解析绝对文件", () => {
  const { root, paths, preset } = fixture();
  const webp = path.join(paths.dataDir, "previews/presets/custom/demo.webp");
  fs.writeFileSync(webp, "webp");
  try {
    const result = customPreviews.set(paths, preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/demo.webp",
      frames: 24,
      fps: 24,
      duration: 1,
      sourceType: "mp4",
      originalName: "demo.mp4",
    });
    assert.equal(result.ok, true);
    const got = customPreviews.resolve(paths, preset);
    assert.equal(got.custom, true);
    assert.equal(got.webpSrc, webp);
    assert.equal(got.frames, 24);
    assert.equal(got.updatedAt, result.item.updatedAt);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("移动预设路径时同步移动自定义预览 key", () => {
  const { root, paths, preset } = fixture();
  const moved = path.join(paths.presets, "moved.ffx");
  const webp = path.join(paths.dataDir, "previews/presets/custom/demo.webp");
  fs.writeFileSync(webp, "webp");
  try {
    customPreviews.set(paths, preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/demo.webp",
      frames: 24,
    });
    fs.renameSync(preset, moved);
    assert.equal(customPreviews.move(paths, preset, moved).ok, true);
    assert.equal(customPreviews.resolve(paths, preset), null);
    assert.equal(customPreviews.resolve(paths, moved).custom, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("删除自定义预览会删除专属文件", () => {
  const { root, paths, preset } = fixture();
  const webp = path.join(paths.dataDir, "previews/presets/custom/demo.webp");
  fs.writeFileSync(webp, "webp");
  try {
    customPreviews.set(paths, preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/demo.webp",
      frames: 24,
    });
    const result = customPreviews.remove(paths, preset);
    assert.equal(result.ok, true);
    assert.equal(fs.existsSync(webp), false);
    assert.equal(customPreviews.resolve(paths, preset), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("预设包导入导出保留自定义预览", async () => {
  const sourceFixture = fixture();
  const targetFixture = fixture();
  const webp = path.join(sourceFixture.paths.dataDir, "previews/presets/custom/demo.webp");
  fs.writeFileSync(webp, "webp");
  const zip = path.join(sourceFixture.root, "preset-package.zip");
  try {
    customPreviews.set(sourceFixture.paths, sourceFixture.preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/demo.webp",
      frames: 24,
      fps: 24,
      duration: 1,
    });
    const exported = await presetPackage.exportPresets(sourceFixture.paths, zip, {
      presetPaths: [sourceFixture.preset],
    });
    assert.equal(exported.ok, true);
    const imported = await presetPackage.importPresets(targetFixture.paths, zip);
    assert.equal(imported.ok, true);
    const item = presets.list(targetFixture.paths).items.find((row) => row.name === "demo_1");
    assert.equal(item.custom, true);
    assert.ok(fs.existsSync(item.webpSrc));
  } finally {
    fs.rmSync(sourceFixture.root, { recursive: true, force: true });
    fs.rmSync(targetFixture.root, { recursive: true, force: true });
  }
});
test("重复上传会原子替换元数据", () => {
  const { root, paths, preset } = fixture();
  const a = path.join(paths.dataDir, "previews/presets/custom/a.webp");
  const b = path.join(paths.dataDir, "previews/presets/custom/b.webp");
  fs.writeFileSync(a, "a");
  fs.writeFileSync(b, "b");
  try {
    assert.equal(customPreviews.set(paths, preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/a.webp",
      frames: 1,
    }).ok, true);
    assert.equal(customPreviews.set(paths, preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/b.webp",
      frames: 2,
    }).ok, true);
    assert.equal(customPreviews.resolve(paths, preset).webpSrc, b);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("presets.list 使用自定义预览覆盖自动预览", () => {
  const { root, paths, preset } = fixture();
  const webp = path.join(paths.dataDir, "previews/presets/custom/demo.webp");
  fs.writeFileSync(webp, "webp");
  try {
    customPreviews.set(paths, preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/demo.webp",
      frames: 24,
      fps: 24,
      duration: 1,
    });
    const item = presets.list(paths).items.find((row) => row.path === preset);
    assert.equal(item.custom, true);
    assert.equal(item.webpSrc, webp);
    assert.equal(item.rendered, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("文件缺失时不返回失效自定义预览", () => {
  const { root, paths, preset } = fixture();
  try {
    customPreviews.set(paths, preset, {
      format: "webp-animated",
      webpSrc: "previews/presets/custom/missing.webp",
      frames: 24,
    });
    assert.equal(customPreviews.resolve(paths, preset), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});