const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const panelReinstall = require("../core/panel_reinstall");
const { createPaths } = require("../core/paths");

const HUB = path.resolve(__dirname, "..");
const REPO = path.resolve(HUB, "..");

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function read(file) {
  return fs.readFileSync(file, "utf8");
}

function makeFakeRepo(root, options = {}) {
  const repo = path.join(root, "repo");
  const source = path.join(repo, "cep", "com.dreamengine.panel");
  const tools = path.join(repo, "tools");
  write(path.join(source, "index.html"), options.indexHtml || "<html>new panel</html>");
  write(
    path.join(source, "CSXS", "manifest.xml"),
    '<ExtensionManifest ExtensionBundleVersion="9.9.9"></ExtensionManifest>',
  );
  if (options.names) write(path.join(source, "data", "names.json"), options.names);
  write(path.join(tools, "install_dreamengine.ps1"), "Write-Host fake");
  write(path.join(tools, "fake_tool.ps1"), options.tool || "tool-new");
  return { repo, source, tools };
}

function makeFakeResources(root) {
  const resources = path.join(root, "resources");
  write(path.join(resources, "panel", "extension", "index.html"), "<html>packaged panel</html>");
  write(path.join(resources, "tools", "fake_tool.ps1"), "tool");
  write(path.join(resources, "installer", "install_dreamengine.ps1"), "Write-Host fake");
  return resources;
}

test("resolveSources 开发模式指向仓库 cep 目录与 tools 目录", () => {
  const root = tempDir("de-panel-reinstall-dev-");
  try {
    const { repo, source, tools } = makeFakeRepo(root);
    const plan = panelReinstall.resolveSources({ isPackaged: false, repoRoot: repo });
    assert.equal(plan.ok, true);
    assert.equal(plan.mode, "development");
    assert.equal(plan.source, source);
    assert.equal(plan.tools, tools);
    assert.equal(plan.installer, path.join(tools, "install_dreamengine.ps1"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("resolveSources 打包模式使用 Hub 自带 resources 下的 panel/tools/installer", () => {
  const root = tempDir("de-panel-reinstall-packaged-");
  try {
    const resources = makeFakeResources(root);
    const plan = panelReinstall.resolveSources({ isPackaged: true, resourcesPath: resources });
    assert.equal(plan.ok, true);
    assert.equal(plan.mode, "packaged");
    assert.equal(plan.source, path.join(resources, "panel"));
    assert.equal(plan.tools, path.join(resources, "tools"));
    assert.equal(plan.installer, path.join(resources, "installer", "install_dreamengine.ps1"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("resolveSources 缺少资源时返回 source_missing 而不是崩溃", () => {
  const root = tempDir("de-panel-reinstall-missing-");
  try {
    const packaged = panelReinstall.resolveSources({
      isPackaged: true,
      resourcesPath: path.join(root, "nope"),
    });
    assert.equal(packaged.ok, false);
    assert.equal(packaged.reason, "source_missing");
    assert.match(packaged.detail, /panel/);

    const dev = panelReinstall.resolveSources({
      isPackaged: false,
      repoRoot: path.join(root, "nope"),
    });
    assert.equal(dev.ok, false);
    assert.equal(dev.reason, "source_missing");
    assert.match(dev.detail, /com\.dreamengine\.panel/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("reinstallPanel 通过 RemoteSigned 调安装器 -PanelOnly，不暴露 Bypass 或额外路径参数", async () => {
  const root = tempDir("de-panel-reinstall-args-");
  try {
    const { repo, source, tools } = makeFakeRepo(root);
    const calls = [];
    const fakeExec = (command, args, options, callback) => {
      calls.push({ command, args, options });
      callback(null, "", "");
    };
    const paths = { extDir: path.join(root, "ext") };

    const result = await panelReinstall.reinstallPanel(paths, {
      isPackaged: false,
      repoRoot: repo,
      execFile: fakeExec,
      platform: "win32",
    });

    assert.equal(result.ok, true);
    assert.equal(result.mode, "development");
    assert.equal(result.extDir, paths.extDir);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, "powershell.exe");
    const args = calls[0].args;
    assert.equal(args[0], "-NoProfile");
    assert.equal(args[1], "-ExecutionPolicy");
    assert.equal(args[2], "RemoteSigned");
    assert.equal(args.includes("Bypass"), false);
    assert.equal(args[args.indexOf("-File") + 1], path.join(tools, "install_dreamengine.ps1"));
    assert.equal(args[args.indexOf("-Source") + 1], source);
    assert.equal(args[args.indexOf("-ToolsSource") + 1], tools);
    assert.equal(args[args.indexOf("-Target") + 1], paths.extDir);
    assert.ok(args.includes("-PanelOnly"));
    assert.ok(args.includes("-Quiet"));
    assert.equal(args.includes("-Fresh"), false);
    assert.equal(args.includes("-UpdateL1"), false);
    assert.equal(args.includes("-NoDebugMode"), false);
    assert.equal(calls[0].options.windowsHide, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("reinstallPanel 把安装器失败与启动失败整理为可展示的原因", async () => {
  const root = tempDir("de-panel-reinstall-fail-");
  try {
    const { repo } = makeFakeRepo(root);
    const paths = { extDir: path.join(root, "ext") };

    const failed = await panelReinstall.reinstallPanel(paths, {
      isPackaged: false,
      repoRoot: repo,
      platform: "win32",
      execFile: (_command, _args, _options, callback) => {
        callback(Object.assign(new Error("exit 1"), { code: 1 }), "", "[错误] 无法覆盖：文件被占用");
      },
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, "installer_failed");
    assert.equal(failed.code, 1);
    assert.match(failed.detail, /文件被占用/);

    const spawnFailed = await panelReinstall.reinstallPanel(paths, {
      isPackaged: false,
      repoRoot: repo,
      platform: "win32",
      execFile: (_command, _args, _options, callback) => {
        callback(Object.assign(new Error("not found"), { code: "ENOENT" }), "", "");
      },
    });
    assert.equal(spawnFailed.ok, false);
    assert.equal(spawnFailed.reason, "spawn_failed");
    assert.match(spawnFailed.detail, /not found/);

    const timedOut = await panelReinstall.reinstallPanel(paths, {
      isPackaged: false,
      repoRoot: repo,
      platform: "win32",
      execFile: (_command, _args, _options, callback) => {
        callback(Object.assign(new Error("killed"), { killed: true, code: null }), "", "");
      },
    });
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.reason, "timeout");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("reinstallPanel 真正运行安装脚本：覆盖面板与 tools，保留 data 用户数据和 Documents 用户库", {
  skip: process.platform !== "win32",
}, async () => {
  const root = tempDir("de-panel-reinstall-e2e-");
  try {
    const { repo } = makeFakeRepo(root, {
      indexHtml: "<html>new panel</html>",
      names: '{"source":true}',
      tool: "tool-new",
    });
    fs.copyFileSync(
      path.join(REPO, "tools", "install_dreamengine.ps1"),
      path.join(repo, "tools", "install_dreamengine.ps1"),
    );

    const paths = createPaths({
      docsDir: path.join(root, "docs"),
      appData: path.join(root, "appdata"),
    });
    const target = paths.extDir;

    write(path.join(target, "index.html"), "broken panel");
    write(path.join(target, "js", "app.js"), "old code");
    write(path.join(target, "data", "names.json"), '{"old":true}');
    write(path.join(target, "data", "manifest.json"), "user-manifest");
    write(path.join(target, "data", "previews.tsv"), "user-previews");
    write(path.join(target, "data", "plugin_manifest.json"), "user-plugin");
    write(path.join(target, "data", "preset_manifest.json"), "user-preset");
    write(path.join(target, "data", "preset_plugin_manifest.json"), "user-preset-plugin");
    write(path.join(target, "data", "thumbs", "foo.webp"), "user-thumb");
    write(path.join(target, "data", "previews", "effects", "bar.webp"), "user-preview");
    write(path.join(target, "data", "custom_user.json"), '{"keep":true}');
    write(path.join(target, "tools", "fake_tool.ps1"), "tool-old");

    const env = {
      ...process.env,
      LOCALAPPDATA: path.join(root, "localappdata"),
      TEMP: path.join(root, "temp"),
      TMP: path.join(root, "temp"),
    };
    fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });
    fs.mkdirSync(env.TEMP, { recursive: true });

    const result = await panelReinstall.reinstallPanel(paths, {
      isPackaged: false,
      repoRoot: repo,
      noDebugMode: true,
      env,
    });

    assert.equal(result.ok, true, result.detail || "");
    assert.equal(read(path.join(target, "index.html")), "<html>new panel</html>");
    assert.equal(read(path.join(target, "tools", "fake_tool.ps1")), "tool-new");
    assert.equal(read(path.join(target, "data", "names.json")), '{"source":true}');

    // 用户数据与运行时索引原样保留
    assert.equal(read(path.join(target, "data", "manifest.json")), "user-manifest");
    assert.equal(read(path.join(target, "data", "previews.tsv")), "user-previews");
    assert.equal(read(path.join(target, "data", "plugin_manifest.json")), "user-plugin");
    assert.equal(read(path.join(target, "data", "preset_manifest.json")), "user-preset");
    assert.equal(read(path.join(target, "data", "preset_plugin_manifest.json")), "user-preset-plugin");
    assert.equal(read(path.join(target, "data", "thumbs", "foo.webp")), "user-thumb");
    assert.equal(read(path.join(target, "data", "previews", "effects", "bar.webp")), "user-preview");
    assert.equal(read(path.join(target, "data", "custom_user.json")), '{"keep":true}');

    // 仅重装面板不创建/改动 Documents\DreamEngine 用户库
    assert.equal(fs.existsSync(paths.userRoot), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("设置页提供重装 AE 面板入口，按确认→禁用→结果反馈流程走 preload 白名单 IPC", () => {
  const html = read(path.join(HUB, "renderer", "index.html"));
  const app = read(path.join(HUB, "renderer", "app.js"));
  const preload = read(path.join(HUB, "preload.js"));
  const main = read(path.join(HUB, "main.js"));
  const i18n = read(path.join(HUB, "renderer", "i18n.js"));

  assert.match(html, /id="setPanelReinstallStatus"/);
  assert.match(html, /id="btnReinstallPanel"/);
  assert.match(html, /id="panelReinstallDialog"/);
  assert.match(html, /id="panelReinstallCancel"/);
  assert.match(html, /id="panelReinstallConfirm"/);
  assert.match(html, /覆盖 CEP 扩展目录中的面板程序和工具/);
  assert.match(html, /预设、预览和索引等用户数据会保留/);

  assert.match(app, /function openPanelReinstallDialog/);
  assert.match(app, /function closePanelReinstallDialog/);
  assert.match(app, /function panelReinstallFailureText/);
  assert.match(app, /async function confirmPanelReinstall/);
  assert.match(app, /btnReinstallPanel"\)\.addEventListener\("click", openPanelReinstallDialog\)/);
  assert.match(app, /panelReinstallConfirm"\)\.addEventListener\("click", confirmPanelReinstall\)/);
  assert.match(app, /window\.hub\.reinstallPanel\(\)/);
  assert.match(app, /button\.disabled = true/);
  assert.match(app, /正在重装 AE 面板…/);
  assert.match(app, /面板已重装/);
  assert.match(app, /setPanelReinstallStatus\(message, true\)/);
  assert.match(app, /catch \(error\)[\s\S]*重装失败：/);
  assert.match(app, /finally \{[\s\S]*state\.panelReinstalling = false;[\s\S]*button\.disabled = false;/);

  assert.match(preload, /reinstallPanel:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("panel:reinstall"\)/);
  assert.match(main, /ipcMain\.handle\("panel:reinstall"/);
  assert.match(main, /panelReinstall\.reinstallPanel\(paths/);
  assert.match(main, /panelReinstallRunning/);
  assert.match(main, /invalidateSnapshotCache\(\)/);
  assert.match(main, /install\.status\(paths\)/);

  // i18n：中英文都有入口与反馈文案
  for (const key of [
    "AE 面板",
    "重装状态",
    "尚未重装",
    "重装 AE 面板",
    "重装",
    "正在重装 AE 面板…",
    "面板已重装",
  ]) {
    assert.ok(i18n.includes(`"${key}`), `i18n 缺少 ${key}`);
  }
  assert.match(i18n, /\[\/\^重装失败：\(\.\+\)\$\/, "Reinstall failed: \$1"\]/);
});
