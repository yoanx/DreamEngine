/* ============================================================
 * ui_prefs.js —— Hub 与 AE 面板共用界面偏好（安装器 / Hub 写，面板读）
 *
 * 面板自己没有设置页：语言这类跨端一致的偏好在安装器或 Hub 里改，
 * 写到 <文档>/DreamEngine/ui_prefs.json，面板启动时读一次。
 * ============================================================ */

const fs = require("node:fs");
const path = require("node:path");

const LANGS = ["zh", "en"];
const THEMES = ["dark", "light"];
const CARD_STYLES = ["below", "overlay"];

function emptyDoc() {
  return { version: 1, panelLang: "zh", theme: "dark", cardStyle: "below", panelNav: "orbit", aeExe: "" };
}

function read(paths) {
  let raw;
  try {
    raw = fs.readFileSync(paths.uiPrefs, "utf8");
  } catch {
    return emptyDoc();
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    return emptyDoc();
  }
  const lang = String((doc && doc.panelLang) || "");
  const theme = String((doc && doc.theme) || "");
  const cardStyle = String((doc && doc.cardStyle) || "");
  return {
    version: 1,
    panelLang: LANGS.includes(lang) ? lang : "zh",
    theme: THEMES.includes(theme) ? theme : "dark",
    cardStyle: CARD_STYLES.includes(cardStyle) ? cardStyle : "below",
    panelNav: doc && doc.panelNav === "classic" ? "classic" : "orbit",
    aeExe: String((doc && doc.aeExe) || "").trim(),
  };
}

function write(paths, doc) {
  fs.mkdirSync(path.dirname(paths.uiPrefs), { recursive: true });
  fs.writeFileSync(paths.uiPrefs, JSON.stringify(doc, null, 2) + "\n", "utf8");
  return doc;
}

function setPanelLang(paths, lang) {
  const value = String(lang || "");
  if (!LANGS.includes(value)) return { ok: false, reason: "invalid_lang", doc: read(paths) };
  const doc = read(paths);
  doc.panelLang = value;
  write(paths, doc);
  return { ok: true, doc };
}

function setTheme(paths, theme) {
  const value = String(theme || "");
  if (!THEMES.includes(value)) return { ok: false, reason: "invalid_theme", doc: read(paths) };
  const doc = read(paths);
  doc.theme = value;
  write(paths, doc);
  return { ok: true, doc };
}

function setCardStyle(paths, cardStyle) {
  const value = String(cardStyle || "");
  if (!CARD_STYLES.includes(value)) {
    return { ok: false, reason: "invalid_card_style", doc: read(paths) };
  }
  const doc = read(paths);
  doc.cardStyle = value;
  write(paths, doc);
  return { ok: true, doc };
}

function setPanelNav(paths, layout) {
  const doc = read(paths);
  if (layout !== "orbit" && layout !== "classic") return { ok: false, reason: "invalid_panel_nav", doc };
  doc.panelNav = layout;
  write(paths, doc);
  return { ok: true, doc };
}

function setAeExe(paths, exe) {
  const value = String(exe || "").trim();
  if (!value || !path.isAbsolute(value) || path.basename(value).toLowerCase() !== "afterfx.exe") {
    return { ok: false, reason: "invalid_ae_exe", doc: read(paths) };
  }
  const resolved = path.resolve(value);
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    return { ok: false, reason: "not_found", doc: read(paths) };
  }
  if (!stat.isFile()) return { ok: false, reason: "invalid_ae_exe", doc: read(paths) };
  const doc = read(paths);
  doc.aeExe = resolved;
  write(paths, doc);
  return { ok: true, doc };
}

function clearAeExe(paths) {
  const doc = read(paths);
  doc.aeExe = "";
  write(paths, doc);
  return { ok: true, doc };
}

module.exports = {
  LANGS,
  THEMES,
  CARD_STYLES,
  read,
  write,
  setPanelLang,
  setTheme,
  setCardStyle,
  setPanelNav,
  setAeExe,
  clearAeExe,
};
