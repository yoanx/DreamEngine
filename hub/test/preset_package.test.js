const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const presetPackage = require("../core/preset_package");
const presets = require("../core/presets");
const previewPaths = require("../core/preview_paths");
const { createPaths } = require("../core/paths");

function makeWorkspace(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `de-preset-package-${label}-`));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });
  fs.mkdirSync(paths.presets, { recursive: true });
  return { root, paths };
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1), "utf8");
}

test("预设包只导出所选预设，并保留分类和预览", async () => {
  const source = makeWorkspace("source");
  const a = path.join(source.paths.presets, "转场", "a.ffx");
  const b = path.join(source.paths.presets, "文字", "b.ffx");
  fs.mkdirSync(path.dirname(a), { recursive: true });
  fs.mkdirSync(path.dirname(b), { recursive: true });
  fs.writeFileSync(a, "a", "utf8");
  fs.writeFileSync(b, "b", "utf8");
  const previewRoot = previewPaths.currentRoot(source.paths);
  const webp = path.join(previewRoot, "presets", "a.webp");
  const still = path.join(previewRoot, "presets", "a_still.webp");
  fs.mkdirSync(path.dirname(webp), { recursive: true });
  fs.writeFileSync(webp, "webp", "utf8");
  fs.writeFileSync(still, "still", "utf8");
  writeJson(source.paths.presetManifest, {
    version: 1,
    items: [{
      path: a,
      name: "a",
      folder: "a",
      frames: 2,
      fps: 24,
      duration: 0.08,
      format: "webp-sequence",
      webpSrc: "previews/presets/a.webp",
      stillSrc: "previews/presets/a_still.webp",
    }],
  });

  const zipFile = path.join(source.root, "selected.zip");
  const exported = await presetPackage.exportPresets(source.paths, zipFile, { presetPaths: [a] });
  assert.equal(exported.ok, true);
  assert.equal(exported.items, 1);
  assert.ok(fs.statSync(zipFile).size > 0);

  const target = makeWorkspace("target");
  const imported = await presetPackage.importPresets(target.paths, zipFile);
  assert.equal(imported.ok, true);
  assert.equal(imported.added, 1);
  assert.equal(fs.existsSync(path.join(target.paths.presets, "转场", "a.ffx")), true);
  const listed = presets.list(target.paths);
  assert.equal(listed.items[0].folderPath, "转场");
  assert.equal(listed.items[0].rendered, true);

  const repeated = await presetPackage.importPresets(target.paths, zipFile);
  assert.equal(repeated.ok, true);
  assert.equal(fs.existsSync(path.join(target.paths.presets, "转场", "a_1.ffx")), true);
});
