/* ============================================================
 * install.js —— 安装状态自检（只读，不做安装）
 *
 * 真正的安装/升级交给 tools/install_dreamengine.ps1：
 * 那里面已经有「保护用户数据」「多版本 PlayerDebugMode」「Junction 检测」
 * 三条硬约束，Hub 再实现一遍就是重复建设。
 * 这里只回答一个问题：现在这台机器上，面板到底装没装、什么版本、有多少图。
 * ============================================================ */

const fs = require("node:fs");
const path = require("node:path");
const previewPaths = require("./preview_paths");

/**
 * @param {ReturnType<import("./paths").createPaths>} paths
 */
function status(paths) {
  const indexFile = path.join(paths.extDir, "index.html");
  const installed = fs.existsSync(indexFile);

  let version = "";
  try {
    const xml = fs.readFileSync(paths.manifestXml, "utf8");
    const matched = xml.match(/ExtensionBundleVersion="([^"]+)"/);
    if (matched) version = matched[1];
  } catch {
    /* 没装就没有 manifest.xml */
  }

  const previewFiles = new Set();
  const countPreviewFiles = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        countPreviewFiles(file);
      } else if (entry.isFile() && /\.(?:png|webp|jpe?g)$/i.test(entry.name)) {
        previewFiles.add(path.resolve(file).toLowerCase());
      }
    }
  };
  let aeScriptPermission = null;
  try {
    aeScriptPermission = JSON.parse(
      fs.readFileSync(paths.aeScriptPermission, "utf8").replace(/^\uFEFF/, ""),
    );
  } catch {
    /* 旧版安装或首次启动还没有检测报告 */
  }

  const previewRoot = previewPaths.currentRoot(paths);
  countPreviewFiles(path.join(paths.dataDir, "thumbs"));
  countPreviewFiles(path.join(previewRoot, "effects"));
  countPreviewFiles(path.join(previewRoot, "presets"));
  const thumbs = previewFiles.size;

  // data/ 下这些文件都是运行时产物，数量能反映「渲染干了多少活」
  const runtimeFiles = [
    "manifest.json",
    "plugin_manifest.json",
    "preset_manifest.json",
    "preset_plugin_manifest.json",
  ].filter((name) => fs.existsSync(path.join(paths.dataDir, name)));

  /* 预设库支持多级文件夹：设置页的数量必须递归统计，不能只数根目录 */
  const countPresetFiles = (dir, depth) => {
    if ((depth || 0) > 6) return 0;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return 0;
    }
    let total = 0;
    for (const entry of entries) {
      if (entry.isDirectory()) {
        total += countPresetFiles(path.join(dir, entry.name), (depth || 0) + 1);
      } else if (entry.isFile() && /\.ffx$/i.test(entry.name)) {
        total++;
      }
    }
    return total;
  };
  const presetsCount = countPresetFiles(paths.presets, 0);

  return {
    installed,
    version,
    extDir: paths.extDir,
    thumbCount: thumbs,
    presetCount: presetsCount,
    indexes: runtimeFiles,
    aeScriptPermission,
  };
}

module.exports = { status };
