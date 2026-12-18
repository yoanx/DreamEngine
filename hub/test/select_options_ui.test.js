const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "renderer", "index.html"), "utf8");
const style = fs.readFileSync(path.join(root, "renderer", "style.css"), "utf8");
const redesign = fs.readFileSync(path.join(root, "renderer", "redesign.css"), "utf8");

function themeVars(block) {
  const vars = {};
  for (const m of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}

function contrast(hexA, hexB) {
  const lum = (hex) => {
    const [r, g, b] = hex.replace("#", "").match(/../g).map((h) => {
      const v = parseInt(h, 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [lum(hexA), lum(hexB)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

const darkBlock = /:root\s*\{([^}]*)\}/.exec(style)[1];
const lightBlock = /:root\[data-theme="light"\]\s*\{([^}]*)\}/.exec(style)[1];
const dark = themeVars(darkBlock);
const light = { ...dark, ...themeVars(lightBlock) };

test("Hub 全部原生下拉都走统一的 option 配色，深浅主题均显式声明 color-scheme", () => {
  const selects = [...html.matchAll(/<select\b[^>]*id="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(selects.length >= 10, "应覆盖设置页与渲染页的全部下拉");
  for (const id of ["setPanelLang", "setTheme", "setCardStyle"]) {
    assert.ok(selects.includes(id), `缺少设置页下拉 ${id}`);
  }
  assert.match(redesign, /select\s*\{\s*color-scheme:\s*dark;\s*\}/);
  assert.match(redesign, /:root\[data-theme="light"\]\s+select\s*\{\s*color-scheme:\s*light;\s*\}/);
  assert.match(redesign, /select option,\s*select optgroup\s*\{[^}]*background-color:\s*var\(--surface\)[^}]*color:\s*var\(--text\)/s);
  assert.match(redesign, /select option:checked\s*\{[^}]*background-color:\s*var\(--accent\)[^}]*color:\s*#101214/s);
  assert.match(redesign, /:root\[data-theme="light"\]\s+select option:checked\s*\{[^}]*background-color:\s*var\(--accent\)[^}]*color:\s*#111111/s);
  assert.match(redesign, /select option:disabled\s*\{[^}]*color:\s*var\(--faint\)/s);
  assert.doesNotMatch(html, /<option[^>]*style="/, "下拉项不应内联写死颜色");
});

test("下拉选项与选中高亮在深浅主题下对比度达标（WCAG AA >= 4.5）", () => {
  for (const [name, vars, checkedText] of [["dark", dark, "#101214"], ["light", light, "#111111"]]) {
    const normal = contrast(vars.surface, vars.text);
    const selected = contrast(vars.accent, checkedText);
    assert.ok(normal >= 4.5, `${name} 选项文字对比度不足: ${normal.toFixed(2)}`);
    assert.ok(selected >= 4.5, `${name} 选中项对比度不足: ${selected.toFixed(2)}`);
  }
});
