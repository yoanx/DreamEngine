const fs = require("node:fs");
const path = require("node:path");
const previewPaths = require("./preview_paths");
const identity = require("./preset_identity");
const sources = require("./preset_sources");

const VERSION = 1;

function norm(value) {
  return path.resolve(String(value || "")).toLowerCase();
}

function keyFor(target) {
  return norm(target);
}

function readDoc(paths) {
  try {
    const raw = fs.readFileSync(paths.presetCustomPreviews, "utf8").replace(/^\uFEFF/, "");
    const doc = JSON.parse(raw);
    if (!doc || typeof doc !== "object") return { version: VERSION, items: {} };
    return {
      version: VERSION,
      items: doc.items && typeof doc.items === "object" ? doc.items : {},
    };
  } catch {
    return { version: VERSION, items: {} };
  }
}

function writeDoc(paths, doc) {
  fs.mkdirSync(path.dirname(paths.presetCustomPreviews), { recursive: true });
  const temp = `${paths.presetCustomPreviews}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(doc, null, 2), "utf8");
  fs.renameSync(temp, paths.presetCustomPreviews);
}

function fileValue(paths, value) {
  const file = previewPaths.resolveFile(paths, value);
  return file && fs.existsSync(file) ? file : "";
}

// 保留原来的绝对路径记录，跨版本替换或移除时也定位到同一条记录。
function sharedKey(paths, target) {
  const full = keyFor(target);
  if (previewPaths.isInside(paths.presets, full)) return "";
  const current = sources.readCatalog(paths)?.items.find((item) => item?.path && keyFor(item.path) === full);
  return identity.key(current || { path: target });
}

function owner(doc, target, id) {
  if (!id || doc.items[keyFor(target)]) return target;
  const row = Object.values(doc.items).find((item) => identity.key(item) === id);
  return row?.path || target;
}

function resolve(paths, target, doc = readDoc(paths), id = sharedKey(paths, target)) {
  const row = doc.items[keyFor(owner(doc, target, id))];
  if (!row) return null;
  const webpSrc = row.webpSrc ? fileValue(paths, row.webpSrc) : "";
  const stillSrc = row.stillSrc ? fileValue(paths, row.stillSrc) : "";
  if (!webpSrc && !stillSrc) return null;
  const animated = !!webpSrc && String(row.format || "").indexOf("animated") >= 0;
  return {
    custom: true,
    rendered: true,
    format: animated ? "webp-animated" : "webp",
    webpSrc,
    stillSrc,
    thumb: stillSrc || webpSrc,
    framePattern: "",
    frames: Number(row.frames) || (animated ? 1 : 0),
    fps: Number(row.fps) || 0,
    duration: Number(row.duration) || 0,
    cellSize: Number(row.width) || 720,
    animated,
    sourceType: String(row.sourceType || ""),
    originalName: String(row.originalName || ""),
    customPreviewPath: row.webpSrc || row.stillSrc || "",
    createdAt: String(row.createdAt || ""),
    updatedAt: String(row.updatedAt || ""),
  };
}

function set(paths, target, preview) {
  const value = String(target || "").trim();
  if (!value) return { ok: false, reason: "missing_target" };
  if (!preview || (!preview.webpSrc && !preview.stillSrc)) {
    return { ok: false, reason: "missing_preview" };
  }
  const doc = readDoc(paths);
  const previewKey = sharedKey(paths, value);
  const key = keyFor(owner(doc, value, previewKey));
  const previous = doc.items[key] || {};
  const now = new Date().toISOString();
  doc.items[key] = {
    path: previous.path || value,
    ...(previewKey ? { previewKey } : {}),
    format: String(preview.format || "webp"),
    webpSrc: String(preview.webpSrc || ""),
    stillSrc: String(preview.stillSrc || ""),
    width: Number(preview.width) || 720,
    height: Number(preview.height) || 720,
    fps: Number(preview.fps) || 0,
    frames: Number(preview.frames) || 0,
    duration: Number(preview.duration) || 0,
    sourceType: String(preview.sourceType || ""),
    originalName: String(preview.originalName || ""),
    createdAt: previous.createdAt || now,
    updatedAt: now,
  };
  writeDoc(paths, doc);
  return { ok: true, item: doc.items[key] };
}

function removeFile(paths, value) {
  const file = previewPaths.resolveFile(paths, value);
  if (!file) return false;
  const root = previewPaths.currentRoot(paths);
  if (!previewPaths.isInside(root, file)) return false;
  try {
    fs.rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
}

function remove(paths, target) {
  const doc = readDoc(paths);
  const key = keyFor(owner(doc, target, sharedKey(paths, target)));
  const row = doc.items[key];
  if (!row) return { ok: true, removed: false };
  removeFile(paths, row.webpSrc);
  removeFile(paths, row.stillSrc);
  delete doc.items[key];
  writeDoc(paths, doc);
  return { ok: true, removed: true };
}

function move(paths, from, to) {
  const doc = readDoc(paths);
  const oldKey = keyFor(from);
  const row = doc.items[oldKey];
  if (!row) return { ok: true, moved: false };
  delete doc.items[oldKey];
  row.path = String(to);
  row.updatedAt = new Date().toISOString();
  doc.items[keyFor(to)] = row;
  writeDoc(paths, doc);
  return { ok: true, moved: true };
}

function cleanup(paths, validPaths) {
  const valid = new Set((validPaths || []).map(keyFor));
  const doc = readDoc(paths);
  let removed = 0;
  for (const key of Object.keys(doc.items)) {
    if (valid.has(key)) continue;
    const row = doc.items[key];
    removeFile(paths, row.webpSrc);
    removeFile(paths, row.stillSrc);
    delete doc.items[key];
    removed++;
  }
  if (removed) writeDoc(paths, doc);
  return { ok: true, removed };
}

module.exports = {
  VERSION,
  keyFor,
  read: readDoc,
  owner,
  sharedKey,
  resolve,
  set,
  remove,
  move,
  cleanup,
};
