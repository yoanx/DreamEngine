/* ============================================================
 * panel_reinstall.js —— 从 Hub 重装 AE CEP 面板
 *
 * 真正的复制、用户数据保护、Junction 处理、PlayerDebugMode 写入全部交给
 * tools/install_dreamengine.ps1 的 -PanelOnly 模式，Hub 这边只负责：
 *   · 按打包版 / 开发模式解析面板源、tools 源和安装脚本
 *   · 以 RemoteSigned（不用 Bypass）启动 PowerShell
 *   · 把成功/失败结果整理成渲染进程能直接展示的结构
 * 不触碰杀毒排除、系统安全设置或其他安装行为。
 * ============================================================ */

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const PANEL_ID = "com.dreamengine.panel";
const DEFAULT_TIMEOUT_MS = 180000;

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDir(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * 解析重装所需的三份资源：
 *   · 打包版：resources/panel（内含 extension/）、resources/tools、resources/installer/install_dreamengine.ps1
 *   · 开发模式：仓库 cep/com.dreamengine.panel、tools/、tools/install_dreamengine.ps1
 */
function resolveSources(options = {}) {
  if (options.isPackaged === true) {
    const resourcesPath = String(options.resourcesPath || "");
    const source = path.join(resourcesPath, "panel");
    const tools = path.join(resourcesPath, "tools");
    const installer = path.join(resourcesPath, "installer", "install_dreamengine.ps1");
    if (!resourcesPath || !isFile(path.join(source, "extension", "index.html"))) {
      return { ok: false, reason: "source_missing", detail: "缺少打包资源：" + source };
    }
    if (!isDir(tools)) {
      return { ok: false, reason: "source_missing", detail: "缺少打包资源：" + tools };
    }
    if (!isFile(installer)) {
      return { ok: false, reason: "source_missing", detail: "缺少打包资源：" + installer };
    }
    return { ok: true, mode: "packaged", source, tools, installer };
  }

  const repoRoot = options.repoRoot || path.resolve(__dirname, "..", "..");
  const source = path.join(repoRoot, "cep", PANEL_ID);
  const tools = path.join(repoRoot, "tools");
  const installer = path.join(tools, "install_dreamengine.ps1");
  if (!isFile(path.join(source, "index.html")) || !isFile(path.join(source, "CSXS", "manifest.xml"))) {
    return { ok: false, reason: "source_missing", detail: "缺少面板源目录：" + source };
  }
  if (!isDir(tools) || !isFile(installer)) {
    return { ok: false, reason: "source_missing", detail: "缺少安装脚本：" + installer };
  }
  return { ok: true, mode: "development", source, tools, installer };
}

/** 与安装器 NSIS 调用保持一致：RemoteSigned，不使用 Bypass。 */
function buildArgs(plan, target, options = {}) {
  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "RemoteSigned",
    "-File",
    plan.installer,
    "-Source",
    plan.source,
    "-ToolsSource",
    plan.tools,
    "-Target",
    target,
    "-PanelOnly",
    "-Quiet",
  ];
  if (options.noDebugMode) args.push("-NoDebugMode");
  return args;
}

function tail(text, limit) {
  const value = String(text || "").trim();
  const max = limit || 1200;
  return value.length > max ? value.slice(value.length - max) : value;
}

/**
 * 重装面板。失败时返回 { ok:false, reason, detail }，不抛异常。
 * @param {{extDir: string}} paths
 * @param {object} [options] isPackaged/resourcesPath/repoRoot/execFile/timeoutMs/env/noDebugMode/platform
 */
function reinstallPanel(paths, options = {}) {
  const plan = resolveSources(options);
  if (!plan.ok) return Promise.resolve(plan);
  if (!paths || !paths.extDir) {
    return Promise.resolve({ ok: false, reason: "invalid_target", detail: "扩展目录未配置" });
  }
  const platform = options.platform || process.platform;
  if (platform !== "win32" && !options.execFile) {
    return Promise.resolve({ ok: false, reason: "unsupported_platform" });
  }

  const args = buildArgs(plan, paths.extDir, options);
  const runner = options.execFile || execFile;
  const runOptions = {
    windowsHide: true,
    timeout: options.timeoutMs || DEFAULT_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    encoding: "utf8",
    env: options.env || process.env,
  };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    try {
      runner("powershell.exe", args, runOptions, (error, stdout, stderr) => {
        if (!error) {
          finish({ ok: true, mode: plan.mode, source: plan.source, extDir: paths.extDir });
          return;
        }
        const output = [stderr, stdout].filter(Boolean).join("\n").trim();
        let reason = "installer_failed";
        if (error.killed) reason = "timeout";
        else if (typeof error.code === "string") reason = "spawn_failed";
        finish({
          ok: false,
          reason,
          code: typeof error.code === "number" ? error.code : undefined,
          detail: tail(output) || String((error && error.message) || error),
        });
      });
    } catch (error) {
      finish({
        ok: false,
        reason: "spawn_failed",
        detail: String((error && error.message) || error),
      });
    }
  });
}

module.exports = {
  PANEL_ID,
  resolveSources,
  buildArgs,
  reinstallPanel,
};
