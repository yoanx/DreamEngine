const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const HUB = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(HUB, relative), "utf8");

test("设置页提供手动选择 AfterFX.exe 的入口", () => {
  const html = read("renderer/index.html");
  const app = read("renderer/app.js");
  const preload = read("preload.js");
  const main = read("main.js");

  assert.match(html, /id="setAeExe"/);
  assert.match(html, /id="btnChooseAeExe"/);
  assert.match(html, /id="btnClearAeExe"/);
  assert.match(app, /function chooseAeExe/);
  assert.match(app, /function clearAeExe/);
  assert.match(app, /btnChooseAeExe/);
  assert.match(app, /btnClearAeExe/);
  assert.match(preload, /chooseAeExe:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ae:choose"\)/);
  assert.match(preload, /clearAeExe:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ae:clear"\)/);
  assert.match(main, /ae:choose/);
  assert.match(main, /ae:clear/);
  assert.match(main, /uiPrefs\.setAeExe/);
  assert.match(main, /uiPrefs\.clearAeExe/);
  assert.match(main, /manualExe/);
});
