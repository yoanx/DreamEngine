const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const HUB = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(HUB, relative), "utf8");

test("状态栏和渲染默认值使用同一选择，不受旧版索引和安装顺序影响", async () => {
  const first = { version: "2021", exe: "D:/AE2021/Support Files/AfterFX.exe" };
  const chosen = { version: "2026", exe: "E:/创作工具/AE2026/Support Files/AfterFX.exe" };
  const snap = { ae: { installed: [first, chosen], exe: chosen.exe }, catalogMeta: { aeExe: first.exe } };
  const badge = {};
  const ctx = vm.createContext({
    window: { hub: { snapshot: async () => snap } }, state: {}, $: () => badge, fillSettings() {},
  });
  const app = read("renderer/app.js");
  const flow = read("renderer/flow.js");
  vm.runInContext(app.slice(app.indexOf("async function refreshAeState("), app.indexOf("function closeRenderLog(")), ctx);
  vm.runInContext(flow.slice(flow.indexOf("function defaultAeExe("), flow.indexOf("function aeYearForExe(")), ctx);
  await ctx.refreshAeState();
  assert.equal(badge.textContent, "After Effects 2026");
  assert.equal(ctx.defaultAeExe(), chosen.exe);
  snap.ae = { installed: [], exe: "" };
  await ctx.refreshAeState();
  assert.equal(badge.textContent, "未检测到 After Effects");
  assert.equal(ctx.defaultAeExe(), "");
});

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
  assert.match(main, /installationState\(uiPrefs\.read\(paths\)/);
  for (const event of ["ae:default", "ae:remove", "ae:rescan"]) {
    assert.ok(main.includes('ipcMain.handle("' + event + '"'));
    assert.ok(preload.includes('ipcRenderer.invoke("' + event + '"'));
  }
});

test("同年份的两个渲染选项可按路径区分，插件目录按实际选择的路径校验", async () => {
  const a = "D:/custom/AE2026/Support Files/AfterFX.exe";
  const b = "E:/other/AE2026/Support Files/AfterFX.exe";
  const installed = [a, b].map(exe => ({ exe, version: "2026", name: "AE2026" }));
  const calls = [];
  let indexed = a;
  const ctx = vm.createContext({
    state: { snapshot: { ae: { installed, exe: a } } },
    flow: { kind: "effect" }, pathKey: (p) => p.toLowerCase(),
    readConfirmConfig: () => ({ ae: b }), aeGuardEnabled: () => false,
    setText() {}, setTimeout(cb) { cb(); },
    window: { hub: {
      pluginEffectsMeta: async () => ({ ok: true, aeMajor: 2026, aeExe: indexed }),
      scanPluginEffects: async ({ ae }) => { calls.push(ae); indexed = ae; return { ok: true }; },
      pluginEffectsSnapshot: async () => ({ phase: "done" }),
    } },
  });
  const flow = read("renderer/flow.js");
  vm.runInContext(flow.slice(flow.indexOf("function aeOptions("), flow.indexOf("async function fillBackgroundSelect(")), ctx);
  assert.equal(new Set(ctx.aeOptions().map(row => row.label)).size, 2);
  assert.equal(await ctx.ensureEffectCatalogForSelectedAe(), true);
  assert.equal(await ctx.ensureEffectCatalogForSelectedAe(), true);
  assert.deepEqual(calls, [b]);
  assert.equal(ctx.defaultAeExe(), a);
});
