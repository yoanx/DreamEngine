/* ============================================================
 * ae.js —— 定位 After Effects、判断它是否在运行
 *
 * 自动定位来源：
 *   1. Adobe 自己的安装注册表
 *      HKLM\SOFTWARE\Adobe\After Effects\<版本>\InstallPath
 *      每个已安装版本各写各的，不会被后装的版本覆盖，
 *      自定义安装目录（D:/E:/G: 等非默认盘）也能拿到 —— 这是主依据；
 *   2. App Paths 注册项 —— 只有 AfterFX.exe 一个槽位，多版本时会被后装的覆盖，
 *      只当补充线索；
 *   3. 扫描 AE 卸载记录指向的安装目录及各磁盘常见目录。
 *   4. Hub 运行期间见过的 AE 主进程，覆盖无注册信息的自定义目录。
 * ============================================================ */

const fs = require("node:fs");
const path = require("node:path");
const { execFile, execFileSync } = require("node:child_process");
const { isUtf8 } = require("node:buffer");
const execAsync = require("node:util").promisify(execFile);

const APP_PATH_KEYS = [
  "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\AfterFX.exe",
  "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\AfterFX.exe",
  "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\AfterFX.exe",
  "HKCU\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\AfterFX.exe",
];
const ADOBE_AE_KEYS = ["HKLM", "HKCU"].flatMap((hive) => [
  hive + "\\SOFTWARE\\Adobe\\After Effects",
  hive + "\\SOFTWARE\\WOW6432Node\\Adobe\\After Effects",
]);
let registryCache = { at: 0, paths: [] };
const observedPaths = new Set();
let processScan;

function regQuery(args) {
  const raw = execFileSync("reg.exe", args, {
    windowsHide: true,
    timeout: 5000,
    stdio: ["ignore", "pipe", "ignore"],
  });
  // 中文 Windows 下 reg.exe 随控制台代码页输出，不能一律按 UTF-8 解码。
  return isUtf8(raw) ? raw.toString("utf8") : new TextDecoder("gb18030").decode(raw);
}

/** 展开 REG_EXPAND_SZ 风格的值（%ProgramFiles% 之类），REG_SZ 原样返回 */
function expandEnv(value) {
  return String(value).replace(/%([^%]+)%/g, (whole, name) => process.env[name] || whole);
}

/** App Paths 只有一个槽位：装多个 AE 时只留下最后安装的那个 */
function parseAppPaths(output) {
  const paths = [];
  for (const line of String(output || "").split(/\r?\n/)) {
    const match = line.match(/\bREG_(?:EXPAND_)?SZ\s+(.+?)\s*$/i);
    if (!match) continue;
    let candidate = match[1].trim().replace(/,\d+$/, "").replace(/^"|"$/g, "").trim();
    if (!/(?:^|[\\/])AfterFX\.exe$/i.test(candidate)) continue;
    paths.push(expandEnv(candidate));
  }
  return paths;
}

/** App Paths 只有一个槽位：装多个 AE 时只留下最后安装的那个 */
function appPathCandidates() {
  const paths = [];
  for (const key of APP_PATH_KEYS) {
    let output;
    try {
      output = regQuery(["query", key, "/ve"]);
    } catch {
      continue;
    }
    paths.push(...parseAppPaths(output));
  }
  return paths;
}

/**
 * HKLM\SOFTWARE\Adobe\After Effects\<版本>\InstallPath
 * 值通常是 Support Files 目录，也可能是安装根目录或程序路径。
 */
function parseInstallPaths(output) {
  const paths = [];
  for (const line of String(output || "").split(/\r?\n/)) {
    const match = line.match(/^\s*InstallPath\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/i);
    if (!match) continue;
    const dir = expandEnv(match[1].replace(/^"|"$/g, "").replace(/[\\/]+$/, "")).trim();
    if (dir) paths.push(dir);
  }
  return paths;
}

function adobeInstallCandidates(query = regQuery) {
  const candidates = new Set();
  for (const key of ADOBE_AE_KEYS) {
    let output;
    try {
      output = query(["query", key, "/s", "/v", "InstallPath"]);
    } catch {
      continue;
    }
    for (const dir of parseInstallPaths(output)) {
      if (/[\\/]AfterFX\.exe$/i.test(dir)) {
        candidates.add(dir);
      } else {
        candidates.add(path.join(dir, "AfterFX.exe"));
        if (!/[\\/]Support Files$/i.test(dir)) {
          candidates.add(path.join(dir, "Support Files", "AfterFX.exe"));
        }
      }
    }
  }
  return [...candidates];
}

// Adobe 的 AEFT_* 卸载项通常把 InstallLocation 写成多个版本的共同父目录。
function uninstallRoots(query = regQuery) {
  const roots = new Set();
  for (const base of ["HKLM\\SOFTWARE", "HKLM\\SOFTWARE\\WOW6432Node", "HKCU\\SOFTWARE"]) {
    let output;
    try {
      output = query(["query", base + "\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "/s", "/v", "InstallLocation"]);
    } catch {
      continue;
    }
    let isAE = false;
    for (const line of output.split(/\r?\n/)) {
      if (/^HKEY_/i.test(line)) isAE = /\\Uninstall\\AEFT_\d[\d_]*$/i.test(line.trim());
      if (!isAE) continue;
      const value = line.match(/^\s*InstallLocation\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/i);
      if (!value) continue;
      const root = expandEnv(value[1].replace(/^"|"$/g, ""));
      if (path.isAbsolute(root)) roots.add(path.resolve(root));
    }
  }
  return [...roots];
}

function registeredAfterFX() {
  if (Date.now() - registryCache.at < 30000) return registryCache;
  const paths = [...appPathCandidates(), ...adobeInstallCandidates()];
  registryCache = { at: Date.now(), paths: [...new Set(paths)], roots: uninstallRoots() };
  return registryCache;
}

function defaultRoots() {
  const roots = new Set(
    [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramW6432]
      .filter(Boolean),
  );
  for (let code = "C".charCodeAt(0); code <= "Z".charCodeAt(0); code++) {
    const drive = String.fromCharCode(code) + ":\\";
    if (!fs.existsSync(drive)) continue;
    roots.add(path.join(drive, "Program Files"));
    roots.add(path.join(drive, "Program Files (x86)"));
    roots.add(drive);
  }
  return [...roots];
}

function validAfterFX(exe) {
  if (typeof exe !== "string" || !path.isAbsolute(exe) || path.basename(exe).toLowerCase() !== "afterfx.exe") return false;
  try {
    return fs.statSync(exe).isFile();
  } catch {
    return false;
  }
}

function addCandidate(found, exe) {
  if (!validAfterFX(exe)) return;
  exe = path.normalize(exe);
  const supportDir = path.dirname(exe);
  const installDir = path.basename(supportDir).toLowerCase() === "support files"
    ? path.dirname(supportDir) : supportDir;
  const name = path.basename(installDir) || "Adobe After Effects";
  const version = name.match(/20\d{2}/)?.[0] ||
    installDir.match(/(?:After Effects|AE)\s*(20\d{2})\b/i)?.[1] || "";
  found.push({ name, exe, version });
}

// 不为找自定义路径递归扫盘。AE 退出后仍保留路径，便于关闭 AE 后开始渲染。
async function observeRunningAfterFX() {
  try {
    const { stdout } = await execAsync("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command",
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " +
        "Get-Process -Name AfterFX -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }",
    ], { encoding: "utf8", windowsHide: true, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
    for (const line of stdout.split(/\r?\n/)) {
      if (validAfterFX(line.trim())) observedPaths.add(line.trim());
    }
  } catch {
    // 进程已退出或权限不足时，仍可使用注册表、常见目录和手选路径。
  }
}

// 不让 PowerShell 启动阻塞 Electron 主进程。并发快照共享同一次查询。
function refreshRunningPaths() {
  if (!processScan || Date.now() - processScan.at >= 30000) {
    processScan = { at: Date.now(), promise: observeRunningAfterFX() };
  }
  return processScan.promise;
}

/**
 * @param {{roots?: string[], registered?: string[], manual?: string|string[], catalog?: string}} [options]
 * @returns {{name: string, exe: string, version: string}[]} 按版本升序
 */
function findAfterFX(options = {}) {
  const roots = Array.isArray(options.roots) ? options.roots : defaultRoots();
  const registry = Array.isArray(options.registered)
    ? { paths: options.registered, roots: [] }
    : registeredAfterFX();
  const manual = Array.isArray(options.manual)
    ? options.manual
    : options.manual
      ? [options.manual]
      : [];
  const found = [];

  for (const exe of [...manual, options.catalog, ...registry.paths]) addCandidate(found, exe);
  if (!Array.isArray(options.registered)) {
    for (const exe of observedPaths) addCandidate(found, exe);
  }
  for (const root of registry.roots) {
    addCandidate(found, path.join(root, "AfterFX.exe"));
    addCandidate(found, path.join(root, "Support Files", "AfterFX.exe"));
  }

  const searchDirs = new Set();
  for (const root of [...roots, ...registry.roots]) {
    searchDirs.add(root);
    if (path.basename(root).toLowerCase() !== "adobe") searchDirs.add(path.join(root, "Adobe"));
  }
  for (const dir of searchDirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!/^(?:(?:Adobe\s+)?After Effects\b|AE\s*20\d{2}\b)/i.test(entry.name)) continue;
      const exe = path.join(dir, entry.name, "Support Files", "AfterFX.exe");
      addCandidate(found, exe);
    }
  }

  const unique = new Map();
  for (const item of found) unique.set(item.exe.toLowerCase(), item);
  return [...unique.values()].sort(
    (a, b) => Number(a.version) - Number(b.version) || a.name.localeCompare(b.name),
  );
}

/** 手动路径优先，其次沿用有效的扫描版本，最后选择已发现的最新版本。 */
function bestAfterFX(options = {}) {
  const all = options.installed || findAfterFX(options);
  if (!all.length) return "";
  const manual = new Set(
    (Array.isArray(options.manual) ? options.manual : options.manual ? [options.manual] : [])
      .map((exe) => path.resolve(String(exe || "")).toLowerCase()),
  );
  const manualHit = all.find((item) => manual.has(path.resolve(item.exe).toLowerCase()));
  const catalogHit = options.catalog && all.find((item) =>
    item.exe.toLowerCase() === path.normalize(options.catalog).toLowerCase());
  return (manualHit || catalogHit || all[all.length - 1]).exe;
}

/**
 * AE 是否正在运行。
 * 渲染要求「用户先关闭 AE」，Hub 靠它决定按钮是提示还是直接开跑。
 */
function isAERunning() {
  try {
    const out = execFileSync(
      "tasklist",
      ["/FI", "IMAGENAME eq AfterFX.exe", "/NH"],
      { encoding: "utf8", windowsHide: true, timeout: 5000 },
    );
    return /AfterFX\.exe/i.test(out);
  } catch {
    return false;
  }
}

module.exports = {
  findAfterFX,
  bestAfterFX,
  validAfterFX,
  refreshRunningPaths,
  isAERunning,
  __internals: { parseInstallPaths, adobeInstallCandidates, parseAppPaths, appPathCandidates, uninstallRoots },
};
