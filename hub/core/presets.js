/* ============================================================
 * presets.js —— 预设库的读写（唯一入口）
 *
 * 三个必须与现有代码对齐的点：
 *   1. 库目录默认是 <我的文档>/DreamEngine/presets，可由 preset_settings.json 覆盖
 *   2. 重名规则 = base_1.ffx、base_2.ffx
 *   3. 「是否已有预览」查两份索引：面板生成的 preset_manifest.json
 *      与离线通道的 preset_plugin_manifest.json
 * ============================================================ */

const fs = require("node:fs");
const path = require("node:path");
const presetSources = require("./preset_sources");
const previewPaths = require("./preview_paths");
const previewNames = require("./preview_names");
const presetCategories = require("./preset_categories");
const customPreviews = require("./custom_previews");
const presetStale = require("./preset_stale");
const identity = require("./preset_identity");

/** 统一成小写正斜杠路径做比较：Windows 下大小写与分隔符都会变 */
function norm(p) {
  return String(p || "").replace(/\\/g, "/").toLowerCase();
}

/** 预设根目录内的相对文件夹路径；根目录返回空串。 */
function relativeFolder(root, full) {
  const rootFull = path.resolve(String(root || ""));
  const fileFull = path.resolve(String(full || ""));
  if (fileFull === rootFull) return "";
  const prefix = rootFull.toLowerCase() + path.sep;
  if (!fileFull.toLowerCase().startsWith(prefix)) return "";
  return path.relative(rootFull, fileFull).replace(/\\/g, "/");
}

/** 分类输入统一成相对路径；非法路径返回 null。 */
function normalizeCategoryPath(value) {
  const raw = String(value || "").replace(/\\/g, "/").trim();
  const parts = raw.split("/").filter(Boolean);
  for (const part of parts) {
    if (part === "." || part === "..") return null;
    if (/[<>:"|?*\u0000-\u001f]/.test(part)) return null;
    if (/[ .]$/.test(part)) return null;
  }
  return parts.join("/");
}

function categoryDir(paths, value) {
  const rel = normalizeCategoryPath(value);
  if (rel === null) return null;
  const root = path.resolve(paths.presets);
  const dir = rel ? path.resolve(root, ...rel.split("/")) : root;
  if (dir !== root && !dir.toLowerCase().startsWith(root.toLowerCase() + path.sep)) return null;
  return { rel, dir };
}

function readIndex(file) {
  const map = new Map();
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return map;
  }
  let json;
  try {
    json = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return map;
  }
  for (const item of json.items || []) {
    if (item && item.path) map.set(norm(item.path), item);
  }
  return map;
}

/**
 * 现场重渲过的文字预设条目优先于其它索引里的旧条目。
 *
 * bundled 包是打包时渲好的快照；修复前渲的文字预设 background 记成 photo，
 * 用户重渲后新条目写在 preset_plugin_manifest 里（background=text）。若仍让
 * bundled 无条件覆盖，这些条目会永远被判「过期」，每轮都重渲。
 * 只在 incoming 明确记了非 text 背景、previous 记了 text 时保留 previous，
 * 其余情况保持原有「完整 bundled 包覆盖旧离线索引」的规则。
 */
function keepFreshTextEntry(previous, incoming) {
  if (!previous || !incoming) return false;
  const fresh = presetStale.backgroundValue(previous.background);
  const stale = presetStale.backgroundValue(incoming.background);
  return fresh === "text" && !!stale && stale !== "text";
}

/** 三份索引合并：旧离线索引 -> 完整 bundled 包 -> 面板现场索引 */
function loadPreviewIndex(paths) {
  // 旧离线索引可能只有部分 PNG 帧；完整 bundled 包必须覆盖它。
  // 面板现场生成的 preset_manifest 最后加载，仍可覆盖 bundled。
  const merged = readIndex(paths.presetPluginManifest);
  for (const [key, item] of readIndex(paths.bundledPresetManifest)) {
    if (merged.get(key)?.previewKey || keepFreshTextEntry(merged.get(key), item)) continue;
    merged.set(key, item);
  }
  for (const [key, item] of readIndex(paths.presetManifest)) {
    /* 旧版面板索引同样可能记着修复前的照片舞台，不能让它盖掉刚重渲好的文字预览。 */
    if (merged.get(key)?.previewKey || keepFreshTextEntry(merged.get(key), item)) continue;
    merged.set(key, item);
  }
  return merged;
}

/** 把旧 preset_categories.json 的 assignments 一次性落到真实分类文件夹。 */
function migrateLegacyCategories(paths) {
  const doc = presetCategories.read(paths);
  const names = new Map((doc.categories || []).map((row) => [String(row.id || ""), String(row.name || "")]));
  for (const [key, id] of Object.entries(doc.assignments || {})) {
    const categoryName = names.get(String(id || ""));
    if (!categoryName) continue;
    let full;
    try {
      full = path.resolve(key);
    } catch {
      continue;
    }
    if (!fs.existsSync(full) || !isInsideLibrary(paths, full)) {
      presetCategories.assign(paths, full, "");
      continue;
    }
    const currentFolder = relativeFolder(paths.presets, path.dirname(full));
    if (currentFolder) {
      presetCategories.assign(paths, full, "");
      continue;
    }
    const moved = movePresetToCategory(paths, full, categoryName);
    if (!moved.ok) continue;
    presetCategories.movePath(paths, moved.previousPath, moved.path);
    remapPreviewReferences(paths, moved.previousPath, moved.path, path.basename(moved.path, ".ffx"));
    presetCategories.assign(paths, moved.path, "");
  }
}

/**
 * 列出预设库（递归：与 tools/generate_plugin_presets.ps1 的 -Recurse 保持一致）。
 * @param {ReturnType<import("./paths").createPaths>} paths
 */
function list(paths) {
  migrateLegacyCategories(paths);
  const index = loadPreviewIndex(paths);
  const shared = Object.create(null);
  for (const item of index.values()) identity.add(shared, item);
  const customDoc = customPreviews.read(paths);
  let rootExists = false;
  try {
    rootExists = fs.statSync(paths.presets).isDirectory();
  } catch {
    rootExists = false;
  }

  const items = [];
  const seen = new Set();
  const addItem = (full, stat, extra) => {
    const key = norm(full);
    if (seen.has(key)) return;
    seen.add(key);
    const fileName = path.basename(full);
    const name = fileName.replace(/\.ffx$/i, "");
    const installed = extra?.sourceKind === "install" ? { ...extra, path: full } : null;
    const hit = identity.lookup(shared, installed, index.get(key));
    /* 修复前渲的文字预设预览（background 非 text）视同未渲染：
       交给渲染流程重新生成，UI 也显示成待渲染。 */
    const stale = !!hit && presetStale.isStalePreview(hit, full);
    const frameSrc = hit
      ? hit.frameSrc || String(hit.src || "").replace(/_0000\.(png|webp)$/i, "_%04d.$1")
      : "";
    let stillThumb = hit && hit.stillSrc ? previewPaths.resolveFile(paths, hit.stillSrc) : "";
    if (!stillThumb && frameSrc && Number(hit && hit.frames) > 1) {
      const middle = Math.max(0, Math.floor((Number(hit.frames) || 1) / 2));
      stillThumb = previewPaths.resolveFile(
        paths,
        frameSrc.replace("%04d", String(middle).padStart(4, "0")),
      );
    }
    const item = {
      path: full,
      fileName,
      name,
      size: stat.size,
      mtime: stat.mtimeMs,
      rendered: !!hit && !stale,
      renderable: true,
      /* 预览过期：索引里记的背景说明当时按视觉舞台渲的，但 .ffx 其实是文字预设。
         rendered 同时置 false，让 Hub 的渲染流程按「待渲染」处理。 */
      stale,
      background: hit ? String(hit.background || "") : "",
      frames: hit ? hit.frames || 1 : 0,
      animated: hit ? !!hit.animated : false,
      duration: hit ? Number(hit.duration) || 0 : 0,
      fps: hit ? Number(hit.fps) || 0 : 0,
      cellSize: hit ? Number(hit.sliceCellSize) || Number(hit.cellSize) || 720 : 0,
      format: hit
        ? String(hit.format || (/\.webp$/i.test(frameSrc) ? "webp-sequence" : "png"))
        : "png",
      offline: hit ? !!hit.plugin : false,
      thumb: stillThumb || (hit && hit.src ? previewPaths.resolveFile(paths, hit.src) : ""),
      webpSrc: hit && hit.webpSrc ? previewPaths.resolveFile(paths, hit.webpSrc) : "",
      stillSrc: hit && hit.stillSrc ? previewPaths.resolveFile(paths, hit.stillSrc) : "",
      framePattern: frameSrc ? previewPaths.resolveFile(paths, frameSrc) : "",
      external: false,
      source: "",
      sourceKind: "library",
      folderPath: extra && extra.folderPath !== undefined
        ? String(extra.folderPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
        : relativeFolder(paths.presets, path.dirname(full)),
      category: "",
      ...extra,
    };
    if (installed) item.previewKey = identity.key(installed);
    const custom = customPreviews.resolve(paths, full, customDoc, item.previewKey || "");
    if (custom) {
      Object.assign(item, custom);
      /* 用户上传的自定义预览代表本人意愿，不再当作过期自动预览。 */
      item.stale = false;
    }
    items.push(item);
  };

  const folders = [];
  if (rootExists) {
    walkPresetFolders(paths.presets, paths.presets, folders, 0);
    const files = [];
    walkPresetFiles(paths.presets, files, 0);
    for (const full of files) {
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      addItem(full, stat);
    }
  }

  // AE 外部预设（只索引，不复制）：路径来自 preset_catalog.json
  const catalog = presetSources.readCatalog(paths);
  if (catalog) {
    for (const item of catalog.items || []) {
      if (!item || !item.path) continue;
      let stat;
      try {
        stat = fs.statSync(item.path);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      addItem(item.path, stat, {
        external: true,
        ...(item.previewKey ? { previewKey: item.previewKey } : {}),
        source: item.source || "",
        sourceKind: item.sourceKind || "install",
        /* 旧版 preset_catalog.json 没有 folderPath，用 relative 反推 */
        folderPath: item.folderPath !== undefined
          ? String(item.folderPath || "")
          : String(item.relative || "").replace(/\\/g, "/").split("/").slice(0, -1).join("/"),
      });
    }
  }

  items.sort((a, b) => a.name.localeCompare(b.name, "zh"));
  for (const item of items) {
    if (!item.external) {
      const parts = String(item.folderPath || "").split("/").filter(Boolean);
      item.category = parts.length ? parts[parts.length - 1] : "";
    }
  }
  previewNames.assignPresetFolders(items);

  /* 分类以真实文件夹为准；空文件夹也保留，创建后立即可见。 */
  folders.sort((a, b) => a.localeCompare(b, "zh"));

  /* presets:list 是读接口：不在这里写收藏表，也不删除自定义预览文件。
     删除预设时由主进程显式清理（见 presets:delete），避免只读目录/瞬时 stat
     失败导致收藏或自定义预览被静默清掉。 */

  return {
    folder: paths.presets,
    exists: rootExists || items.length > 0,
    externalCount: items.filter((item) => item.external).length,
    folders,
    items,
  };
}

function walkPresetFolders(root, dir, output, depth) {
  if ((depth || 0) >= 6) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    output.push(relativeFolder(root, full));
    walkPresetFolders(root, full, output, (depth || 0) + 1);
  }
}

function walkPresetFiles(dir, output, depth) {
  if ((depth || 0) > 6) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkPresetFiles(full, output, (depth || 0) + 1);
    } else if (entry.isFile() && /\.ffx$/i.test(entry.name)) {
      output.push(full);
    }
  }
}

/** 目标是否在预设库根目录内（不含根目录本身；Windows 路径不区分大小写） */
function isInsideLibrary(paths, target) {
  const full = path.resolve(String(target || ""));
  const root = path.resolve(paths.presets);
  const prefix = root.toLowerCase() + path.sep;
  return full !== root && full.toLowerCase().startsWith(prefix);
}

/**
 * 过滤用户在 Hub 勾选的预设：必须在预设库内、是真实 .ffx 文件、去重。
 * @param {ReturnType<import("./paths").createPaths>} paths
 * @param {string[]} list
 */
function resolveSelection(paths, list) {
  const output = [];
  const seen = new Set();
  const catalog = presetSources.readCatalog(paths);
  const external = new Set(
    ((catalog && catalog.items) || []).map((item) => norm(item.path)),
  );
  for (const raw of Array.isArray(list) ? list : []) {
    const full = path.resolve(String(raw || ""));
    if (!/\.ffx$/i.test(full)) continue;
    const key = norm(full);
    if (!isInsideLibrary(paths, full) && !external.has(key)) continue;
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(full);
  }
  return output;
}

// 只复用离线渲染器自己的槽位。随包预览、用户上传的图片都不能被重渲覆盖。
function renderRows(paths, selected, force) {
  const current = new Map(list(paths).items.map((item) => [norm(item.path), item]));
  const previous = new Map();
  for (const row of readIndex(paths.presetPluginManifest).values()) {
    const id = identity.key(row);
    if (id && !row.bundled) previous.set(id, row);
  }
  const rows = [];
  const seen = new Set();
  for (const file of selected) {
    const item = current.get(norm(file));
    if (!item) continue;
    const id = item.previewKey || "";
    if (id && (seen.has(id) || (!force && item.rendered))) continue;
    if (id) seen.add(id);
    const old = previous.get(id);
    rows.push([file, item.folder || "preset", id, old?.path || ""]);
  }
  return rows;
}

// 独立选择渲染 AE 时只替换渲染输入，不能切换资源库或用相同文件名猜测目标。
function renderPlanForAe(paths, rows, aeExe) {
  const active = presetSources.readCatalog(paths);
  const plan = { rows, skipped: [], targets: [] };
  if (!active?.aeExe || norm(active.aeExe) === norm(aeExe)) return plan;
  const external = new Set(active.items.map((item) => norm(item.path)));
  if (!rows.some(([file]) => external.has(norm(file)))) return plan;
  const target = presetSources.scanAePresets(paths, { aeExe, activate: false });
  const byId = new Map();
  const users = new Set();
  for (const item of target.items) {
    if (item.sourceKind === "user") users.add(norm(item.path));
    else if (!item.previewKey || !byId.has(identity.key(item))) byId.set(identity.key(item), item.path);
  }
  plan.rows = [];
  for (const row of rows) {
    const [file, folder, id, previous] = row;
    if (!external.has(norm(file)) || users.has(norm(file))) {
      plan.rows.push(row);
      continue;
    }
    const match = id && byId.get(id);
    if (!match || !fs.existsSync(match)) {
      plan.skipped.push({ key: file, name: path.basename(file, ".ffx"), reason: "unknown" });
      continue;
    }
    plan.rows.push([match, folder, id, previous]);
    plan.targets.push([file, match]);
  }
  return plan;
}

/** 重名时按 base_1、base_2 递增 */
function uniqueTarget(dir, fileName) {
  const first = path.join(dir, fileName);
  if (!fs.existsSync(first)) return first;
  const base = fileName.replace(/\.ffx$/i, "");
  let n = 1;
  for (;;) {
    const candidate = path.join(dir, `${base}_${n}.ffx`);
    if (!fs.existsSync(candidate)) return candidate;
    n++;
  }
}

/** 移动库内预设到分类文件夹；空分类表示根目录。 */
function movePresetToCategory(paths, target, categoryPathValue) {
  const source = path.resolve(String(target || ""));
  if (!/\.ffx$/i.test(source)) return { ok: false, reason: "not_ffx" };
  if (!isInsideLibrary(paths, source)) return { ok: false, reason: "outside_library" };
  let stat;
  try {
    stat = fs.statSync(source);
  } catch {
    return { ok: false, reason: "file_missing" };
  }
  if (!stat.isFile()) return { ok: false, reason: "not_file" };
  const dest = categoryDir(paths, categoryPathValue);
  if (!dest) return { ok: false, reason: "invalid_category" };
  try {
    fs.mkdirSync(dest.dir, { recursive: true });
  } catch (error) {
    return { ok: false, reason: String(error.message || error) };
  }
  if (path.dirname(source).toLowerCase() === dest.dir.toLowerCase()) {
    return { ok: true, path: source, previousPath: source, categoryPath: dest.rel, unchanged: true };
  }
  const targetPath = uniqueTarget(dest.dir, path.basename(source));
  try {
    fs.renameSync(source, targetPath);
  } catch {
    try {
      fs.copyFileSync(source, targetPath);
      fs.unlinkSync(source);
    } catch (fallbackError) {
      return { ok: false, reason: String(fallbackError.message || fallbackError) };
    }
  }
  return { ok: true, path: targetPath, previousPath: source, categoryPath: dest.rel, unchanged: false };
}

function createCategoryFolder(paths, categoryPathValue) {
  const dest = categoryDir(paths, categoryPathValue);
  if (!dest || !dest.rel) return { ok: false, reason: "invalid_category" };
  try {
    fs.mkdirSync(dest.dir, { recursive: true });
    return { ok: true, categoryPath: dest.rel, path: dest.dir };
  } catch (error) {
    return { ok: false, reason: String(error.message || error) };
  }
}

function renameCategoryFolder(paths, oldCategoryPath, newCategoryPath) {
  const oldDir = categoryDir(paths, oldCategoryPath);
  const newDir = categoryDir(paths, newCategoryPath);
  if (!oldDir || !newDir || !oldDir.rel || !newDir.rel) return { ok: false, reason: "invalid_category" };
  if (oldDir.dir.toLowerCase() === newDir.dir.toLowerCase()) {
    return { ok: true, path: newDir.dir, previousPath: oldDir.dir, categoryPath: newDir.rel, unchanged: true };
  }
  if (!fs.existsSync(oldDir.dir)) return { ok: false, reason: "not_found" };
  if (fs.existsSync(newDir.dir)) return { ok: false, reason: "already_exists" };
  const files = [];
  walkPresetFiles(oldDir.dir, files, 0);
  try {
    fs.mkdirSync(path.dirname(newDir.dir), { recursive: true });
    fs.renameSync(oldDir.dir, newDir.dir);
    const moves = files.map((file) => ({
      previousPath: file,
      path: path.join(newDir.dir, path.relative(oldDir.dir, file)),
    }));
    return { ok: true, path: newDir.dir, previousPath: oldDir.dir, categoryPath: newDir.rel, moves };
  } catch (error) {
    return { ok: false, reason: String(error.message || error) };
  }
}

function deleteCategoryFolder(paths, categoryPathValue) {
  const dest = categoryDir(paths, categoryPathValue);
  if (!dest || !dest.rel) return { ok: false, reason: "invalid_category" };
  let entries;
  try {
    entries = fs.readdirSync(dest.dir);
  } catch {
    return { ok: false, reason: "not_found" };
  }
  if (entries.length) return { ok: false, reason: "not_empty" };
  try {
    fs.rmdirSync(dest.dir);
    return { ok: true, categoryPath: dest.rel, path: dest.dir };
  } catch (error) {
    return { ok: false, reason: String(error.message || error) };
  }
}

/**
 * @returns {{imported: string[], skipped: {path: string, reason: string}[]}}
 */
function importFiles(files, paths, categoryPathValue = "") {
  const imported = [];
  const skipped = [];
  const dest = categoryDir(paths, categoryPathValue);
  if (!dest) return { imported, skipped: [{ path: "", reason: "invalid_category" }] };

  try {
    fs.mkdirSync(dest.dir, { recursive: true });
  } catch (error) {
    return { imported, skipped: [{ path: "", reason: String(error.message || error) }] };
  }

  for (const file of files || []) {
    const from = String(file || "");
    if (!/\.ffx$/i.test(from)) {
      skipped.push({ path: from, reason: "not_ffx" });
      continue;
    }
    let stat;
    try {
      stat = fs.statSync(from);
    } catch {
      skipped.push({ path: from, reason: "missing" });
      continue;
    }
    if (!stat.isFile()) {
      skipped.push({ path: from, reason: "not_file" });
      continue;
    }

    const target = uniqueTarget(dest.dir, path.basename(from));
    try {
      fs.copyFileSync(from, target);
      imported.push(target);
    } catch (error) {
      skipped.push({ path: from, reason: String(error.message || error) });
    }
  }

  return { imported, skipped };
}

/** 删除预设库内的单个 .ffx，拒绝库目录之外的路径 */
function removePreset(target, paths) {
  const full = path.resolve(String(target || ""));
  if (!/\.ffx$/i.test(full)) return { ok: false, reason: "not_ffx" };
  if (!isInsideLibrary(paths, full)) return { ok: false, reason: "outside_library" };
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    return { ok: false, reason: "file_missing" };
  }
  if (!stat.isFile()) return { ok: false, reason: "not_file" };
  try {
    fs.unlinkSync(full);
    return { ok: true, path: full };
  } catch (error) {
    return { ok: false, reason: String(error.message || error) };
  }
}

function validBaseName(value) {
  const name = String(value || "").trim().replace(/\.ffx$/i, "");
  if (!name || name === "." || name === "..") return "";
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return "";
  if (/[ .]$/.test(name)) return "";
  return name;
}

/** 重命名预设库内的 .ffx，不改预览图片文件本身 */
function renamePreset(target, name, paths) {
  const from = path.resolve(String(target || ""));
  if (!/\.ffx$/i.test(from)) return { ok: false, reason: "not_ffx" };
  if (!isInsideLibrary(paths, from)) return { ok: false, reason: "outside_library" };
  const base = validBaseName(name);
  if (!base) return { ok: false, reason: "invalid_name" };
  const to = path.join(path.dirname(from), base + ".ffx");
  if (norm(from) === norm(to)) return { ok: true, unchanged: true, path: from, name: base };
  if (fs.existsSync(to)) return { ok: false, reason: "name_exists" };
  try {
    const stat = fs.statSync(from);
    if (!stat.isFile()) return { ok: false, reason: "not_file" };
    fs.renameSync(from, to);
    return { ok: true, path: to, previousPath: from, name: base };
  } catch (error) {
    return { ok: false, reason: String(error.message || error) };
  }
}

function remapIndex(file, fromKey, toPath, name) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return;
  }
  let changed = false;
  for (const item of doc.items || []) {
    if (!item || norm(item.path) !== fromKey) continue;
    item.path = toPath.replace(/\\/g, "/");
    item.name = name;
    changed = true;
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(doc, null, 1), "utf8");
}

function remapPreviewReferences(paths, from, to, name) {
  const fromKey = norm(from);
  remapIndex(paths.presetManifest, fromKey, to, name);
  remapIndex(paths.presetPluginManifest, fromKey, to, name);
  try {
    const rows = fs.readFileSync(paths.entries, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
    let changed = false;
    const output = rows.map((line) => {
      if (!line || line.charAt(0) === "#") return line;
      const row = line.split("\t");
      if (row.length < 2 || norm(row[1]) !== fromKey) return line;
      row[0] = name;
      row[1] = to.replace(/\\/g, "/");
      changed = true;
      return row.join("\t");
    });
    if (changed) fs.writeFileSync(paths.entries, output.join("\r\n"), "utf8");
  } catch {
    /* 没有离线预览记录时不需要迁移 */
  }
}

function dataFilePath(paths, relative) {
  if (!relative) return "";
  const value = String(relative).replace(/\\/g, "/");
  if (value.startsWith("previews/")) {
    const file = previewPaths.resolveFile(paths, value);
    const root = path.join(previewPaths.currentRoot(paths), "presets");
    return file && previewPaths.isInside(root, file) ? file : "";
  }
  const root = path.resolve(paths.dataDir);
  const full = path.resolve(root, value);
  if (full === root || !full.startsWith(root + path.sep)) return "";
  return full;
}

function collectPreviewFiles(paths, item, output) {
  if (!item || typeof item !== "object") return;
  for (const field of ["src", "webpSrc", "stillSrc"]) {
    const file = dataFilePath(paths, item[field]);
    if (file) output.add(file);
  }
  const pattern = dataFilePath(paths, item.frameSrc);
  if (!pattern) return;
  if (!pattern.includes("%04d")) {
    output.add(pattern);
    return;
  }
  const dir = path.dirname(pattern);
  const namePattern = path.basename(pattern);
  const escaped = namePattern
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace("%04d", "\\d{4}");
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const matcher = new RegExp("^" + escaped + "$", "i");
  for (const name of names) {
    if (matcher.test(name)) output.add(path.join(dir, name));
  }
}

function removeIndexEntry(file, targetKey, sharedKey) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return [];
  }
  const removed = [];
  doc.items = (doc.items || []).filter((item) => {
    if (!item || item.bundled) return true;
    if (norm(item.path) !== targetKey && !(sharedKey && item.previewKey && identity.key(item) === sharedKey)) return true;
    removed.push(item);
    return false;
  });
  if (removed.length) fs.writeFileSync(file, JSON.stringify(doc, null, 1), "utf8");
  return removed;
}

function removeRows(file, targetKey, pathColumn) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return 0;
  }
  let removed = 0;
  const output = text.split(/\r?\n/).filter((line) => {
    if (!line || line.charAt(0) === "#") return true;
    const row = line.split("\t");
    if (norm(row[pathColumn]) !== targetKey) return true;
    removed++;
    return false;
  });
  if (removed) fs.writeFileSync(file, output.join("\r\n"), "utf8");
  return removed;
}

function removeBlacklistJson(file, targetKey) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return false;
  }
  const before = (doc.items || []).length;
  doc.items = (doc.items || []).filter((item) => norm(item && item.matchName) !== targetKey);
  if (doc.items.length === before) return false;
  fs.writeFileSync(file, JSON.stringify({ version: doc.version || 1, items: doc.items }, null, 1), "utf8");
  return true;
}

/** 清空一条预设的预览结果，让它重新回到待渲染队列 */
function clearPreview(target, paths) {
  const full = path.resolve(String(target || ""));
  if (!/\.ffx$/i.test(full)) return { ok: false, reason: "not_ffx" };
  const key = norm(full);
  const external = presetSources.readCatalog(paths)?.items.find((item) => norm(item?.path) === key);
  if (!isInsideLibrary(paths, full) && !external) {
    return { ok: false, reason: "outside_library" };
  }
  const sharedKey = identity.key(external);
  const removedItems = [
    ...removeIndexEntry(paths.presetManifest, key, sharedKey),
    ...removeIndexEntry(paths.presetPluginManifest, key, sharedKey),
  ];
  const files = new Set();
  for (const item of removedItems) collectPreviewFiles(paths, item, files);
  let deleted = 0;
  for (const file of files) {
    try {
      fs.unlinkSync(file);
      deleted++;
    } catch {
      /* 索引可能共享已清理的帧，忽略缺失文件 */
    }
  }
  const owners = new Set([key, ...removedItems.map((item) => norm(item.path))]);
  for (const owner of owners) removeRows(paths.entries, owner, 1);
  removeRows(path.join(paths.probe, "preset_plugin_blacklist.tsv"), key, 0);
  removeBlacklistJson(path.join(paths.dataDir, "preset_plugin_blacklist.json"), key);
  /* 上传过自定义预览的预设：只清索引/帧文件不够，自定义预览会把条目重新标成已生成 */
  const customRemoved = customPreviews.remove(paths, full).removed;
  return { ok: true, removed: removedItems.length, deleted, customRemoved };
}

module.exports = {
  list,
  importFiles,
  removePreset,
  renamePreset,
  remapPreviewReferences,
  clearPreview,
  loadPreviewIndex,
  uniqueTarget,
  movePresetToCategory,
  createCategoryFolder,
  renameCategoryFolder,
  deleteCategoryFolder,
  normalizeCategoryPath,
  isInsideLibrary,
  resolveSelection,
  renderRows,
  renderPlanForAe,
  norm,
};
