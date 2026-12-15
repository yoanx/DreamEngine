/* ============================================================
 * preset_paths.js —— 预设库根目录设置与迁移
 *
 * 默认仍是 <我的文档>/DreamEngine/presets；用户自定义后，设置文件
 * 同时写入用户目录和 CEP 扩展 data 目录，供 Hub、面板和离线脚本读取。
 * ============================================================ */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const VERSION = 1;

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
}

function readJson(file, fallback) {
  const text = readText(file);
  if (text === null || !text.trim()) return fallback;
  try {
    return JSON.parse(text);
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

function restoreText(file, text) {
  if (text === null) {
    try { fs.unlinkSync(file); } catch { /* file may not exist */ }
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, "utf8");
}

function settingsFiles(paths) {
  return [paths.presetSettings, path.join(paths.dataDir, "preset_settings.json")];
}

function snapshotSettings(paths) {
  return settingsFiles(paths).map((file) => ({ file, text: readText(file) }));
}

function restoreSettings(paths, snapshot) {
  for (const item of snapshot) restoreText(item.file, item.text);
}

function normalizedRoot(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    return path.resolve(raw);
  } catch {
    return "";
  }
}

function readSettings(paths) {
  const files = settingsFiles(paths);
  let doc = null;
  for (const file of files) {
    doc = readJson(file, null);
    if (doc) break;
  }
  return { version: VERSION, root: normalizedRoot(doc && doc.root) };
}

function defaultRoot(paths) {
  return path.join(paths.userRoot, "presets");
}

function currentRoot(paths) {
  return readSettings(paths).root || defaultRoot(paths);
}

function writeSettings(paths, root) {
  const value = normalizedRoot(root);
  const doc = { version: VERSION, root: value };
  const snapshot = snapshotSettings(paths);
  try {
    for (const file of settingsFiles(paths)) writeJsonAtomic(file, doc);
    return { ok: true, root: value };
  } catch (error) {
    try { restoreSettings(paths, snapshot); } catch { /* keep original error */ }
    throw error;
  }
}

function isInside(parent, child) {
  try {
    const a = path.resolve(parent).toLowerCase();
    const b = path.resolve(child).toLowerCase();
    return b === a || b.startsWith(a + path.sep);
  } catch {
    return false;
  }
}

function remapAbsolute(value, oldRoot, targetRoot) {
  const raw = String(value || "");
  if (!raw) return raw;
  try {
    const full = path.resolve(raw);
    if (!isInside(oldRoot, full)) return raw;
    return path.join(targetRoot, path.relative(path.resolve(oldRoot), full));
  } catch {
    return raw;
  }
}

function remapKeyMap(map, oldRoot, targetRoot) {
  const output = {};
  for (const [key, value] of Object.entries(map || {})) {
    const nextKey = remapAbsolute(key, oldRoot, targetRoot).replace(/\\/g, "/").toLowerCase();
    if (nextKey !== key && output[nextKey] === undefined) output[nextKey] = value;
    else if (nextKey === key) output[key] = value;
  }
  return output;
}

function readDocEntry(file) {
  const text = readText(file);
  if (text === null) return null;
  const doc = readJson(file, null);
  if (!doc || typeof doc !== "object") return null;
  return { file, text, doc };
}

function remapPresetMetadata(paths, oldRoot, targetRoot) {
  const entries = [];
  const categories = readDocEntry(paths.presetCategories);
  if (categories) {
    categories.doc.assignments = remapKeyMap(categories.doc.assignments, oldRoot, targetRoot);
    categories.doc.favorites = remapKeyMap(categories.doc.favorites, oldRoot, targetRoot);
    entries.push(categories);
  }

  const custom = readDocEntry(paths.presetCustomPreviews);
  if (custom) {
    const source = custom.doc.items && typeof custom.doc.items === "object"
      ? custom.doc.items
      : {};
    const items = {};
    for (const [key, row] of Object.entries(source)) {
      if (!row || typeof row !== "object") continue;
      const sourcePath = path.isAbsolute(String(row.path || "")) ? row.path : key;
      const nextPath = remapAbsolute(sourcePath, oldRoot, targetRoot);
      const nextKey = path.resolve(nextPath).toLowerCase();
      row.path = nextPath;
      items[nextKey] = row;
    }
    custom.doc.items = items;
    entries.push(custom);
  }

  for (const file of [paths.presetManifest, paths.presetPluginManifest, paths.bundledPresetManifest]) {
    const entry = readDocEntry(file);
    if (!entry) continue;
    for (const item of Array.isArray(entry.doc.items) ? entry.doc.items : []) {
      if (item && item.path) item.path = remapAbsolute(item.path, oldRoot, targetRoot);
      if (item && item.presetPath) item.presetPath = remapAbsolute(item.presetPath, oldRoot, targetRoot);
    }
    entries.push(entry);
  }

  const folderMap = readText(paths.presetFolderMap);
  if (folderMap !== null) {
    let changed = false;
    const updated = folderMap.split(/\r?\n/).map((line) => {
      if (!line || line.toLowerCase().startsWith("presetpath\t")) return line;
      const cells = line.split("\t");
      if (cells[0]) {
        const next = remapAbsolute(cells[0], oldRoot, targetRoot);
        if (next !== cells[0]) {
          cells[0] = next;
          changed = true;
        }
      }
      return cells.join("\t");
    }).join("\r\n");
    if (changed) entries.push({ file: paths.presetFolderMap, text: folderMap, rawText: updated });
  }

  return entries;
}

function writeMetadata(entries) {
  for (const entry of entries) {
    if (entry.rawText !== undefined) fs.writeFileSync(entry.file, entry.rawText, "utf8");
    else writeJsonAtomic(entry.file, entry.doc);
  }
}

function restoreMetadata(entries) {
  for (const entry of entries) {
    try { restoreText(entry.file, entry.text); } catch { /* keep original error */ }
  }
}

function copyTree(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
    else throw new Error("unsupported_entry:" + from);
  }
}

function treeManifest(root) {
  const output = new Map();
  function visit(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? prefix + "/" + entry.name : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full, relative);
      else if (entry.isFile()) output.set(relative, fs.statSync(full).size);
      else throw new Error("unsupported_entry:" + full);
    }
  }
  if (fs.existsSync(root)) visit(root, "");
  return output;
}

function sameTree(source, destination) {
  const left = treeManifest(source);
  const right = treeManifest(destination);
  if (left.size !== right.size) return false;
  for (const [name, size] of left) {
    if (right.get(name) !== size) return false;
  }
  return true;
}

function uniqueStagingPath(target) {
  return path.join(
    path.dirname(target),
    "." + path.basename(target) + ".dreamengine-" + process.pid + "-" + crypto.randomBytes(4).toString("hex"),
  );
}

function migratePresetRoot(paths, targetRoot) {
  const target = normalizedRoot(targetRoot);
  if (!target) return { ok: false, reason: "empty_root" };

  const oldRoot = path.resolve(currentRoot(paths));
  if (oldRoot.toLowerCase() === target.toLowerCase()) {
    try {
      writeSettings(paths, target);
      return { ok: true, unchanged: true, root: target };
    } catch (error) {
      return { ok: false, reason: "settings_write_failed", detail: String(error.message || error) };
    }
  }
  if (isInside(oldRoot, target) || isInside(target, oldRoot)) {
    return { ok: false, reason: "nested_root" };
  }

  let targetExisted = false;
  let targetRemoved = false;
  let staging = "";
  let targetReady = false;
  const settingsSnapshot = snapshotSettings(paths);
  const metadata = [];
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) {
      if (!fs.statSync(target).isDirectory()) return { ok: false, reason: "target_unavailable" };
      if (fs.readdirSync(target).length) return { ok: false, reason: "target_not_empty" };
      targetExisted = true;
    }

    const oldExists = fs.existsSync(oldRoot);
    if (oldExists && !fs.statSync(oldRoot).isDirectory()) {
      return { ok: false, reason: "source_unavailable" };
    }

    staging = uniqueStagingPath(target);
    fs.mkdirSync(staging, { recursive: true });
    if (oldExists) copyTree(oldRoot, staging);
    if (oldExists && !sameTree(oldRoot, staging)) throw new Error("copy_verification_failed");

    if (targetExisted) {
      fs.rmdirSync(target);
      targetRemoved = true;
    }
    fs.renameSync(staging, target);
    staging = "";
    targetReady = true;

    metadata.push(...remapPresetMetadata(paths, oldRoot, target));
    writeSettings(paths, target);
    writeMetadata(metadata);

    let cleanupWarning = "";
    if (oldExists) {
      try {
        fs.rmSync(oldRoot, { recursive: true, force: true });
      } catch (error) {
        cleanupWarning = String(error.message || error);
      }
    }
    return { ok: true, root: target, cleanupWarning };
  } catch (error) {
    restoreMetadata(metadata);
    try { restoreSettings(paths, settingsSnapshot); } catch { /* keep original error */ }
    if (targetReady) {
      try {
        fs.rmSync(target, { recursive: true, force: true });
        if (targetExisted) fs.mkdirSync(target, { recursive: true });
      } catch { /* best effort rollback */ }
    } else if (targetRemoved && !fs.existsSync(target)) {
      try { fs.mkdirSync(target, { recursive: true }); } catch { /* best effort rollback */ }
    }
    if (staging) {
      try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* best effort */ }
    }
    return { ok: false, reason: "migration_failed", detail: String(error.message || error) };
  }
}

function resetPresetRoot(paths) {
  const target = defaultRoot(paths);
  const result = migratePresetRoot(paths, target);
  if (!result.ok) return result;
  try {
    writeSettings(paths, "");
    return { ...result, root: target };
  } catch (error) {
    return { ok: false, reason: "settings_write_failed", detail: String(error.message || error) };
  }
}

function storageInfo(paths) {
  const root = currentRoot(paths);
  const seen = new Set();
  let bytes = 0;
  let files = 0;
  function visit(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        const key = path.resolve(full).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          bytes += fs.statSync(full).size;
          files++;
        } catch { /* file was removed while counting */ }
      }
    }
  }
  visit(root);
  return { bytes, files };
}

module.exports = {
  VERSION,
  readSettings,
  writeSettings,
  currentRoot,
  defaultRoot,
  isInside,
  migratePresetRoot,
  resetPresetRoot,
  storageInfo,
};
