const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const install = require("../core/install");
const { createPaths } = require("../core/paths");

function makePaths() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-install-status-"));
  const paths = createPaths({
    docsDir: path.join(root, "docs"),
    appData: path.join(root, "appdata"),
  });
  fs.mkdirSync(path.join(paths.extDir, "CSXS"), { recursive: true });
  fs.writeFileSync(path.join(paths.extDir, "index.html"), "<html></html>", "utf8");
  fs.writeFileSync(
    paths.manifestXml,
    '<ExtensionManifest ExtensionBundleVersion="0.3.4"></ExtensionManifest>',
    "utf8",
  );
  return { root, paths };
}

test("install.status 读取安装时生成的 AE 脚本权限报告", () => {
  const { root, paths } = makePaths();
  try {
    fs.mkdirSync(paths.userRoot, { recursive: true });
    fs.writeFileSync(
      paths.aeScriptPermission,
      JSON.stringify({
        schemaVersion: 1,
        status: "disabled",
        items: [{ version: "23.0", enabled: false, value: "0" }],
      }),
      "utf8",
    );
    const result = install.status(paths);
    assert.equal(result.installed, true);
    assert.equal(result.version, "0.3.4");
    assert.equal(result.aeScriptPermission.status, "disabled");
    assert.equal(result.aeScriptPermission.items[0].version, "23.0");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("install.status 对缺失或损坏的权限报告返回 null", () => {
  const { root, paths } = makePaths();
  try {
    assert.equal(install.status(paths).aeScriptPermission, null);
    fs.mkdirSync(paths.userRoot, { recursive: true });
    fs.writeFileSync(paths.aeScriptPermission, "{broken", "utf8");
    assert.equal(install.status(paths).aeScriptPermission, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
