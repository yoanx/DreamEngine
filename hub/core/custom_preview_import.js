const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const sharp = require("sharp");
const yauzl = require("yauzl");
const customPreviews = require("./custom_previews");
const previewNames = require("./preview_names");
const previewPaths = require("./preview_paths");
const webpAnim = require("./webp_anim");

const WIDTH = 720;
const HEIGHT = 720;
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg"]);
const VIDEO_EXT = new Set([".mp4"]);

function bundledFfmpegPath() {
  try {
    let value = require("ffmpeg-static");
    if (!value) return "";
    value = String(value);
    if (value.includes("app.asar")) value = value.replace("app.asar", "app.asar.unpacked");
    return fs.existsSync(value) ? value : "";
  } catch {
    return "";
  }
}

function abortError() {
  const error = new Error("cancelled");
  error.code = "cancelled";
  return error;
}

function checkAbort(signal) {
  if (signal && signal.aborted) throw abortError();
}

function runCapture(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    const onAbort = () => {
      try { child.kill(); } catch { /* ignore */ }
      reject(abortError());
    };
    if (options.signal) {
      if (options.signal.aborted) return onAbort();
      options.signal.addEventListener("abort", onAbort, { once: true });
    }
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => {
      if (options.signal) options.signal.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.on("close", (code) => {
      if (options.signal) options.signal.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr });
    });
  });
}

function parseVideoInfo(stderr) {
  const text = String(stderr || "");
  const durationMatch = text.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/i);
  const fpsMatch = text.match(/(\d+(?:\.\d+)?)\s*fps\b/i);
  const duration = durationMatch
    ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
    : 0;
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    fps: fpsMatch ? Number(fpsMatch[1]) : 0,
  };
}

function probeVideo(ffmpeg, source, signal) {
  return runCapture(ffmpeg, ["-hide_banner", "-i", source], { signal }).then((result) => parseVideoInfo(result.stderr));
}

function replaceFile(temp, output) {
  try {
    fs.renameSync(temp, output);
  } catch (error) {
    if (error && (error.code === "EEXIST" || error.code === "EPERM" || error.code === "EACCES")) {
      fs.rmSync(output, { force: true });
      fs.renameSync(temp, output);
      return;
    }
    throw error;
  }
}
function logicalValue(folder, name) {
  return `previews/presets/custom/${folder}/${name}`;
}

function outputPaths(paths, target) {
  target = customPreviews.owner(customPreviews.read(paths), target, customPreviews.sharedKey(paths, target));
  const name = path.basename(target, ".ffx");
  const folder = previewNames.presetFolder(name, target);
  const root = path.join(previewPaths.currentRoot(paths), "presets", "custom", folder);
  fs.mkdirSync(root, { recursive: true });
  return { folder, root };
}

async function writeStatic(paths, target, source, tempDir) {
  const { folder, root } = outputPaths(paths, target);
  const output = path.join(root, "still.webp");
  const temp = path.join(tempDir, "still.webp");
  await sharp(source).resize(WIDTH, HEIGHT, { fit: "cover", position: "centre" }).webp({ quality: 80 }).toFile(temp);
  replaceFile(temp, output);
  return {
    format: "webp",
    stillSrc: logicalValue(folder, "still.webp"),
    width: WIDTH,
    height: HEIGHT,
    sourceType: "image",
    originalName: path.basename(source),
  };
}

function naturalCompare(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function extractPngZip(zipFile, tempDir, signal) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true }, (openError, zip) => {
      if (openError) return reject(openError);
      const files = [];
      let closed = false;
      const fail = (error) => {
        if (closed) return;
        closed = true;
        try { zip.close(); } catch { /* ignore */ }
        reject(error);
      };
      zip.on("error", fail);
      zip.on("end", () => resolve(files));
      zip.on("entry", (entry) => {
        try {
          checkAbort(signal);
          const raw = String(entry.fileName || "").replace(/\\/g, "/");
          if (raw.endsWith("/")) {
            zip.readEntry();
            return;
          }
          const normalized = path.posix.normalize(raw);
          if (!normalized || normalized.startsWith("../") || normalized.includes("/../") || path.posix.isAbsolute(normalized)) {
            fail(Object.assign(new Error("zip_path_escape"), { code: "zip_path_escape" }));
            return;
          }
          if (!/\.png$/i.test(normalized)) {
            zip.readEntry();
            return;
          }
          const output = path.join(tempDir, normalized.replace(/\//g, path.sep));
          fs.mkdirSync(path.dirname(output), { recursive: true });
          zip.openReadStream(entry, (streamError, stream) => {
            if (streamError) return fail(streamError);
            const write = fs.createWriteStream(output);
            stream.on("error", fail);
            write.on("error", fail);
            write.on("close", () => {
              files.push({ name: normalized, file: output });
              zip.readEntry();
            });
            stream.pipe(write);
          });
        } catch (error) {
          fail(error);
        }
      });
      zip.readEntry();
    });
  });
}

async function writePngSequence(paths, target, zipFile, fps, tempDir, signal) {
  const extracted = path.join(tempDir, "extracted");
  const framesDir = path.join(tempDir, "frames");
  fs.mkdirSync(extracted, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const entries = await extractPngZip(zipFile, extracted, signal);
  entries.sort((a, b) => naturalCompare(a.name, b.name));
  if (!entries.length) {
    const error = new Error("no_png_frames");
    error.code = "no_png_frames";
    throw error;
  }
  const frameFiles = [];
  for (let i = 0; i < entries.length; i++) {
    checkAbort(signal);
    const frame = path.join(framesDir, String(i).padStart(4, "0") + ".webp");
    await sharp(entries[i].file)
      .resize(WIDTH, HEIGHT, { fit: "cover", position: "centre" })
      .webp({ quality: 80 })
      .toFile(frame);
    frameFiles.push(frame);
  }
  const { folder, root } = outputPaths(paths, target);
  const output = path.join(root, "preview.webp");
  webpAnim.writeAnimatedWebp(output, frameFiles, {
    width: WIDTH,
    height: HEIGHT,
    delayMs: Math.round(1000 / fps),
    loop: 0,
  });
  return {
    format: "webp-animated",
    webpSrc: logicalValue(folder, "preview.webp"),
    width: WIDTH,
    height: HEIGHT,
    fps,
    frames: frameFiles.length,
    duration: frameFiles.length / fps,
    sourceType: "png-sequence",
    originalName: path.basename(zipFile),
  };
}

async function writeMp4(paths, target, source, fps, tempDir, signal) {
  const ffmpeg = bundledFfmpegPath();
  if (!ffmpeg) {
    const error = new Error("ffmpeg_missing");
    error.code = "ffmpeg_missing";
    throw error;
  }
  const info = await probeVideo(ffmpeg, source, signal);
  const useFps = Number(fps) > 0 ? Number(fps) : (info.fps > 0 ? info.fps : 24);
  const { folder, root } = outputPaths(paths, target);
  const output = path.join(root, "preview.webp");
  const temp = path.join(tempDir, "preview.webp");
  const filter = `fps=${useFps},scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT}`;
  const args = [
    "-y",
    "-i", source,
    "-an",
    "-vf", filter,
    "-c:v", "libwebp",
    "-lossless", "0",
    "-q:v", "80",
    "-loop", "0",
    "-preset", "picture",
    temp,
  ];
  const result = await runCapture(ffmpeg, args, { signal });
  if (result.code !== 0) {
    const error = new Error(String(result.stderr || "ffmpeg_failed").trim());
    error.code = "ffmpeg_failed";
    throw error;
  }
  replaceFile(temp, output);
  return {
    format: "webp-animated",
    webpSrc: logicalValue(folder, "preview.webp"),
    width: WIDTH,
    height: HEIGHT,
    fps: useFps,
    frames: info.duration > 0 ? Math.max(1, Math.round(info.duration * useFps)) : 0,
    duration: info.duration,
    sourceType: "mp4",
    originalName: path.basename(source),
  };
}

async function importFile(paths, target, source, options = {}) {
  const ext = path.extname(String(source || "")).toLowerCase();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dreamengine-preview-import-"));
  try {
    checkAbort(options.signal);
    if (!fs.existsSync(source)) {
      return { ok: false, reason: "source_missing" };
    }
    let preview = null;
    if (IMAGE_EXT.has(ext)) {
      preview = await writeStatic(paths, target, source, tempDir);
    } else if (ext === ".zip") {
      const fps = Math.max(1, Math.round(Number(options.fps) || 24));
      preview = await writePngSequence(paths, target, source, fps, tempDir, options.signal);
    } else if (VIDEO_EXT.has(ext)) {
      const requestedFps = Number(options.fps);
      const fps = requestedFps > 0 ? Math.max(1, Math.round(requestedFps)) : 0;
      preview = await writeMp4(paths, target, source, fps, tempDir, options.signal);
    } else {
      return { ok: false, reason: "unsupported_type" };
    }
    customPreviews.set(paths, target, preview);
    return { ok: true, preview };
  } catch (error) {
    const reason = error && error.code ? error.code : "import_failed";
    return { ok: false, reason, detail: String(error && error.message || error) };
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

module.exports = {
  WIDTH,
  HEIGHT,
  bundledFfmpegPath,
  parseVideoInfo,
  importFile,
};
