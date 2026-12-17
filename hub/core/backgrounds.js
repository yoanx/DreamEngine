const fs = require("node:fs");
const path = require("node:path");

const IMAGE_RE = /\.(png|jpe?g|webp|bmp|tiff?|gif)$/i;
const GIF_RE = /\.gif$/i;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

function samePath(a, b) {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

function isPngFile(file) {
  try {
    const fd = fs.openSync(file, "r");
    const head = Buffer.alloc(8);
    try {
      fs.readSync(fd, head, 0, head.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    return head.equals(PNG_SIGNATURE);
  } catch {
    return false;
  }
}

function uniquePath(targetDir, source, extension) {
  const ext = extension || path.extname(source);
  const base = path.basename(source, path.extname(source)) || "background";
  let target = path.join(targetDir, `${base}${ext}`);
  if (samePath(target, source) || !fs.existsSync(target)) return target;
  let n = 1;
  do {
    target = path.join(targetDir, `${base}_${n}${ext}`);
    n++;
  } while (fs.existsSync(target));
  return target;
}

function uniquePngPath(targetDir, source) {
  return uniquePath(targetDir, source, ".png");
}

function importImageAsPng({ source, targetDir, nativeImage }) {
  try {
    const image = nativeImage.createFromPath(source);
    if (!image || image.isEmpty()) {
      return { ok: false, reason: "decode_failed", source };
    }
    const png = image.toPNG();
    if (!Buffer.isBuffer(png) || png.length === 0) {
      return { ok: false, reason: "encode_failed", source };
    }

    fs.mkdirSync(targetDir, { recursive: true });
    const target = uniquePngPath(targetDir, source);
    const temp = `${target}.converting-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, png);
    fs.renameSync(temp, target);
    return { ok: true, path: target, source };
  } catch (error) {
    return {
      ok: false,
      reason: "convert_failed",
      source,
      detail: String(error && error.message ? error.message : error),
    };
  }
}

/**
 * GIF 是动图，不能走 nativeImage → toPNG（只会留下第一帧）。
 * 原样复制到背景目录，由 AE 当 footage 导入，动画才能保留。
 */
function copyGifBackground({ source, targetDir }) {
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    const target = uniquePath(targetDir, source, path.extname(source) || ".gif");
    if (samePath(target, source)) {
      return { ok: true, path: source, source, kind: "gif" };
    }
    fs.copyFileSync(source, target);
    return { ok: true, path: target, source, kind: "gif" };
  } catch (error) {
    return {
      ok: false,
      reason: "copy_failed",
      source,
      detail: String(error && error.message ? error.message : error),
    };
  }
}

/** 按格式导入一张预览背景：GIF 原样复制，其它静态图仍统一转成 PNG。 */
function importBackgroundFile({ source, targetDir, nativeImage }) {
  if (GIF_RE.test(String(source || ""))) {
    return copyGifBackground({ source, targetDir });
  }
  return importImageAsPng({ source, targetDir, nativeImage });
}

/**
 * Convert imported backgrounds to real PNG files by content, not extension.
 * Existing JPEG/WebP files with a misleading .png suffix are replaced in place.
 * GIF 跳过：转换会丢掉动画，坏文件也保持原样而不是删掉。
 */
function normalizeBackgroundDirectory({ dir, nativeImage }) {
  const converted = [];
  const invalid = [];
  if (!fs.existsSync(dir)) {
    return { converted, invalid };
  }

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !IMAGE_RE.test(entry.name)) continue;
    if (GIF_RE.test(entry.name)) continue;
    const source = path.join(dir, entry.name);
    if (entry.name.toLowerCase().endsWith(".png") && isPngFile(source)) continue;

    const result = importImageAsPng({ source, targetDir: dir, nativeImage });
    if (!result.ok) {
      invalid.push(source);
      continue;
    }
    converted.push(result.path);
    if (!samePath(result.path, source)) {
      try {
        fs.unlinkSync(source);
      } catch {
        // Conversion already succeeded. Keeping one stale source is safer than
        // deleting a newly written PNG when the source is temporarily locked.
      }
    }
  }
  return { converted, invalid };
}

module.exports = {
  IMAGE_RE,
  GIF_RE,
  isPngFile,
  importImageAsPng,
  copyGifBackground,
  importBackgroundFile,
  normalizeBackgroundDirectory,
};
