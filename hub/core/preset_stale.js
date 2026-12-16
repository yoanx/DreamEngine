/* ============================================================
 * preset_stale.js —— 识别「过期」的文字预设预览
 *
 * 背景：4b341f1d 之前，含第三方效果的文字预设会被误判成视觉预设，
 * 落到照片舞台渲染 —— 文字动画被静默丢弃，预览只剩同一张默认图，
 * 索引里 background 也记成了 photo（或用户当时选的其它背景）。
 * 修复后的 JSX 会按 .ffx 内容识别文字预设并强制走文字舞台，background
 * 记为 text；但修复前已经渲染过的索引条目不会自己更新。
 *
 * 判定规则（与 cep/com.dreamengine.panel/engine/preset_preview.jsx 的
 * presetInfo 保持同一套内容特征）：
 *   · 索引条目带 background 字段，且不等于 text（空值视为没记录，不判过期）
 *   · .ffx 内容里含 ADBE Text Properties / ADBE Text Animators
 * 两个条件同时成立 = 这条预览是按旧逻辑渲出来的，需要重渲。
 *
 * 只对 background 非 text 的条目读文件，并且按 path+size+mtime 缓存结果：
 * presets.list 会被 UI 频繁调用，不能每次都把整个预设库重读一遍。
 * ============================================================ */

const fs = require("node:fs");

/* 文字属性/动画器一定挂在 Text Properties 下；两个都查，避免个别版本只写动画器。 */
const TEXT_MARKERS = ["ADBE Text Properties", "ADBE Text Animators"];
const MARKER_BUFFERS = TEXT_MARKERS.map((marker) => Buffer.from(marker, "ascii"));

/* 缓存上限只是兜底：预设库通常几百到几千条，按需淘汰整表即可。 */
const CACHE_LIMIT = 8192;

/** key = 小写路径 + 文件大小 + mtime；文件一改就自动失效 */
const textCache = new Map();

function cacheKey(file, stat) {
  return String(file).toLowerCase() + "|" + stat.size + "|" + Math.floor(stat.mtimeMs);
}

/**
 * 读 .ffx 二进制内容，找文字预设的 ASCII 特征。
 * 读不到（文件被占用/已删除）时按「不是文字预设」处理：
 * 宁可维持现有的「已渲染」判断，也不要凭空把条目打回待渲染。
 * @param {string} file
 * @returns {boolean}
 */
function sniffTextPreset(file) {
  const target = String(file || "");
  if (!target) return false;
  let stat;
  try {
    stat = fs.statSync(target);
  } catch (_error) {
    return false;
  }
  if (!stat.isFile()) return false;
  const key = cacheKey(target, stat);
  if (textCache.has(key)) return textCache.get(key);
  let isText = false;
  try {
    const data = fs.readFileSync(target);
    for (const marker of MARKER_BUFFERS) {
      if (data.indexOf(marker) >= 0) {
        isText = true;
        break;
      }
    }
  } catch (_error) {
    isText = false;
  }
  if (textCache.size >= CACHE_LIMIT) textCache.clear();
  textCache.set(key, isText);
  return isText;
}

/** background 值统一成小写做比较；text 表示修复后的正确文字舞台 */
function backgroundValue(value) {
  return String(value === undefined || value === null ? "" : value).trim().toLowerCase();
}

/**
 * 索引条目是否是「按旧逻辑渲出来的文字预设预览」。
 * @param {{path?: string, background?: string}} hit 索引条目（manifest item）
 * @param {string} [file] 实际要嗅探的 .ffx；默认用条目里的 path。
 *   默认 AE 预设跨版本时索引条目记的是别的安装路径，必须传当前库里的真实文件。
 * @returns {boolean}
 */
function isStalePreview(hit, file) {
  if (!hit || typeof hit !== "object") return false;
  /* 没有 background 字段的旧索引无法判断当时用的舞台，不判过期。 */
  if (!Object.prototype.hasOwnProperty.call(hit, "background")) return false;
  const background = backgroundValue(hit.background);
  if (!background || background === "text") return false;
  return sniffTextPreset(file || hit.path);
}

/** 测试用：清掉内容嗅探缓存 */
function clearCache() {
  textCache.clear();
}

module.exports = {
  TEXT_MARKERS,
  sniffTextPreset,
  isStalePreview,
  backgroundValue,
  clearCache,
};
