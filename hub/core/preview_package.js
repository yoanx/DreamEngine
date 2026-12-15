const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const yauzl = require("yauzl");
const yazl = require("yazl");
const { createPluginResolver } = require("./effects");
const catalog = require("./catalog");
const effectIdentity = require("./effect_identity");
const previewPaths = require("./preview_paths");

const SCHEMA = "dreamengine.effect-previews";
const VERSION = 1;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1), "utf8");
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 1), "utf8");
  fs.renameSync(temp, file);
}

function itemFiles(item) {
  const files = new Set();
  for (const value of [item && item.src, item && item.webpSrc, item && item.stillSrc]) {
    const relative = relativePath(value);
    if (relative) files.add(relative);
  }
  const pattern = relativePath(item && item.frameSrc);
  if (pattern) {
    if (!pattern.includes("%04d")) files.add(pattern);
    else for (const file of expandPattern(pattern, item.frames)) files.add(file);
  }
  return files;
}

function relativePath(value) {
  const raw = String(value || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!raw) return "";
  const normalized = path.posix.normalize(raw);
  if (normalized === "." || normalized.startsWith("../") || normalized.includes("/../")) {
    return "";
  }
  return normalized;
}

function dataFile(paths, relative) {
  return previewPaths.resolveFile(paths, relative);
}

function expandPattern(relative, frames) {
  const rel = relativePath(relative);
  if (!rel || !rel.includes("%04d")) return rel ? [rel] : [];
  const output = [];
  const count = Math.max(1, Number(frames) || 1);
  for (let index = 0; index < count; index++) {
    output.push(rel.replace("%04d", String(index).padStart(4, "0")));
  }
  return output;
}

function collectManifestFiles(paths, doc, output) {
  const sheets = new Map();
  for (const sheet of (doc && doc.sheets) || []) {
    if (sheet && sheet.index !== undefined) sheets.set(Number(sheet.index), sheet);
  }
  for (const item of (doc && doc.items) || []) {
    if (!item) continue;
    const webpSrc = relativePath(item.webpSrc);
    const stillSrc = relativePath(item.stillSrc);
    if (stillSrc) output.add(stillSrc);
    if (webpSrc) {
      output.add(webpSrc);
      continue;
    }
    for (const relative of expandPattern(item.frameSrc, item.frames)) output.add(relative);
    const src = relativePath(item.src);
    if (src) output.add(src);
    const sheet = sheets.get(Number(item.sheet));
    const sheetSrc = relativePath(sheet && sheet.src);
    if (sheetSrc) output.add(sheetSrc);
  }
}

function pluginNameFor(item, kind, resolvePlugin) {
  const value = String((item && item.plugin) || "").trim();
  const fallback = kind === "builtin" ? "内置" : "其它插件";
  return resolvePlugin ? resolvePlugin(item, fallback) : value || fallback;
}

function filterManifest(doc, kind, plugins, resolvePlugin) {
  if (!Array.isArray(plugins) || plugins.length === 0) return doc;
  const selected = new Set(plugins.map((value) => String(value).trim()).filter(Boolean));
  const output = JSON.parse(JSON.stringify(doc || {}));
  const items = (output.items || []).filter((item) =>
    selected.has(pluginNameFor(item, kind, resolvePlugin)),
  );
  const sheets = new Set(items.map((item) => Number(item.sheet)));
  output.items = items;
  output.sheets = (output.sheets || []).filter((sheet) => sheets.has(Number(sheet.index)));
  return output;
}

function writeZip(file, manifest, files, paths) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 1), "utf8"), "manifest.json");
    for (const relative of files) {
      const source = dataFile(paths, relative);
      if (!source || !fs.existsSync(source)) continue;
      zip.addFile(source, `files/${relativePath(relative)}`);
    }
    const output = fs.createWriteStream(file);
    output.on("close", resolve);
    output.on("error", reject);
    zip.outputStream.on("error", reject);
    zip.outputStream.pipe(output);
    zip.end();
  });
}

async function exportEffectPreviews(paths, zipFile, options = {}) {
  const builtinFile = path.join(paths.dataDir, "manifest.json");
  const pluginFile = paths.pluginManifest || path.join(paths.dataDir, "plugin_manifest.json");
  const resolvePlugin = createPluginResolver(paths);
  const builtin = filterManifest(
    readJson(builtinFile, { version: 2, items: [], sheets: [] }),
    "builtin",
    options.plugins,
    resolvePlugin,
  );
  const plugin = filterManifest(
    readJson(pluginFile, { version: 1, items: [], sheets: [] }),
    "plugin",
    options.plugins,
    resolvePlugin,
  );
  const files = new Set();
  collectManifestFiles(paths, builtin, files);
  collectManifestFiles(paths, plugin, files);

  const fileList = [...files].sort();
  const manifest = {
    schema: SCHEMA,
    version: VERSION,
    createdAt: new Date().toISOString(),
    effectConfig: {
      cellSize: Number(builtin.cellSize) || 720,
      columns: Number(builtin.columns) || 2,
      frameCount: 24,
      fps: 24,
      duration: 1,
    },
    builtin,
    plugin,
    files: fileList,
  };
  await writeZip(zipFile, manifest, fileList, paths);
  return {
    ok: true,
    path: zipFile,
    items: (builtin.items || []).length + (plugin.items || []).length,
    files: fileList.length,
  };
}

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) reject(error);
      else resolve(zip);
    });
  });
}

function openEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error) reject(error);
      else resolve(stream);
    });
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
      try {
        zip.close();
      } catch {
        /* already closed */
      }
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
        const name = relativePath(entry.fileName);
        if (!name || name.endsWith("/")) {
          zip.readEntry();
          return;
        }
        if (name !== "manifest.json" && !name.startsWith("files/")) {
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

function remapDoc(doc, fileMap) {
  const copy = JSON.parse(JSON.stringify(doc || {}));
  const remap = (value) => {
    const relative = relativePath(value);
    if (!relative) return value;
    if (relative.includes("%04d")) {
      const first = relative.replace("%04d", "0000");
      const mapped = fileMap.get(first);
      return mapped ? mapped.replace("0000", "%04d") : value;
    }
    return fileMap.has(relative) ? fileMap.get(relative) : value;
  };
  for (const item of copy.items || []) {
    if (item.src) item.src = remap(item.src);
    if (item.frameSrc) item.frameSrc = remap(item.frameSrc);
    if (item.webpSrc) item.webpSrc = remap(item.webpSrc);
    if (item.stillSrc) item.stillSrc = remap(item.stillSrc);
  }
  for (const sheet of copy.sheets || []) {
    if (sheet.src) sheet.src = remap(sheet.src);
  }
  return copy;
}

function nextSheetIndex(doc) {
  let maximum = -1;
  for (const item of (doc && doc.items) || []) {
    maximum = Math.max(maximum, Number(item.sheet) || 0);
  }
  for (const sheet of (doc && doc.sheets) || []) {
    maximum = Math.max(maximum, Number(sheet.index) || 0);
  }
  return maximum + 1;
}

function mergeDoc(target, incoming) {
  const output = JSON.parse(JSON.stringify(target || {}));
  if (!Array.isArray(output.items)) output.items = [];
  if (!Array.isArray(output.sheets)) output.sheets = [];

  const incomingItems = JSON.parse(JSON.stringify((incoming && incoming.items) || []));
  const incomingNames = new Set(incomingItems.map((item) => String(item.matchName || "")));
  const before = output.items.length;
  output.items = output.items.filter((item) => !incomingNames.has(String(item.matchName || "")));
  const replaced = before - output.items.length;

  let nextIndex = nextSheetIndex(output);
  const sheetMap = new Map();
  for (const item of incomingItems) {
    const oldIndex = Number(item.sheet);
    if (!Number.isFinite(oldIndex)) continue;
    if (!sheetMap.has(oldIndex)) sheetMap.set(oldIndex, nextIndex++);
    item.sheet = sheetMap.get(oldIndex);
  }

  const incomingSheets = JSON.parse(JSON.stringify((incoming && incoming.sheets) || []));
  for (const sheet of incomingSheets) {
    const oldIndex = Number(sheet.index);
    if (!sheetMap.has(oldIndex)) continue;
    sheet.index = sheetMap.get(oldIndex);
    output.sheets.push(sheet);
  }
  output.items.push(...incomingItems);
  return { doc: output, incoming: incomingItems.length, replaced };
}

/* ---------- 导入：把包内条目对回本机身份 ---------- */

/**
 * 本机目录（catalog TSV + names.json）的预览身份索引。
 *
 * 匹配顺序与 effects.list 一致：matchName → previewKey（插件名+显示名）→ 显示名。
 * 插件名与显示名都是可被汉化的用户可见字符串：导出方叫 "BCC" / "BCC Glow"，
 * 本机汉化版可能叫 "BCC汉化" / "BCC 发光"，previewKey 因此对不上；显示名一层
 * 会同时收录目录显示名与名字表里的中英名，尽量把同一个效果认出来。
 */
function localIdentityIndex(paths) {
  const rows = catalog.readCatalogRows(paths).rows || [];
  const names = catalog.readNames(paths);
  const byMatchName = new Map();
  const byPreviewKey = new Map();
  const byDisplayName = new Map();
  for (const row of rows) {
    if (!row || !row.matchName) continue;
    if (!byMatchName.has(row.matchName)) byMatchName.set(row.matchName, row);
    const key = effectIdentity.previewKey(row.plugin, row.displayName);
    if (key && !byPreviewKey.has(key)) byPreviewKey.set(key, row);
    const record = names.get(row.matchName) || {};
    for (const name of effectIdentity.normalizeNames(
      row.displayName,
      record.nameZh,
      record.nameEn,
    )) {
      if (!byDisplayName.has(name)) byDisplayName.set(name, []);
      const list = byDisplayName.get(name);
      if (!list.includes(row)) list.push(row);
    }
  }
  return { names, byMatchName, byPreviewKey, byDisplayName };
}

/** 包内条目 → 本机目录行；认不出来返回 null（保持原样，计入 orphaned） */
function localRowFor(item, index) {
  const matchName = String((item && item.matchName) || "");
  if (matchName && index.byMatchName.has(matchName)) {
    return index.byMatchName.get(matchName);
  }
  /* 内置效果不参与跨命名回退：ADBE 的 matchName 稳定，按名字硬凑反而可能把
     内置预览挂到同名的第三方效果上。 */
  if (String((item && item.plugin) || "") === "内置") return null;
  const key = effectIdentity.normalizePreviewKey(item && item.previewKey) ||
    effectIdentity.previewKey(item && item.plugin, item && item.displayName);
  if (key && index.byPreviewKey.has(key)) return index.byPreviewKey.get(key);

  const candidates = [];
  const record = index.names.get(matchName) || {};
  for (const name of effectIdentity.normalizeNames(
    item && item.displayName,
    record.nameZh,
    record.nameEn,
  )) {
    for (const row of index.byDisplayName.get(name) || []) {
      if (!candidates.includes(row)) candidates.push(row);
    }
  }
  return effectIdentity.pickUniqueCandidate(candidates, item && item.plugin);
}

/**
 * 把导入条目改写成本机身份（matchName / plugin / displayName / previewKey）。
 *
 * 包是按导出方的插件版本生成的：汉化插件的插件名、效果显示名与导出方不同，
 * 插件升级又可能改 matchName。若只按 matchName 合并，这些预览会以导出方的
 * matchName 落盘，本机效果库永远匹配不到（entryByMatchName 落空，previewKey
 * 又因命名不同对不上），用户看到的就是「导入了预览包，插件却没有预览」。
 * 能对上本机目录行时改用本机键，后续展示、批量渲染选择与取消渲染都按同一份身份走。
 */
function reconcilePluginDoc(doc, index) {
  if (!doc || !Array.isArray(doc.items)) return doc;
  const items = [];
  const positionByMatchName = new Map();
  for (const item of doc.items) {
    if (!item) continue;
    const row = localRowFor(item, index);
    if (row) {
      item.matchName = row.matchName;
      item.plugin = row.plugin || item.plugin;
      item.displayName = row.displayName || item.displayName;
      const key = effectIdentity.previewKey(row.plugin, row.displayName);
      if (key) item.previewKey = key;
    }
    const matchName = String(item.matchName || "");
    /* 两条导出条目对到同一个本机效果时保留最后一条，避免索引里出现重复身份 */
    if (matchName && positionByMatchName.has(matchName)) {
      items[positionByMatchName.get(matchName)] = item;
      continue;
    }
    if (matchName) positionByMatchName.set(matchName, items.length);
    items.push(item);
  }
  doc.items = items;
  return doc;
}

async function importEffectPreviews(paths, zipFile) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dreamengine-preview-"));
  try {
    await extractZip(zipFile, temp);
    const manifestFile = path.join(temp, "manifest.json");
    const manifest = readJson(manifestFile, null);
    if (!manifest || manifest.schema !== SCHEMA || Number(manifest.version) !== VERSION) {
      return { ok: false, reason: "invalid_package" };
    }

    const fileMap = new Map();
    const copies = [];
    for (const value of Array.isArray(manifest.files) ? manifest.files : []) {
      const sourceRelative = relativePath(value);
      if (!sourceRelative) continue;
      const source = path.join(temp, "files", sourceRelative);
      if (!fs.existsSync(source)) continue;
      /* 保留包内的逻辑路径（previews/effects/webp/<插件>/anim|stills/…），
         直接并到已有目录，不再统一塞进 import_<时间戳>/。同一个包重复导入
         会覆盖同名文件，不会堆出新的孤立目录。 */
      const targetRelative = sourceRelative;
      const target = dataFile(paths, targetRelative);
      if (!target) continue;
      copies.push([source, target]);
      fileMap.set(sourceRelative, targetRelative);
    }

    const builtinFile = path.join(paths.dataDir, "manifest.json");
    const pluginFile = paths.pluginManifest || path.join(paths.dataDir, "plugin_manifest.json");
    const localBuiltin = readJson(builtinFile, { version: 2, items: [], sheets: [] });
    const localPlugin = readJson(pluginFile, { version: 1, items: [], sheets: [] });
    /* 包内插件条目先对回本机目录身份，再按 matchName 合并：
       汉化插件名/显示名与导出方不同时，导出方的 matchName 可能已经对不上本机。 */
    const builtinIncoming = remapDoc(manifest.builtin, fileMap);
    const pluginIncoming = reconcilePluginDoc(remapDoc(manifest.plugin, fileMap), localIdentityIndex(paths));
    const builtinResult = mergeDoc(localBuiltin, builtinIncoming);
    const pluginResult = mergeDoc(localPlugin, pluginIncoming);

    const oldDocs = [localBuiltin, localPlugin];
    const replacedNames = new Set([
      ...(builtinIncoming && builtinIncoming.items || []),
      ...(pluginIncoming && pluginIncoming.items || []),
    ].map((item) => String(item.matchName || "")));
    const oldFiles = new Set();
    for (const doc of oldDocs) for (const item of doc.items || []) {
      if (replacedNames.has(String(item.matchName || ""))) {
        for (const file of itemFiles(item)) oldFiles.add(file);
      }
    }
    const copied = [];
    let builtinCommitted = false;
    try {
      for (const [source, target] of copies) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
        copied.push(target);
      }
      writeJsonAtomic(builtinFile, builtinResult.doc);
      builtinCommitted = true;
      writeJsonAtomic(pluginFile, pluginResult.doc);
    } catch (error) {
      if (builtinCommitted) {
        try { writeJsonAtomic(builtinFile, localBuiltin); } catch { /* keep original error */ }
      }
      for (const file of copied) {
        try { fs.unlinkSync(file); } catch { /* keep original error */ }
      }
      throw error;
    }
    const retained = new Set();
    for (const doc of [builtinResult.doc, pluginResult.doc]) for (const item of doc.items || []) {
      for (const file of itemFiles(item)) retained.add(file);
    }
    for (const relative of oldFiles) {
      if (retained.has(relative) || (!relative.startsWith("previews/effects/import_") && !relative.startsWith("thumbs/import_"))) continue;
      const file = dataFile(paths, relative);
      if (file) { try { fs.unlinkSync(file); } catch { /* cleanup is retryable */ } }
    }
    return {
      ok: true,
      added: builtinResult.incoming + pluginResult.incoming,
      replaced: builtinResult.replaced + pluginResult.replaced,
      files: fileMap.size,
      folder: fileMap.size ? path.posix.dirname([...fileMap.values()][0]) : "",
    };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = {
  SCHEMA,
  VERSION,
  exportEffectPreviews,
  importEffectPreviews,
};
