/* ============================================================
 * effects.js —— 效果库（内置 + 插件）只读数据层
 *
 * 为 Hub 的「效果库」页合并四份数据：
 *   内置效果  <dataDir>/manifest.json          面板 L1 拼图索引（211 条）
 *   插件效果  <dataDir>/plugin_manifest.json   离线渲染产物（按实际生成）
 *   名字表    <dataDir>/names.json             nameEn/nameZh/categoryEn/categoryZh
 *   分类表    <Probe>/plugin_effect_catalog.tsv AE 本机扫描到的插件分类（优先于名字表）
 *
 * 规则：
 *   · 内置效果与已有预览的插件效果只收录首帧文件真实存在的条目，不在 UI 里留死图
 *   · 插件目录（catalog TSV）里可渲染但还没有预览的条目也会列出：hasPreview:false +
 *     status pending/blacklisted 的占位项，由 UI 显示「待渲染」，而不是整个效果库只剩内置
 *   · 归类以名字表和 AE 分类为准：名字表标了「内置」的目录条目，以及落在 AE 内置分类
 *     （沉浸式视频、生成等）里且插件未知的条目，都归回「AE 内置」分组 —— 扫描的
 *     matchName 前缀启发式会漏判 Keylight、VISINF 颗粒、Mettle VR 效果等 AE 自带效果
 *   · 内置严格按 L1 manifest 顺序，再用统一渲染器生成的内置预览覆盖；
 *     第三方插件只收录当前 catalog TSV 行，不在当前目录中的旧预览计为 orphaned
 *   · 内置效果默认 24fps；插件预览读取 manifest 自己记录的 fps/duration
 *   · 收藏按 matchName 存在 <userRoot>/effect_favorites.json（effect_favorites.js 读写）；
 *     条目的 renderable/generated 标记让 UI 知道「能不能渲染 / 能不能取消渲染」
 *   · clearPreview 删除一条插件效果的预览帧、索引、TSV 行与黑名单记录，让它回到待渲染
 *   · 任一数据文件缺失时返回 ok:true + 空 items，不抛异常（UI 自己决定怎么提示）
 *
 * 不依赖 electron：可脱离 GUI 用 Node 直接跑。
 * ============================================================ */

const fs = require("node:fs");
const path = require("node:path");

const catalog = require("./catalog");
const effectIdentity = require("./effect_identity");
const effectFavorites = require("./effect_favorites");
const effectOverrides = require("./effect_overrides");
const previewPaths = require("./preview_paths");

const FPS = 24;
const EFFECT_PREVIEW_VERSION = 2;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * 读取 <dataDir>/animated.json —— 只记录「静态」条目的独立索引。
 *
 * 为什么不能信 manifest 的 frames：面板按固定 24 帧渲染整网，manifest.items 里
 * 每一条都写 frames=24（实测已安装版 227/227 全是 24），但其中相当一部分效果本身
 * 没有动态，产出的 WebP 只有 1 页（实测 227 条里 79 条是单帧）。按 frames>1 判定
 * 会把这 79 条静态项误标成 animated:true，UI 于是既不给它们「静止帧」标记，又会
 * 在 hover 时白解码一遍单帧 WebP —— 用户看到的就是「预览静止」。
 *
 * 这份索引由 tools/mark_animated.mjs（逐帧字节比对）与 core/effect_preview_builder.js
 * （按 WebP 实际页数）写入，是判定动静的唯一可靠依据。文件缺失或损坏时返回空集合，
 * 调用方回退到 frames>1 的旧行为，不会因为少了索引就把动图当成静图。
 */
function readStaticPreviewNames(dataDir) {
  const doc = readJson(path.join(dataDir, "animated.json"));
  const still = new Set();
  for (const item of (doc && doc.items) || []) {
    if (item && item.matchName && item.animated === false) still.add(String(item.matchName));
  }
  return still;
}

function dataPreviewPath(paths, relative) {
  const direct = previewPaths.resolveFile(paths, relative);
  if (direct && isFile(direct)) return direct;
  const raw = String(relative || "").replace(/\\/g, "/").replace(/^previews\//i, "");
  if (!raw) return direct;
  const candidates = [];
  if (raw.indexOf("effects/") === 0) {
    candidates.push(path.join(paths.dataDir, "thumbs", raw.slice("effects/".length)));
  }
  candidates.push(path.join(paths.dataDir, "thumbs", raw));
  candidates.push(path.join(paths.dataDir, raw));
  for (const file of candidates) {
    if (isFile(file)) return file;
  }
  return direct;
}

function isCurrentEffectPreview(entry, frames, fps) {
  if (entry && (entry.format === "webp-sequence" || /\.webp$/i.test(String(entry.frameSrc || entry.src || "")))) {
    return true;
  }
  return Number(entry.effectPreviewVersion) === EFFECT_PREVIEW_VERSION &&
    Number(frames) === 24 &&
    (Number(fps) || FPS) === 24;
}

/** 依次取第一个非空文本（0 与 false 不算空，便于 x/y 等数值字段复用） */
function firstText() {
  for (const value of arguments) {
    if (value !== null && value !== undefined && String(value).length > 0) {
      return String(value);
    }
  }
  return "";
}

/** TSV 里为了对齐留了尾部空格，分类/显示名比较前必须去掉 */
function trimmed(value) {
  return String(value === null || value === undefined ? "" : value).trim();
}

/**
 * 计算拼图切片参数。
 * slice* 优先（插件单格图写在自己条目里），否则用 manifest 的整网参数；
 * 注意不能拿条目自己的 width/height 当整图尺寸 —— 那是格子尺寸。
 */
function sliceGeometry(entry, manifest) {
  const cellSize = Number(entry.sliceCellSize) || Number(manifest.cellSize) || 720;
  const columns = Number(entry.sliceColumns) || Number(manifest.columns) || 1;
  const width = Number(entry.sliceWidth) || Number(manifest.width) || cellSize * columns;
  const height = Number(entry.sliceHeight) || Number(manifest.height) || cellSize * columns;
  return {
    cellSize,
    columns,
    rows: Math.max(1, Math.round(height / cellSize)),
    x: Number(entry.x) || 0,
    y: Number(entry.y) || 0,
  };
}

/**
 * 动静判定：静态索引里显式标了 false 的一律算静态，其余回退到「帧数大于 1」。
 * frames 来自 manifest，面板统一按 24 帧渲染，单帧效果也写 24，所以不能只靠它。
 */
function resolveAnimated(matchName, frames, staticNames) {
  if (staticNames && staticNames.has(matchName)) return false;
  return Number(frames) > 1;
}

/** 内置效果：L1 整网上的一个格子（多数是 24 帧动图，部分是单帧静图） */
function builtinItem(entry, manifest, sheetByIndex, names, paths, staticNames) {
  const matchName = String((entry && entry.matchName) || "");
  if (!matchName) return null;

  const sheet = sheetByIndex.get(Number(entry.sheet)) || null;
  const frames = Math.max(1, Number(entry.frames) || 1);
  let frameSrc = String(entry.frameSrc || (sheet && sheet.src) || entry.src || "");
  if (!entry.frameSrc && frames > 1) {
    frameSrc = frameSrc.replace(/_0000\.(png|webp)$/i, "_%04d.$1");
  }
  const webpSrc = String(entry.webpSrc || "");
  if (!frameSrc && !webpSrc) return null;

  const framePattern = dataPreviewPath(paths, frameSrc);
  if (!webpSrc && !isFile(framePattern.replace("%04d", "0000"))) return null;

  const record = names.get(matchName) || {};
  const fps = Math.max(1, Number(entry.fps) || FPS);
  const duration = Math.max(0, Number(entry.duration) || frames / fps);
  const stillFrame = Math.min(
    frames - 1,
    Math.max(0, Number.isFinite(Number(entry.stillFrame))
      ? Number(entry.stillFrame)
      : Math.floor(frames / 2)),
  );
  const geometry = sliceGeometry(entry, manifest);
  const nameZh = String(record.nameZh || "");
  const nameEn = String(record.nameEn || "");
  const displayName = firstText(nameZh, nameEn, matchName);

  return {
    matchName,
    name: displayName,
    nameZh,
    nameEn,
    displayName,
    category: String(record.categoryZh || record.categoryEn || ""),
    categoryZh: String(record.categoryZh || ""),
    categoryEn: String(record.categoryEn || ""),
    plugin: "内置",
    source: "builtin",
    frames,
    fps,
    duration,
    framePattern: frameSrc ? framePattern : "",
    webpSrc: dataPreviewPath(paths, entry.webpSrc),
    stillSrc: dataPreviewPath(paths, entry.stillSrc),
    format: String(entry.format || (/\.webp$/i.test(frameSrc) ? "webp-sequence" : "")),
    cellSize: geometry.cellSize,
    columns: geometry.columns,
    rows: geometry.rows,
    x: geometry.x,
    y: geometry.y,
    stillFrame,
    animated: resolveAnimated(matchName, frames, staticNames),
    previewCurrent: isCurrentEffectPreview(entry, frames, fps),
    hasPreview: true,
    status: "rendered",
    reason: "",
  };
}

/** 插件条目的名字/分类/插件名：catalog 行优先，名字表兜底 */
function pluginMeta(row, entry, names) {
  const matchName = String((row && row.matchName) || (entry && entry.matchName) || "");
  const record = names.get(matchName) || {};
  const nameZh = String(record.nameZh || "");
  const nameEn = String(record.nameEn || "");
  const catalogDisplayName = trimmed(row && row.displayName);
  const category =
    trimmed(row && row.category) || String(record.categoryZh || record.categoryEn || "");
  const plugin =
    trimmed(row && row.plugin) ||
    String(record.pluginHint || "") ||
    trimmed(entry && entry.plugin) ||
    "其它插件";
  const previewKey = effectIdentity.previewKey(
    plugin,
    catalogDisplayName || trimmed(entry && entry.displayName) || matchName,
  );

  return {
    matchName,
    /* 名字表里的中文/英文名；displayName 再叠一层 AE 扫描显示名 */
    name: firstText(nameZh, nameEn, matchName),
    nameZh,
    nameEn,
    displayName: firstText(nameZh, catalogDisplayName, nameEn, matchName),
    category,
    categoryZh: String(record.categoryZh || ""),
    categoryEn: String(record.categoryEn || ""),
    plugin,
    previewKey,
  };
}

/** 预览首帧存在时返回绝对路径（含 %04d），否则返回空串 */
function previewPattern(entry, paths) {
  if (!entry || !entry.matchName) return "";
  const frames = Math.max(1, Number(entry.frames) || 1);
  let frameSrc = String(entry.frameSrc || "");
  if (!frameSrc && entry.src) {
    frameSrc = String(entry.src);
    // 历史清单只写了首帧路径：动图按离线渲染的命名约定还原成帧序列
    if (frames > 1) frameSrc = frameSrc.replace(/_0000\.(png|webp)$/i, "_%04d.$1");
  }
  if (!frameSrc) return "";
  const framePattern = dataPreviewPath(paths, frameSrc);
  return isFile(framePattern.replace("%04d", "0000")) ? framePattern : "";
}

function hasWebpPreview(entry, paths) {
  const relative = String((entry && entry.webpSrc) || "");
  if (!relative) return false;
  const file = dataPreviewPath(paths, relative);
  return !!file && isFile(file);
}

/** 有预览的插件条目：沿用效果库渲染条目的形状（1×N 单行拼图） */
function renderedPluginItem(meta, entry, manifest, paths, staticNames) {
  const frames = Math.max(1, Number(entry.frames) || 1);
  const fps = Math.max(1, Number(entry.fps) || FPS);
  const duration = Math.max(0, Number(entry.duration) || frames / fps);
  const stillFrame = Math.min(
    frames - 1,
    Math.max(0, Number.isFinite(Number(entry.stillFrame))
      ? Number(entry.stillFrame)
      : Math.floor(frames / 2)),
  );
  const geometry = sliceGeometry(entry, manifest);
  return {
    ...meta,
    source: "plugin",
    frames,
    fps,
    duration,
    framePattern: previewPattern(entry, paths),
    webpSrc: dataPreviewPath(paths, entry.webpSrc),
    stillSrc: dataPreviewPath(paths, entry.stillSrc),
    format: String(entry.format || (/\.webp$/i.test(String(entry.frameSrc || entry.src || "")) ? "webp-sequence" : "")),
    cellSize: geometry.cellSize,
    columns: geometry.columns,
    rows: geometry.rows,
    x: geometry.x,
    y: geometry.y,
    stillFrame,
    animated: resolveAnimated(meta.matchName, frames, staticNames),
    previewCurrent: isCurrentEffectPreview(entry, frames, fps),
    hasPreview: true,
    status: "rendered",
    reason: "",
  };
}

/** 没有可用预览的占位条目：帧参数全 0，UI 显示「待渲染」/「黑名单」 */
function placeholderPluginItem(meta, status, reason) {
  return {
    ...meta,
    source: "plugin",
    frames: 0,
    fps: 0,
    framePattern: "",
    format: "",
    cellSize: 0,
    columns: 0,
    rows: 0,
    x: 0,
    y: 0,
    stillFrame: 0,
    animated: false,
    previewCurrent: false,
    hasPreview: false,
    status,
    reason,
  };
}

/** 名字表标注为「内置」的目录条目：AE 自带效果，扫描的 matchName 前缀启发式会漏判 */
function isBuiltinCatalogRecord(record) {
  return String((record && record.pluginHint) || "") === "内置";
}

/**
 * AE 内置效果的分类名（中英）：名字表里内置条目的 categoryZh/categoryEn。
 * 另外补上「沉浸式视频」——AE 随附的 VR 效果（Mettle SkyBox），名字表没收录。
 * 用于把第三方目录里落进内置分类的条目（沉浸式视频、生成等）归回 AE 内置。
 */
function builtinCategoryNames(names) {
  const set = new Set(["沉浸式视频", "Immersive Video"]);
  for (const record of names.values()) {
    if (!isBuiltinCatalogRecord(record)) continue;
    const zh = trimmed(record.categoryZh);
    const en = trimmed(record.categoryEn);
    if (zh) set.add(zh);
    if (en) set.add(en);
  }
  return set;
}

/**
 * 生成预览落盘/导出使用的插件名。
 *
 * 原始 AE 扫描目录会把 Keylight、VISINF Grain、Mettle SkyBox 等归到
 * 「其它插件」，但 Hub 展示层依据内置分类把它们归回「内置」。落盘和导出
 * 必须复用同一套判断，否则同一效果会在 UI 显示为内置、文件却落在其它插件。
 */
function createPluginResolver(paths) {
  const names = catalog.readNames(paths);
  const catalogRows = catalog.readCatalogRows(paths);
  const rowsByName = new Map();
  for (const row of catalogRows.rows) {
    if (row && row.matchName && !rowsByName.has(row.matchName)) {
      rowsByName.set(row.matchName, row);
    }
  }
  const builtinCats = builtinCategoryNames(names);

  return (item, fallback) => {
    const matchName = String((item && item.matchName) || "");
    const row = rowsByName.get(matchName) || null;
    const record = names.get(matchName) || {};
    const rowPlugin = trimmed(row && row.plugin);
    const rowCategory = trimmed(row && row.category);
    const builtin =
      isBuiltinCatalogRecord(record) ||
      (rowPlugin === "其它插件" && rowCategory && builtinCats.has(rowCategory));
    if (builtin) return "内置";
    return String((rowPlugin || (item && item.plugin) || fallback || "其它插件")).trim();
  };
}

/**
 * 插件预览条目按显示名建索引：条目自己的 displayName + 名字表里该 matchName 的
 * 中英名。导出方的 matchName 若在本机名字表里，也能用它桥接到汉化后的目录名。
 */
function buildEntryByDisplayName(entries, names) {
  const index = new Map();
  for (const entry of entries) {
    if (!entry) continue;
    const record = names.get(entry.matchName) || {};
    for (const name of effectIdentity.normalizeNames(
      entry.displayName,
      record.nameZh,
      record.nameEn,
    )) {
      if (!index.has(name)) index.set(name, []);
      const list = index.get(name);
      if (!list.includes(entry)) list.push(entry);
    }
  }
  return index;
}

/**
 * 跨语言/跨版本的显示名回退。
 *
 * previewKey 由「插件名 + 显示名」拼成，两段都是用户可见字符串：汉化版插件会把
 * 插件名（"BCC" → "BCC汉化"）和/或效果名（"BCC Glow" → "BCC 发光"）译成中文，
 * 于是同一个效果在导出方与本机算出两个不同的键。插件升级/换装又可能改 matchName，
 * 这两件事叠在一起时，导入的预览既不在 entryByMatchName 里、也不在 entryByPreviewKey
 * 里，效果库就把它当成待渲染。
 *
 * 这里退到「只按显示名」匹配：目录行在名字表里的中英叫法（nameZh/nameEn）都参与，
 * 并且只在候选唯一（或插件名相同的候选唯一）时才采用 —— 宁可继续显示待渲染，
 * 也不能把别的插件的预览图挂到这条效果上。
 */
function entryByDisplayNameMatch(row, record, entryByDisplayName, usedEntries, allowBuiltin) {
  const candidates = [];
  for (const name of effectIdentity.normalizeNames(
    row && row.displayName,
    record && record.nameZh,
    record && record.nameEn,
  )) {
    for (const entry of entryByDisplayName.get(name) || []) {
      if (!entry || !entry.matchName || usedEntries.has(entry.matchName)) continue;
      /* 内置预览只给内置条目用，别把「内置」的图挂到第三方效果上 */
      if (!allowBuiltin && String(entry.plugin || "") === "内置") continue;
      if (!candidates.includes(entry)) candidates.push(entry);
    }
  }
  return effectIdentity.pickUniqueCandidate(candidates, row && row.plugin);
}

/** 目录行 → 渲染条目（有预览）或占位条目（待渲染/黑名单），source 由调用方决定 */
function catalogItemFor(meta, entry, manifest, paths, blacklist, staticNames) {
  if (entry && (previewPattern(entry, paths) || hasWebpPreview(entry, paths))) {
    return renderedPluginItem(meta, entry, manifest, paths, staticNames);
  }
  if (blacklist.has(meta.matchName)) {
    return placeholderPluginItem(meta, "blacklisted", blacklist.get(meta.matchName) || "");
  }
  return placeholderPluginItem(meta, "pending", "");
}

/**
 * 列出效果库（内置 + 插件）。
 * @param {ReturnType<import("./paths").createPaths>} paths
 */
function list(paths) {
  const dataDir = paths.dataDir;
  const builtinManifest = paths.builtinManifest || path.join(dataDir, "manifest.json");
  const builtinDoc = readJson(builtinManifest);
  const pluginDoc = readJson(paths.pluginManifest);
  const names = catalog.readNames(paths);
  const catalogRows = catalog.readCatalogRows(paths);
  const favorites = effectFavorites.read(paths);
  const favoriteSet = new Set(favorites.items);
  /* 动静判定以 animated.json 为准（manifest 的 frames 统一写 24，不能区分单帧） */
  const staticNames = readStaticPreviewNames(dataDir);

  /** 统一追加访问标记：收藏 / 插件管线可渲染 / 预览由插件管线生成 */
  const decorate = (item, renderable, generated) => {
    item.favorite = favoriteSet.has(item.matchName);
    item.renderable = renderable;
    item.generated = generated;
    return item;
  };

  const builtinItems = [];

  /* 内置：严格按 manifest.items 顺序 */
  const sheetByIndex = new Map();
  for (const sheet of (builtinDoc && builtinDoc.sheets) || []) {
    if (sheet && sheet.index !== undefined) sheetByIndex.set(Number(sheet.index), sheet);
  }
  for (const entry of (builtinDoc && builtinDoc.items) || []) {
    const item = builtinItem(entry, builtinDoc, sheetByIndex, names, paths, staticNames);
    if (item) builtinItems.push(decorate(item, true, false));
  }

  /* 插件：只遍历当前 catalog TSV 行（跳过 excluded / no_preview），
     有预览的给渲染条目，没预览的给占位条目。
     名字表标了「内置」的目录条目（Keylight、VISINF 颗粒等）归回 AE 内置分组，
     不受扫描启发式漏判影响。 */
  const pluginEntries = (pluginDoc && pluginDoc.items) || [];
  const rowByMatchName = new Map();
  for (const row of catalogRows.rows) {
    if (row && row.matchName && !rowByMatchName.has(row.matchName)) {
      rowByMatchName.set(row.matchName, row);
    }
  }
  let migratedPreviewIndex = false;
  for (const entry of pluginEntries) {
    if (!entry || !entry.matchName) continue;
    const row = rowByMatchName.get(entry.matchName);
    if (!row) continue;
    const key = effectIdentity.previewKey(row.plugin, row.displayName);
    if (!entry.displayName) {
      entry.displayName = row.displayName || row.matchName;
      migratedPreviewIndex = true;
    }
    if (!effectIdentity.normalizePreviewKey(entry.previewKey) && key) {
      entry.previewKey = key;
      migratedPreviewIndex = true;
    }
  }
  if (migratedPreviewIndex) {
    try {
      fs.writeFileSync(paths.pluginManifest, JSON.stringify(pluginDoc, null, 1), "utf8");
    } catch {
      /* Migration is best effort; in-memory matching still works this run. */
    }
  }
  const entryByMatchName = new Map();
  const entryByPreviewKey = new Map();
  for (const entry of pluginEntries) {
    if (entry && entry.matchName && !entryByMatchName.has(entry.matchName)) {
      entryByMatchName.set(entry.matchName, entry);
    }
    if (!entry) continue;
    let key = effectIdentity.normalizePreviewKey(entry.previewKey);
    if (!key) {
      const row = rowByMatchName.get(entry.matchName);
      key = row
        ? effectIdentity.previewKey(row.plugin, row.displayName)
        : effectIdentity.previewKey(entry.plugin, entry.displayName);
    }
    if (key && !entryByPreviewKey.has(key)) entryByPreviewKey.set(key, entry);
  }
  const entryByDisplayName = buildEntryByDisplayName(pluginEntries, names);
  const pluginPreviewNames = new Set(entryByMatchName.keys());
  const dedupedBuiltinItems = builtinItems.filter(
    (item) => !pluginPreviewNames.has(item.matchName),
  );
  const blacklist = catalog.readBlacklist(paths);
  const builtinCats = builtinCategoryNames(names);
  const builtinExtra = [];
  const pluginItems = [];
  const seen = new Set();
  const usedEntries = new Set();
  const addCatalogRow = (row, fromCatalog) => {
    const matchName = String((row && row.matchName) || "");
    if (!matchName) return;
    const record = names.get(matchName) || {};
    /* 第三方目录里混进来的 AE 自带效果：
       · 名字表明确标了「内置」；或
       · 插件无法识别（其它插件）但分类是 AE 内置分类（沉浸式视频、生成等） */
    const unknownPlugin = trimmed(row && row.plugin) === "其它插件";
    const builtinCategory =
      unknownPlugin && !!trimmed(row && row.category) && builtinCats.has(trimmed(row && row.category));
    const isBuiltin = isBuiltinCatalogRecord(record) || builtinCategory;
    let entry = entryByMatchName.get(matchName) || null;
    const previewKey = effectIdentity.previewKey(row.plugin, row.displayName || matchName);
    if (!entry && previewKey) {
      const byKey = entryByPreviewKey.get(previewKey);
      if (byKey && !usedEntries.has(byKey.matchName)) entry = byKey;
    }
    if (!entry) {
      /* 汉化插件名/显示名让 previewKey 对不上时，按显示名兜底 */
      entry = entryByDisplayNameMatch(row, record, entryByDisplayName, usedEntries, isBuiltin);
    }
    const meta = pluginMeta(row, entry, names);
    if (entry) usedEntries.add(entry.matchName);
    const item = catalogItemFor(meta, entry, pluginDoc, paths, blacklist, staticNames);
    /* generated 只认 plugin_manifest 命中；L1 内置预览是面板渲染的，不算生成 */
    const generated = !!entry;
    /* 内置效果已接入统一效果渲染器；第三方条目只来自当前 catalog。 */
    const renderable = !!fromCatalog || isBuiltin;
    decorate(item, renderable, generated);
    if (isBuiltin) {
      item.source = "builtin";
      item.plugin = "内置";
      builtinExtra.push(item);
    } else {
      pluginItems.push(item);
    }
  };

  for (const row of catalogRows.rows) {
    if (!row || !row.matchName || seen.has(row.matchName)) continue;
    seen.add(row.matchName);
    if (row.excluded || row.noPreview) continue;
    addCatalogRow(row, true);
  }
  /* 内置效果不在第三方 catalog 中；统一渲染器生成的新预览仍属于当前内置效果。 */
  for (const entry of pluginEntries) {
    if (!entry || !entry.matchName || usedEntries.has(entry.matchName) || seen.has(entry.matchName)) {
      continue;
    }
    const record = names.get(entry.matchName) || {};
    const builtinEntry =
      String(entry.plugin || "") === "内置" || isBuiltinCatalogRecord(record);
    if (!builtinEntry) continue;
    seen.add(entry.matchName);
    usedEntries.add(entry.matchName);
    addCatalogRow({
      matchName: entry.matchName,
      displayName: entry.displayName || record.nameEn || entry.matchName,
      category: record.categoryZh || record.categoryEn || "",
      plugin: "内置",
    }, false);
  }
  const orphaned = pluginEntries.filter(
    (entry) => entry && entry.matchName && !usedEntries.has(entry.matchName),
  ).length;

  const items = [...dedupedBuiltinItems, ...builtinExtra, ...pluginItems];

  /* 手动调参标记：有覆盖行 = “手动”，全部验证过 = 已验证。 */
  const overrideDoc = effectOverrides.read(paths);
  const overridesByMatch = new Map();
  for (const override of overrideDoc.items || []) {
    if (!override || !override.matchName) continue;
    if (!overridesByMatch.has(override.matchName)) overridesByMatch.set(override.matchName, []);
    overridesByMatch.get(override.matchName).push(override);
  }
  for (const item of items) {
    if (item.hasPreview && item.previewCurrent === false) {
      item.status = "pending";
      item.reason = "legacy_preview";
    }
    const rows = overridesByMatch.get(item.matchName) || [];
    item.manual = rows.length > 0;
    item.manualVerified = rows.length > 0 && rows.every((row) => row.verified === true);
    item.manualUnverified = rows.some((row) => row.verified === false);
    item.manualPreset = rows.find((row) => row.preset)?.preset || "";
  }

  const categorySet = new Set();
  const pluginSet = new Set();
  let builtinCount = 0;
  let pluginCount = 0;
  let renderedCount = 0;
  let pendingCount = 0;
  for (const item of items) {
    if (item.source === "builtin") builtinCount++;
    else pluginCount++;
    if (item.hasPreview) renderedCount++;
    if (!item.hasPreview) pendingCount++;
    if (item.category) categorySet.add(item.category);
    pluginSet.add(item.plugin || "其它插件");
  }

  return {
    ok: true,
    dataDir,
    favorites: favorites.items,
    counts: {
      total: items.length,
      builtin: builtinCount,
      plugin: pluginCount,
      rendered: renderedCount,
      pending: pendingCount,
      orphaned,
      categories: categorySet.size,
      plugins: pluginSet.size,
    },
    sources: {
      builtinPreview: builtinManifest,
      pluginPreview: paths.pluginManifest,
      names: path.join(dataDir, "names.json"),
      catalog: paths.pluginCatalog,
      aeMajor: catalogRows.aeMajor,
      aeVersion: catalogRows.aeVersion,
      scannedAt: catalogRows.scannedAt,
    },
    items,
  };
}

/* ---------- 取消渲染 ---------- */

/** dataDir 内的相对路径 → 绝对路径；越界（../）或空值返回 "" */
function dataFilePath(paths, relative) {
  const text = String(relative || "");
  if (text.indexOf("previews/") === 0) return dataPreviewPath(paths, text);
  const root = path.resolve(paths.dataDir);
  const full = path.resolve(root, text.replace(/\//g, path.sep));
  if (full === root || !full.startsWith(root + path.sep)) return "";
  return full;
}

/** frameSrc 通配（%04d）→ { dir, matcher }，匹配 0000-9999 帧文件 */
function framePatternMatcher(pattern) {
  if (!pattern.includes("%04d")) return null;
  const dir = path.dirname(pattern);
  const base = path
    .basename(pattern)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace("%04d", "\\d{4}");
  return { dir, matcher: new RegExp("^" + base + "$", "i") };
}

/** 一条 manifest 条目在 dataDir 内引用的所有图片 */
function collectEntryFiles(paths, entry, output) {
  const src = dataFilePath(paths, entry && entry.src);
  if (src) output.add(src);
  const webp = dataFilePath(paths, entry && entry.webpSrc);
  if (webp) output.add(webp);
  const still = dataFilePath(paths, entry && entry.stillSrc);
  if (still) output.add(still);
  const pattern = dataFilePath(paths, entry && entry.frameSrc);
  if (!pattern) return;
  const match = framePatternMatcher(pattern);
  if (!match) {
    output.add(pattern);
    return;
  }
  let names = [];
  try {
    names = fs.readdirSync(match.dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (match.matcher.test(name)) output.add(path.join(match.dir, name));
  }
}

/** 删除 TSV 里 matchName 对应的行（按第一列精确匹配，保留表头/空行） */
function removeTsvRows(file, matchName) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return 0;
  }
  let removed = 0;
  const output = text.split(/\r?\n/).filter((line) => {
    if (!line) return true;
    if (line.split("\t")[0] !== matchName) return true;
    removed++;
    return false;
  });
  if (removed) fs.writeFileSync(file, output.join("\r\n"), "utf8");
  return removed;
}

/** 删除 plugin_blacklist.json 里的黑名单记录，让效果可以重新渲染 */
function removeBlacklistRecord(file, matchName) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return false;
  }
  const items = Array.isArray(doc.items) ? doc.items : [];
  const next = items.filter((item) => !(item && String(item.matchName || "").trim() === matchName));
  if (next.length === items.length) return false;
  try {
    fs.writeFileSync(file, JSON.stringify({ ...doc, items: next }, null, 1), "utf8");
  } catch {
    return false;
  }
  return true;
}

/**
 * 取消一条插件效果的渲染结果：删索引条目、专属帧文件、previews TSV 行与黑名单记录。
 * 仍被其它条目或 sheet 引用的文件（共用拼图）不会被删。
 * @param {ReturnType<import("./paths").createPaths>} paths
 * @param {string} matchName
 * @returns {{ok: boolean, removed: number, deleted: number, reason?: string}}
 */
function clearPreview(paths, matchName) {
  const name = typeof matchName === "string" ? matchName.trim() : "";
  if (!name) return { ok: false, reason: "invalid_match_name", removed: 0, deleted: 0 };
  let previewKey = "";
  let row = null;
  const catalogRows = catalog.readCatalogRows(paths);
  for (const candidate of catalogRows.rows) {
    if (candidate && candidate.matchName === name) {
      row = candidate;
      previewKey = effectIdentity.previewKey(row.plugin, row.displayName);
      break;
    }
  }

  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(paths.pluginManifest, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, reason: "no_manifest", removed: 0, deleted: 0 };
  }
  const items = Array.isArray(doc.items) ? doc.items : [];
  const sameIdentity = (item) => {
    if (!item) return false;
    if (item.matchName === name) return true;
    if (!previewKey) return false;
    const itemKey = effectIdentity.normalizePreviewKey(item.previewKey) ||
      effectIdentity.previewKey(item.plugin, item.displayName);
    return itemKey === previewKey;
  };
  let removedItems = items.filter(sameIdentity);
  let fallbackEntry = null;
  if (!removedItems.length && row) {
    /* 汉化插件名/显示名让 previewKey 对不上时，按显示名找到效果库展示的同一条预览 */
    const names = catalog.readNames(paths);
    const record = names.get(row.matchName) || {};
    fallbackEntry = entryByDisplayNameMatch(
      row,
      record,
      buildEntryByDisplayName(items, names),
      new Set(),
      isBuiltinCatalogRecord(record) || String(row.plugin || "") === "内置",
    );
    if (fallbackEntry) removedItems = [fallbackEntry];
  }
  if (!removedItems.length) return { ok: false, reason: "not_found", removed: 0, deleted: 0 };
  const remaining = items.filter(
    (item) => !sameIdentity(item) && item !== fallbackEntry,
  );

  /* 候选文件 = 被删条目引用的图片；仍被剩余条目 / sheet 引用的跳过（共用拼图） */
  const candidates = new Set();
  for (const item of removedItems) collectEntryFiles(paths, item, candidates);

  const protectedExact = new Set();
  const protectedMatchers = [];
  for (const item of remaining) {
    const src = dataFilePath(paths, item.src);
    if (src) protectedExact.add(path.resolve(src).toLowerCase());
    const webp = dataFilePath(paths, item.webpSrc);
    if (webp) protectedExact.add(path.resolve(webp).toLowerCase());
    const still = dataFilePath(paths, item.stillSrc);
    if (still) protectedExact.add(path.resolve(still).toLowerCase());
    const pattern = dataFilePath(paths, item.frameSrc);
    if (!pattern) continue;
    const match = framePatternMatcher(pattern);
    if (match) protectedMatchers.push(match);
    else protectedExact.add(path.resolve(pattern).toLowerCase());
  }
  for (const sheet of Array.isArray(doc.sheets) ? doc.sheets : []) {
    const src = dataFilePath(paths, sheet && sheet.src);
    if (src) protectedExact.add(path.resolve(src).toLowerCase());
  }
  const isProtected = (file) => {
    const key = path.resolve(file).toLowerCase();
    if (protectedExact.has(key)) return true;
    const dir = path.dirname(key);
    for (const match of protectedMatchers) {
      if (path.resolve(match.dir).toLowerCase() !== dir) continue;
      if (match.matcher.test(path.basename(key))) return true;
    }
    return false;
  };

  /* 先写索引：写盘失败时不动图片，避免「图没了、索引还在」 */
  doc.items = remaining;
  try {
    fs.writeFileSync(paths.pluginManifest, JSON.stringify(doc, null, 1), "utf8");
  } catch {
    return { ok: false, reason: "write_failed", removed: 0, deleted: 0 };
  }

  let deleted = 0;
  for (const file of candidates) {
    if (isProtected(file)) continue;
    try {
      fs.unlinkSync(file);
      deleted++;
    } catch {
      /* 文件缺失或被占用：不影响索引清理 */
    }
  }

  /* plugin_previews.tsv 实际落在 dataDir（部分版本在 probe），两处都清一次 */
  const removedNames = Array.from(new Set(
    removedItems.map((item) => String(item.matchName || "")).filter(Boolean),
  ));
  if (!removedNames.includes(name)) removedNames.push(name);
  for (const removedName of removedNames) {
    removeTsvRows(path.join(paths.dataDir, "plugin_previews.tsv"), removedName);
    removeTsvRows(path.join(paths.probe, "plugin_previews.tsv"), removedName);
    removeTsvRows(path.join(paths.probe, "plugin_blacklist.tsv"), removedName);
    removeBlacklistRecord(path.join(paths.dataDir, "plugin_blacklist.json"), removedName);
  }

  return { ok: true, removed: removedItems.length, deleted };
}

module.exports = {
  list,
  clearPreview,
  createPluginResolver,
  previewKey: effectIdentity.previewKey,
  FPS,
};
