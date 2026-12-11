const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { execFileSync } = require("node:child_process");
const sharp = require("sharp");
const yazl = require("yazl");
const { createPaths } = require("../core/paths");
const customPreviews = require("../core/custom_previews");
const importer = require("../core/custom_preview_import");
const ffmpeg = importer.bundledFfmpegPath();

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dreamengine-preview-import-"));
  const paths = createPaths({ docsDir: path.join(root, "docs"), appData: path.join(root, "appdata") });
  fs.mkdirSync(paths.presets, { recursive: true });
  fs.mkdirSync(paths.dataDir, { recursive: true });
  const preset = path.join(paths.presets, "demo.ffx");
  fs.writeFileSync(preset, "ffx");
  return { root, paths, preset };
}

async function makePng(file, color) {
  await sharp({ create: { width: 64, height: 48, channels: 4, background: color } }).png().toFile(file);
}

function makeZip(file, entries) {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    for (const entry of entries) zip.addFile(entry.source, entry.name);
    zip.outputStream.pipe(fs.createWriteStream(file)).on("close", resolve).on("error", reject);
    zip.end();
  });
}

test("单张 PNG 会生成静态自定义预览", async () => {
  const { root, paths, preset } = fixture();
  const source = path.join(root, "still.png");
  await makePng(source, { r: 80, g: 120, b: 160, alpha: 1 });
  try {
    const result = await importer.importFile(paths, preset, source, { fps: 24 });
    assert.equal(result.ok, true);
    const preview = customPreviews.resolve(paths, preset);
    assert.equal(preview.custom, true);
    assert.equal(preview.animated, false);
    assert.ok(fs.existsSync(preview.stillSrc));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("PNG 序列 ZIP 按用户 FPS 生成动画 WebP", async () => {
  const { root, paths, preset } = fixture();
  const a = path.join(root, "frame_2.png");
  const b = path.join(root, "frame_10.png");
  const zip = path.join(root, "frames.zip");
  await makePng(a, { r: 255, g: 0, b: 0, alpha: 1 });
  await makePng(b, { r: 0, g: 0, b: 255, alpha: 1 });
  await makeZip(zip, [
    { source: b, name: "frame_10.png" },
    { source: a, name: "frame_2.png" },
  ]);
  try {
    const result = await importer.importFile(paths, preset, zip, { fps: 12 });
    assert.equal(result.ok, true);
    const preview = customPreviews.resolve(paths, preset);
    assert.equal(preview.animated, true);
    assert.equal(preview.fps, 12);
    assert.ok(fs.existsSync(preview.webpSrc));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("MP4 会使用内置 FFmpeg 生成动画 WebP", async () => {
  const { root, paths, preset } = fixture();
  const source = path.join(root, "demo.mp4");
  execFileSync(ffmpeg, [
    "-y",
    "-f", "lavfi",
    "-i", "color=c=red:s=64x48:d=0.4:r=12",
    "-pix_fmt", "yuv420p",
    source,
  ], { windowsHide: true, stdio: "ignore" });
  try {
    const result = await importer.importFile(paths, preset, source, { fps: 12 });
    assert.equal(result.ok, true);
    const preview = customPreviews.resolve(paths, preset);
    assert.equal(preview.animated, true);
    assert.equal(preview.sourceType, "mp4");
    assert.ok(fs.existsSync(preview.webpSrc));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("MP4 未填帧率时使用源视频帧率", async () => {
  const { root, paths, preset } = fixture();
  const source = path.join(root, "source-fps.mp4");
  execFileSync(ffmpeg, [
    "-y",
    "-f", "lavfi",
    "-i", "color=c=blue:s=64x48:d=0.5:r=12",
    "-pix_fmt", "yuv420p",
    source,
  ], { windowsHide: true, stdio: "ignore" });
  try {
    const result = await importer.importFile(paths, preset, source, { fps: 0 });
    assert.equal(result.ok, true);
    const preview = customPreviews.resolve(paths, preset);
    assert.equal(preview.fps, 12);
    assert.equal(preview.frames, 6);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("没有 PNG 的 ZIP 返回明确错误且不覆盖旧预览", async () => {
  const { root, paths, preset } = fixture();
  const txt = path.join(root, "readme.txt");
  const zip = path.join(root, "bad.zip");
  fs.writeFileSync(txt, "not an image");
  await makeZip(zip, [{ source: txt, name: "readme.txt" }]);
  try {
    const result = await importer.importFile(paths, preset, zip, { fps: 24 });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "no_png_frames");
    assert.equal(customPreviews.resolve(paths, preset), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});