const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Windows PowerShell 安装脚本使用 UTF-8 BOM", () => {
  const file = path.resolve(__dirname, "..", "..", "tools", "install_dreamengine.ps1");
  const bytes = fs.readFileSync(file);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});
