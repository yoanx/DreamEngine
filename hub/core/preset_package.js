/* DreamEngine preset package: selected presets + their rendered previews. */
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const yauzl = require("yauzl");
const yazl = require("yazl");
const presets = require("./presets");
const previewPaths = require("./preview_paths");
const customPreviews = require("./custom_previews");

const SCHEMA = "dreamengine.preset-package";
const VERSION = 1;

function norm(value) {
  return String(value || "").replace(/\\/g, "/").toLowerCase();
}

function safeRelative(value) {
  const raw = String(value || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!raw) return "";
  const normalized = path.posix.normalize(raw);
  if (normalized === "." || normalized.startsWith("../") || normalized.includes("/../")) return "";
  return normalized;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 1), "utf8");
  fs.renameSync(temp, file);
}

function expandPattern(value, frames) {
  const text = String(value || "");
  if (!text.includes("%04d")) return text ? [text] : [];
  const output = [];
  const count = Math.max(1, Number(frames) || 1);
  for (let index = 0; index < count; index += 1) {
    output.push(text.replace("%04d", String(index).padStart(4, "0")));
  }
  return output;
}

function sourceFile(paths, value) {
  if (!value) return "";
  if (path.isAbsolute(String(value))) return path.normalize(String(value));
  return previewPaths.resolveFile(paths, value);
}

function uniqueName(used, wanted) {
  let name = wanted;
  let n = 1;
  while (used.has(name.toLowerCase())) {
    const ext = path.extname(wanted);
    name = path.basename(wanted, ext) + "_" + n + ext;
    n += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

function previewForItem(paths, item, fileMap, usedFiles) {
  const preview = {
    source: item.custom ? "custom" : "generated",
    format: String(item.format || "png"),
    frames: Number(item.frames) || 0,
    fps: Number(item.fps) || 0,
    duration: Number(item.duration) || 0,
  };
  const folder = String(item.folder || "preset").replace(/[^a-z0-9_-]+/gi, "_") || "preset";
  const add = (value, field) => {
    const source = sourceFile(paths, value);
    if (!source || !fs.existsSync(source)) return "";
    const key = norm(source);
    let packagePath = fileMap.get(key);
    if (!packagePath) {
      packagePath = "previews/presets/" + folder + "/" + uniqueName(usedFiles, path.basename(source));
      fileMap.set(key, packagePath);
    }
    preview[field] = packagePath;
    return packagePath;
  };
  if (item.webpSrc) add(item.webpSrc, "webpSrc");
  if (item.stillSrc) add(item.stillSrc, "stillSrc");
  if (item.framePattern) {
    const first = String(item.framePattern).replace("%04d", "0000");
    const source = sourceFile(paths, first);
    if (source && fs.existsSync(source)) {
      const patternPath = "previews/presets/" + folder + "/" + uniqueName(usedFiles, path.basename(first));
      preview.frameSrc = patternPath.replace("0000", "%04d");
      for (const frameSource of expandPattern(item.framePattern, item.frames)) {
        const absolute = sourceFile(paths, frameSource);
        if (absolute && fs.existsSync(absolute)) {
          fileMap.set(norm(absolute), patternPath.replace("0000", path.basename(frameSource).match(/(\d{4})\./)?.[1] || "0000"));
        }
      }
    }
  }
  if (!preview.webpSrc && !preview.stillSrc && !preview.frameSrc && item.thumb) {
    add(item.thumb, "src");
  }
  return preview;
}

function collectPreviewFiles(preview, fileMap) {
  const files = new Set();
  const add = (value, frames) => {
    for (const relative of expandPattern(value, frames)) {
      for (const [source, target] of fileMap.entries()) {
        if (target === relative || target === relative.replace("%04d", "0000")) files.add(source);
      }
    }
  };
  if (preview.webpSrc) add(preview.webpSrc, 1);
  if (preview.stillSrc) add(preview.stillSrc, 1);
  if (preview.frameSrc) add(preview.frameSrc, preview.frames);
  if (preview.src) add(preview.src, 1);
  return files;
}

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => error ? reject(error) : resolve(zip));
  });
}

function openEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream));
  });
}

async function extractZip(zipFile, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const zip = await openZip(zipFile);
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      try { zip.close(); } catch {}
      reject(error);
    };
    zip.on("error", fail);
    zip.on("end", () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    zip.on("entry", async (entry) => {
      try {
        const name = safeRelative(entry.fileName);
        if (!name || name.endsWith("/") || (name !== "manifest.json" && !name.startsWith("presets/") && !name.startsWith("previews/"))) {
          zip.readEntry();
          return;
        }
        const target = path.resolve(targetDir, name.replace(/\//g, path.sep));
        const root = path.resolve(targetDir);
        if (!target.startsWith(root + path.sep)) throw new Error("unsafe_zip_path");
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const stream = await openEntry(zip, entry);
        await pipeline(stream, fs.createWriteStream(target));
        zip.readEntry();
      } catch (error) {
        fail(error);
      }
    });
    zip.readEntry();
  });
}

async function exportPresets(paths, zipFile, options = {}) {
  const listed = presets.list(paths);
  const wanted = new Set((Array.isArray(options.presetPaths) ? options.presetPaths : []).map(norm));
  const selected = (listed.items || []).filter((item) =>
    !item.external && (!wanted.size || wanted.has(norm(item.path))),
  );
  if (!selected.length) return { ok: false, reason: "nothing_to_export" };

  const fileMap = new Map();
  const usedFiles = new Set();
  const entries = [];
  for (const item of selected) {
    const relative = path.relative(paths.presets, item.path).replace(/\\/g, "/");
    if (!relative || relative.startsWith("../")) continue;
    const packagePreset = "presets/" + relative;
    const preview = previewForItem(paths, item, fileMap, usedFiles);
    entries.push({
      path: packagePreset,
      name: item.name,
      categoryPath: path.posix.dirname(relative) === "." ? "" : path.posix.dirname(relative),
      preview: Object.keys(preview).length > 4 ? preview : null,
    });
    fileMap.set(norm(item.path), packagePreset);
  }
  if (!entries.length) return { ok: false, reason: "nothing_to_export" };

  const files = new Set();
  for (const value of fileMap.values()) files.add(value);
  const manifest = {
    schema: SCHEMA,
    version: VERSION,
    createdAt: new Date().toISOString(),
    presets: entries,
    files: [...files],
  };
  fs.mkdirSync(path.dirname(zipFile), { recursive: true });
  await new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 1), "utf8"), "manifest.json");
    for (const packagePath of files) {
      let source = "";
      if (packagePath.startsWith("presets/")) {
        source = path.join(paths.presets, packagePath.slice("presets/".length).replace(/\//g, path.sep));
      } else {
        for (const [absolute, target] of fileMap.entries()) {
          if (target === packagePath || target === packagePath.replace("%04d", "0000")) {
            source = absolute;
            break;
          }
        }
      }
      if (source && fs.existsSync(source)) zip.addFile(source, packagePath);
    }
    const output = fs.createWriteStream(zipFile);
    output.on("close", resolve);
    output.on("error", reject);
    zip.outputStream.on("error", reject);
    zip.outputStream.pipe(output);
    zip.end();
  });
  return { ok: true, path: zipFile, items: entries.length, files: files.size };
}

function uniqueTarget(dir, name) {
  let target = path.join(dir, name);
  if (!fs.existsSync(target)) return target;
  const base = name.replace(/\.ffx$/i, "");
  let n = 1;
  while (fs.existsSync(path.join(dir, base + "_" + n + ".ffx"))) n += 1;
  return path.join(dir, base + "_" + n + ".ffx");
}

async function importPresets(paths, zipFile) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dreamengine-preset-package-"));
  try {
    await extractZip(zipFile, temp);
    const manifest = readJson(path.join(temp, "manifest.json"), null);
    if (!manifest || manifest.schema !== SCHEMA || Number(manifest.version) !== VERSION) {
      return { ok: false, reason: "invalid_package" };
    }
    const imported = [];
    const skipped = [];
    const previewRoot = previewPaths.currentRoot(paths);
    const importId = Date.now().toString(36);
    const manifestFile = paths.presetManifest;
    const local = readJson(manifestFile, { version: 1, items: [] });
    if (!Array.isArray(local.items)) local.items = [];
    for (const entry of Array.isArray(manifest.presets) ? manifest.presets : []) {
      const packagePath = safeRelative(entry && entry.path);
      if (!packagePath || !packagePath.startsWith("presets/") || !/\.ffx$/i.test(packagePath)) {
        skipped.push({ path: entry && entry.path, reason: "invalid_preset_path" });
        continue;
      }
      const source = path.join(temp, packagePath.replace(/\//g, path.sep));
      if (!fs.existsSync(source)) {
        skipped.push({ path: packagePath, reason: "missing_preset" });
        continue;
      }
      const relative = packagePath.slice("presets/".length);
      const targetDir = path.join(paths.presets, path.dirname(relative));
      fs.mkdirSync(targetDir, { recursive: true });
      const target = uniqueTarget(targetDir, path.basename(relative));
      fs.copyFileSync(source, target);
      const item = {
        path: target,
        name: path.basename(target, ".ffx"),
        category: path.basename(path.dirname(target)),
        folder: "import_" + importId + "_" + (imported.length + 1),
        frames: 0,
        fps: 0,
        duration: 0,
        format: "png",
      };
      const preview = entry && entry.preview;
      if (preview && typeof preview === "object") {
        const copyPreview = (value, field) => {
          const packageRelative = safeRelative(value);
          if (!packageRelative || !packageRelative.startsWith("previews/")) return false;
          const sourcePreview = path.join(temp, packageRelative.replace(/\//g, path.sep));
          if (!fs.existsSync(sourcePreview)) return false;
          const targetRelative = "previews/presets/" + item.folder + "/" + path.basename(packageRelative);
          const targetPreview = previewPaths.resolveFile(paths, targetRelative);
          if (!targetPreview) return false;
          fs.mkdirSync(path.dirname(targetPreview), { recursive: true });
          fs.copyFileSync(sourcePreview, targetPreview);
          item[field] = targetRelative;
          return true;
        };
        copyPreview(preview.webpSrc, "webpSrc");
        copyPreview(preview.stillSrc, "stillSrc");
        copyPreview(preview.src, "src");
        if (preview.frameSrc) {
          const pattern = safeRelative(preview.frameSrc);
          const frames = Math.max(1, Number(preview.frames) || 1);
          if (pattern) {
            let copied = false;
            for (let index = 0; index < frames; index += 1) {
              copied = copyPreview(pattern.replace("%04d", String(index).padStart(4, "0")), "frameSrc") || copied;
            }
            if (copied) item.frameSrc = "previews/presets/" + item.folder + "/" + path.basename(pattern);
          }
        }
        item.frames = Number(preview.frames) || 1;
        item.fps = Number(preview.fps) || 0;
        item.duration = Number(preview.duration) || 0;
        item.format = String(preview.format || "png");
        if (preview.source === "custom" && (item.webpSrc || item.stillSrc)) {
          customPreviews.set(paths, target, {
            format: item.format,
            webpSrc: item.webpSrc,
            stillSrc: item.stillSrc,
            width: 720,
            height: 720,
            fps: item.fps,
            frames: item.frames,
            duration: item.duration,
            sourceType: "preset-package",
            originalName: path.basename(target),
          });
        }
      }
      local.items.push(item);
      imported.push(target);
    }
    writeJsonAtomic(manifestFile, local);
    const previews = local.items.filter((item) => imported.includes(item.path) && (item.webpSrc || item.stillSrc || item.frameSrc || item.src)).length;
    return { ok: true, added: imported.length, skipped, previews };
  } catch (error) {
    return { ok: false, reason: "import_failed", detail: String(error.message || error) };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = { SCHEMA, VERSION, exportPresets, importPresets };
