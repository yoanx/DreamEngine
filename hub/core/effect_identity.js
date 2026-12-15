/* Stable preview identity for third-party effects.
 *
 * Plugin updates may change matchName without changing the user-visible effect.
 * Preview validity therefore follows plugin + displayName, while matchName stays
 * a runtime handle used to invoke the current AE build.
 *
 * 插件名与效果显示名都是「用户可见、可被汉化」的字符串：同一个效果在英文版与
 * 汉化版插件里可能一个叫 "BCC" / "BCC Glow"，另一个叫 "BCC汉化" / "BCC 发光"。
 * 因此 previewKey 只能作为第一层回退；跨版本/跨语言匹配还要能退到「只按显示名」，
 * 见 normalizeNames() 与 effects.js 的 entryByDisplayName。
 */

function normalizePart(value) {
  return String(value === undefined || value === null ? "" : value)
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function previewKey(plugin, displayName) {
  const pluginPart = normalizePart(plugin);
  const namePart = normalizePart(displayName);
  return pluginPart && namePart ? pluginPart + "::" + namePart : "";
}

function normalizePreviewKey(value) {
  return String(value || "").trim().toLowerCase();
}

/** 归一化后的一组显示名（去空去重）：同一效果在目录/名字表里的各种叫法。 */
function normalizeNames() {
  const output = [];
  for (const value of arguments) {
    const name = normalizePart(value);
    if (name && !output.includes(name)) output.push(name);
  }
  return output;
}

/**
 * 显示名回退的候选裁决：唯一候选直接采用；多个候选时只接受插件名相同的唯一一个。
 * 其余情况返回 null —— 宁可继续显示待渲染，也不能把别的插件的预览图挂过来。
 */
function pickUniqueCandidate(candidates, plugin) {
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    const key = normalizePart(plugin);
    const samePlugin = candidates.filter(
      (candidate) => normalizePart(candidate && candidate.plugin) === key,
    );
    if (samePlugin.length === 1) return samePlugin[0];
  }
  return null;
}

module.exports = {
  normalizePart,
  normalizeNames,
  pickUniqueCandidate,
  previewKey,
  normalizePreviewKey,
};
