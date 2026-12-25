/* ============================================================
 * app.js —— 渲染进程逻辑
 *
 * 只用 window.hub（preload 暴露的白名单），不碰 Node。
 * 换壳（Tauri 等）时只需要替换 preload 那一层。
 * ============================================================ */

const $ = (id) => document.getElementById(id);
const RENDER_AE_KEY = "dreamengine.renderAePath.v1";
const PRESET_SIDEBAR_WIDTH_KEY = "dreamengine.hub.presetSidebarWidth.v1";
const PRESET_SIDEBAR_COLLAPSED_KEY = "dreamengine.hub.presetSidebarCollapsed.v1";
const EFFECT_SIDEBAR_WIDTH_KEY = "dreamengine.hub.effectSidebarWidth.v1";
const EFFECT_SIDEBAR_COLLAPSED_KEY = "dreamengine.hub.effectSidebarCollapsed.v1";
const EFFECT_GROUP_COLLAPSED_KEY = "dreamengine.hub.effectGroupCollapsed.v1";
const SIDEBAR_MIN = 150;
const SIDEBAR_MAX = 420;

const state = {
  snapshot: null,
  presets: [],
  query: "",
  presetRenderFilter: "all",
  view: "presets",
  renderMode: "preset",
  logKind: "preset",
  pluginCatalog: null,
  pluginCatalogScanning: false,
  pluginEffectSelection: new Map(),
  effectPicker: { query: "", plugin: "", hideRendered: true, force: false },
  effects: [],
  effectData: null,
  effectQuery: "",
  effectRenderFilter: "all",
  effectCategory: "all",
  effectFavorites: new Set(),
  effectSelection: new Map(),
  effectGroupCollapsed: {},
  effectHoverStop: null,
  presetSelection: new Map(),
  presetMarquee: null,
  presetMarqueeHold: null,
  presetMarqueeClickGuard: "",
  presetHoverStop: null,
  presetDeletePath: "",
  presetDeletePaths: [],
  presetDeleteName: "",
  presetRenamePath: "",
  presetOrganizer: { categories: [], assignments: {}, favorites: {} },
  presetCatalog: null,
  presetFolders: [],
  presetSyncing: false,
  presetCategory: "all",
  /* 用户预设文件夹树的展开状态：path -> true 表示已收起 */
  presetFolderCollapsed: {},
  categoryEditorMode: "create",
  categoryEditingId: "",
  panelReinstalling: false,
};

/* ---------- 工具 ---------- */

function toFileUrl(p) {
  if (!p) return "";
  const s = String(p).replace(/\\/g, "/");
  return "file:///" + encodeURI(s).replace(/#/g, "%23");
}

function previewUrl(item, value) {
  const url = toFileUrl(value);
  if (!url) return "";
  const version = String((item && item.updatedAt) || "").trim();
  return version ? url + "?v=" + encodeURIComponent(version) : url;
}

function formatSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function setStatus(text, isError) {
  const el = $("statusText");
  el.textContent = window.AEV_HubI18n ? window.AEV_HubI18n.t(text) : text;
  el.style.color = isError ? "var(--danger)" : "";
}

function pathKey(value) {
  return String(value || "").replace(/\\/g, "/").toLowerCase();
}

/* ---------- 分类栏：拖动宽度 / 收起展开（预设库、效果库共用） ---------- */

function createSidebarController(config) {
  const ids = config || {};
  let width = 200;
  let collapsed = false;

  function clampWidth(value) {
    const number = Number(value) || 200;
    return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(number)));
  }

  function readPrefs() {
    try {
      const storedWidth = parseInt(localStorage.getItem(ids.widthKey), 10);
      if (storedWidth) width = clampWidth(storedWidth);
      collapsed = localStorage.getItem(ids.collapsedKey) === "1";
    } catch {
      /* localStorage 不可用时使用默认值 */
    }
  }

  function apply() {
    const layout = $(ids.layoutId);
    const sidebar = $(ids.sidebarId);
    const handle = $(ids.resizerId);
    const expand = $(ids.expandId);
    if (!layout || !sidebar || !handle || !expand) return;
    layout.classList.toggle("sidebar-collapsed", collapsed);
    sidebar.style.width = collapsed ? "0px" : width + "px";
    handle.setAttribute("aria-valuenow", collapsed ? "0" : String(width));
    handle.tabIndex = collapsed ? -1 : 0;
    expand.hidden = !collapsed;
  }

  function persist() {
    try {
      localStorage.setItem(ids.widthKey, String(width));
      localStorage.setItem(ids.collapsedKey, collapsed ? "1" : "0");
    } catch {
      /* 持久化失败不影响本次使用 */
    }
  }

  function setCollapsed(next) {
    collapsed = !!next;
    apply();
    persist();
  }

  function init() {
    readPrefs();
    apply();

    const handle = $(ids.resizerId);
    const collapse = $(ids.collapseId);
    const expand = $(ids.expandId);
    if (collapse) collapse.addEventListener("click", () => setCollapsed(true));
    if (expand) expand.addEventListener("click", () => setCollapsed(false));
    if (!handle) return;

    let drag = null;
    const finishDrag = () => {
      if (!drag) return;
      drag = null;
      document.body.classList.remove("sidebar-resizing");
      persist();
    };
    handle.addEventListener("pointerdown", (event) => {
      if (collapsed || (event.button !== undefined && event.button !== 0)) return;
      drag = { startX: event.clientX, startWidth: width };
      document.body.classList.add("sidebar-resizing");
      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        /* 某些环境不支持 pointer capture */
      }
      event.preventDefault();
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag) return;
      width = clampWidth(drag.startWidth + (event.clientX - drag.startX));
      apply();
    });
    handle.addEventListener("pointerup", finishDrag);
    handle.addEventListener("pointercancel", finishDrag);
    handle.addEventListener("lostpointercapture", finishDrag);
    handle.addEventListener("dblclick", () => setCollapsed(!collapsed));
    handle.addEventListener("keydown", (event) => {
      if (collapsed) return;
      const step = event.shiftKey ? 32 : 8;
      if (event.key === "ArrowLeft") {
        width = clampWidth(width - step);
      } else if (event.key === "ArrowRight") {
        width = clampWidth(width + step);
      } else if (event.key === "Home") {
        width = SIDEBAR_MIN;
      } else if (event.key === "End") {
        width = SIDEBAR_MAX;
      } else if (event.key === "Enter" || event.key === " ") {
        setCollapsed(true);
        return;
      } else {
        return;
      }
      event.preventDefault();
      apply();
      persist();
    });
  }

  return { init, apply, setCollapsed };
}

/* 预设库沿用原来的 localStorage 键，效果库用自己的一组键 */
const presetSidebar = createSidebarController({
  layoutId: "presetLayout",
  sidebarId: "presetSidebar",
  resizerId: "presetSidebarResizer",
  collapseId: "btnCollapseSidebar",
  expandId: "btnExpandSidebar",
  widthKey: PRESET_SIDEBAR_WIDTH_KEY,
  collapsedKey: PRESET_SIDEBAR_COLLAPSED_KEY,
});

const effectSidebar = createSidebarController({
  layoutId: "effectLayout",
  sidebarId: "effectSidebar",
  resizerId: "effectSidebarResizer",
  collapseId: "btnEffectCollapseSidebar",
  expandId: "btnEffectExpandSidebar",
  widthKey: EFFECT_SIDEBAR_WIDTH_KEY,
  collapsedKey: EFFECT_SIDEBAR_COLLAPSED_KEY,
});

/* 预设渲染、插件效果渲染、插件目录扫描共用同一套 AE 独占资源。
   渲染进程已不再接收 render:state 推送，真正的运行状态在流程内部轮询，
   所以忙碌判断以 PreviewFlow.isBusy() 为准（含渲染与属性获取）。 */
function anyJobBusy() {
  if (window.PreviewFlow && typeof window.PreviewFlow.isBusy === "function") {
    return !!window.PreviewFlow.isBusy() || state.pluginCatalogScanning;
  }
  return state.pluginCatalogScanning;
}

function hubHas(name) {
  return !!(window.hub && typeof window.hub[name] === "function");
}

/* ---------- 资源详情面板 ---------- */

let inspectorKind = "";
let inspectorItem = null;
let inspectorPreviewTimer = null;

function stopInspectorPreview() {
  if (!inspectorPreviewTimer) return;
  clearInterval(inspectorPreviewTimer);
  inspectorPreviewTimer = null;
}

function inspectorPreview(kind, item) {
  if (!item) return "";
  if (item.webpSrc) return item.webpSrc;
  if (item.stillSrc) return item.stillSrc;
  if (item.thumb) return item.thumb;
  if (item.framePattern) return String(item.framePattern).replace("%04d", "0000");
  return "";
}

function startInspectorFramePreview(item, image) {
  if (!item || item.webpSrc || !item.framePattern || Number(item.frames) <= 1) return;
  const count = Math.max(1, Number(item.frames) || 1);
  const fps = Math.max(1, Number(item.fps) || 6);
  const delay = Math.max(40, Math.round(1000 / fps));
  const frames = [];
  for (let index = 0; index < count; index += 1) {
    const url = frameUrl(item, index);
    frames.push(url);
    const preload = new Image();
    preload.src = url;
  }
  let index = 0;
  inspectorPreviewTimer = setInterval(() => {
    index = (index + 1) % frames.length;
    image.src = frames[index];
  }, delay);
}

function showInspector(kind, item) {
  if (!item) return;
  inspectorKind = kind;
  inspectorItem = item;
  const panel = $("libraryInspector");
  if (!panel) return;
  panel.hidden = false;
  document.querySelector(".workspace").classList.add("has-inspector");

  stopInspectorPreview();
  const preview = inspectorPreview(kind, item);
  const image = $("inspectorImage");
  const empty = $("inspectorEmpty");
  if (preview) {
    image.src = previewUrl(item, preview);
    image.hidden = false;
    if (empty) empty.hidden = true;
    startInspectorFramePreview(item, image);
  } else {
    image.removeAttribute("src");
    image.hidden = true;
    if (empty) empty.hidden = false;
  }

  const name = kind === "preset" ? item.name : effectDisplayName(item);
  $("inspectorTitle").textContent = name;
  $("inspectorSub").textContent =
    kind === "preset"
      ? (item.external ? (item.source || "AE 外部预设") : (localPresetFolder(item) || "未分类"))
      : [item.plugin, effectCategoryLabel(item)].filter(Boolean).join(" · ");
  $("inspectorStatus").textContent =
    kind === "preset"
      ? (item.stale ? "预览过期，待重渲" : item.rendered ? "已渲染" : "待渲染")
      : effectStatusLabel(item);
  $("inspectorFormat").textContent = String(item.format || (preview ? "WebP" : "—"));
  $("inspectorSize").textContent = kind === "preset" && item.size ? formatSize(item.size) : "—";
  $("inspectorDetail").textContent =
    Number(item.frames) > 1 ? `${item.frames} 帧 · ${Number(item.fps) || 24} fps` : "单帧预览";

  const primary = $("inspectorPrimary");
  primary.textContent = "渲染预览";
  primary.disabled = kind === "effect" && !item.renderable;

  const secondary = $("inspectorSecondary");
  if (kind === "preset") {
    secondary.hidden = false;
    secondary.textContent = "上传预览";
  } else if (item.source === "plugin" || item.manual) {
    secondary.hidden = false;
    secondary.textContent = "手动调参";
  } else {
    secondary.hidden = true;
  }

  const favorite = $("inspectorFavorite");
  const active = kind === "preset" ? isPresetFavorite(item.path) : effectIsFavorite(item.matchName);
  favorite.textContent = active ? "取消收藏" : "收藏";
}

function hideInspector() {
  stopInspectorPreview();
  inspectorKind = "";
  inspectorItem = null;
  const panel = $("libraryInspector");
  if (panel) panel.hidden = true;
  const workspace = document.querySelector(".workspace");
  if (workspace) workspace.classList.remove("has-inspector");
}

/* ---------- 页签 ---------- */

function setView(name) {
  const pluginAlias = name === "pluginEffects";
  const target = pluginAlias ? "render" : name;
  const libraryView = target === "presets" || target === "effects";
  state.view = target;
  const pageCopy = {
    presets: { eyebrow: "LIBRARY", title: "资源库" },
    effects: { eyebrow: "LIBRARY", title: "资源库" },
    render: { eyebrow: "PREVIEW", title: "预览渲染" },
    settings: { eyebrow: "SETTINGS", title: "设置" },
    docs: { eyebrow: "GUIDE", title: "使用文档" },
  }[target] || { eyebrow: "LIBRARY", title: "资源库" };
  const header = $("libraryHeader");
  if (header) header.hidden = false;
  $("pageEyebrow").textContent = pageCopy.eyebrow;
  $("pageTitle").textContent = pageCopy.title;
  const typeSwitch = document.querySelector(".library-switch");
  if (typeSwitch) typeSwitch.hidden = !libraryView;
  for (const id of ["btnImport", "btnPresetPackageImport", "btnPresetPackageExport"]) {
    const button = $(id);
    if (button) button.hidden = target !== "presets";
  }
  for (const id of ["btnEffectSelectUnrendered", "btnEffectPreviewImport", "btnEffectPreviewExport"]) {
    const button = $(id);
    if (button) button.hidden = target !== "effects";
  }
  for (const tab of document.querySelectorAll(".tab")) {
    const active = tab.dataset.view === "presets" ? libraryView : tab.dataset.view === target;
    tab.classList.toggle("active", active);
  }
  for (const button of document.querySelectorAll(".library-switch-btn")) {
    const active = button.dataset.view === target;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  }
  $("viewPresets").hidden = target !== "presets";
  $("viewEffects").hidden = target !== "effects";
  $("viewRender").hidden = target !== "render";
  $("viewSettings").hidden = target !== "settings";
  $("viewDocs").hidden = target !== "docs";
  if (!libraryView || (inspectorKind && inspectorKind !== (target === "effects" ? "effect" : "preset"))) hideInspector();

  if (target === "effects") loadEffects();
  else if (state.effectHoverStop) state.effectHoverStop();

  if (target === "settings") refreshAeState();
  if (target === "render") {
    if (window.PreviewFlow && typeof window.PreviewFlow.show === "function") {
      window.PreviewFlow.show();
    }
    refreshAeState();
  } else if (!$("renderLogDialog").hidden) {
    closeRenderLog();
  }
  if (target !== "presets") closePresetDelete();
  if (target !== "presets") closePresetRename();
  if (target !== "effects") closeEffectExportDialog();
  if (target !== "settings") closePanelReinstallDialog();
  if (target !== "presets") hideCategoryMenu();
  if (target !== "presets" && state.presetHoverStop) state.presetHoverStop();
}

/* ---------- 预设库 ---------- */

function categories() {
  return state.presetOrganizer.categories || [];
}

function folderCategoryId(folderPath) {
  const path = String(folderPath || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return path ? "folder:" + path : "";
}

function folderPathFromId(id) {
  return String(id || "").startsWith("folder:") ? String(id).slice(7) : "";
}

function localPresetFolder(item) {
  return item && !item.external ? presetFolderPath(item) : "";
}

function presetFolderCategories() {
  return Array.isArray(state.presetFolders) ? state.presetFolders : [];
}

function selectedPresetCategoryPath() {
  return folderPathFromId(state.presetCategory);
}
function categoryFor(target) {
  return String((state.presetOrganizer.assignments || {})[pathKey(target)] || "");
}

function categoryLabel(target) {
  const id = categoryFor(target);
  const hit = categories().find((row) => row.id === id);
  return hit ? hit.name : "";
}

function isPresetFavorite(target) {
  return !!(state.presetOrganizer.favorites || {})[pathKey(target)];
}

/** AE 用户预设：catalog 里 sourceKind=user，source 统一是「用户预设」 */
function isUserPreset(item) {
  return !!item && !!item.external &&
    (item.sourceKind === "user" || String(item.source || "") === "用户预设");
}

/** 用户预设相对 User Presets 根目录的文件夹路径（正斜杠，无首尾斜杠） */
function presetFolderPath(item) {
  return String((item && item.folderPath) || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

/** 任一祖先文件夹收起时，该文件夹行不显示 */
function presetFolderHidden(folder) {
  const parts = String(folder || "").split("/").filter(Boolean);
  for (let i = 1; i < parts.length; i++) {
    const ancestor = parts.slice(0, i).join("/");
    if (state.presetFolderCollapsed[ancestor]) return true;
  }
  return false;
}

/** 卡片上的来源标签：用户预设显示末级文件夹，悬停显示完整层级 */
function presetSourceLabel(item, full) {
  if (!item.external) {
    const folder = localPresetFolder(item);
    if (!folder) return "未分类";
    if (full) return folder;
    const parts = folder.split("/").filter(Boolean);
    return parts[parts.length - 1];
  }
  if (isUserPreset(item)) {
    const folder = presetFolderPath(item);
    if (!folder) return "用户预设";
    if (full) return "用户预设 / " + folder;
    const parts = folder.split("/").filter(Boolean);
    return "用户预设 · " + parts[parts.length - 1];
  }
  return item.source || "外部预设";
}

function renderCategories() {
  const list = $("categoryList");
  if (!list) return;
  const counts = { favorite: 0, all: state.presets.length, uncategorized: 0 };
  const aeCounts = {};
  const userFolders = new Map();
  const libraryFolders = new Map();
  for (const folder of presetFolderCategories()) {
    const parts = folder.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const key = parts.slice(0, i).join("/");
      if (!libraryFolders.has(key)) libraryFolders.set(key, 0);
    }
  }
  let userTotal = 0;
  for (const item of state.presets) {
    if (isPresetFavorite(item.path)) counts.favorite++;
    if (item.external) {
      if (isUserPreset(item)) {
        userTotal++;
        const folder = presetFolderPath(item);
        if (folder) {
          const parts = folder.split("/").filter(Boolean);
          for (let i = 1; i <= parts.length; i++) {
            const key = parts.slice(0, i).join("/");
            userFolders.set(key, (userFolders.get(key) || 0) + 1);
          }
        }
        continue;
      }
      const source = item.source || "AE 内置";
      aeCounts[source] = (aeCounts[source] || 0) + 1;
      continue;
    }
    const folder = localPresetFolder(item);
    if (!folder) {
      counts.uncategorized++;
      continue;
    }
    const parts = folder.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const key = parts.slice(0, i).join("/");
      libraryFolders.set(key, (libraryFolders.get(key) || 0) + 1);
    }
  }

  list.textContent = "";
  list.appendChild(categoryRow("__favorites__", "收藏", counts.favorite));
  list.appendChild(categoryRow("all", "全部预设", counts.all));
  list.appendChild(categoryRow("__uncategorized__", "未分类", counts.uncategorized));

  if (libraryFolders.size) {
    list.appendChild(sidebarGroupTitle("我的分类"));
    const folders = [...libraryFolders.keys()].sort((a, b) => a.localeCompare(b, "zh"));
    for (const folder of folders) {
      if (presetFolderHidden(folder)) continue;
      const parts = folder.split("/").filter(Boolean);
      const hasChildren = folders.some((key) => key.indexOf(folder + "/") === 0);
      const category = {
        id: folderCategoryId(folder),
        name: parts[parts.length - 1],
        path: folder,
      };
      const row = categoryRow(category.id, category.name, libraryFolders.get(folder), parts.length, {
        path: folder,
        hasChildren,
        collapsed: !!state.presetFolderCollapsed[folder],
      });
      row.querySelector("button").addEventListener("contextmenu", (event) => {
        event.preventDefault();
        openCategoryAdminMenu(category, event.clientX, event.clientY);
      });
      list.appendChild(row);
    }
  }

  const aeSources = Object.keys(aeCounts).sort(
    (a, b) => aeCounts[b] - aeCounts[a] || a.localeCompare(b, "zh"),
  );
  if (aeSources.length || userTotal) {
    list.appendChild(sidebarGroupTitle("AE 预设分类"));
    for (const source of aeSources) {
      list.appendChild(categoryRow("ae:" + source, source, aeCounts[source]));
    }
    if (userTotal) {
      const rootKey = "用户预设";
      const rootCollapsed = !!state.presetFolderCollapsed[rootKey];
      list.appendChild(
        categoryRow("ae:用户预设", "用户预设", userTotal, 0, {
          path: rootKey,
          hasChildren: userFolders.size > 0,
          collapsed: rootCollapsed,
        }),
      );
      if (!rootCollapsed) {
        const folders = [...userFolders.keys()].sort((a, b) => a.localeCompare(b, "zh"));
        for (const folder of folders) {
          if (presetFolderHidden(folder)) continue;
          const parts = folder.split("/").filter(Boolean);
          const hasChildren = folders.some((key) => key.indexOf(folder + "/") === 0);
          list.appendChild(
            categoryRow("ae:用户预设:" + folder, parts[parts.length - 1], userFolders.get(folder), parts.length, {
              path: folder,
              hasChildren,
              collapsed: !!state.presetFolderCollapsed[folder],
            }),
          );
        }
      }
    }
  }
}
function sidebarGroupTitle(label) {
  const li = document.createElement("li");
  li.className = "sidebar-group-title";
  li.textContent = label;
  return li;
}

function categoryRow(id, label, count, depth, folder) {
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  if (depth) button.style.paddingLeft = 10 + depth * 14 + "px";
  const active = state.presetCategory === id;
  button.className =
    "category-item" + (id === "__favorites__" ? " favorite-category" : "") + (active ? " active" : "");
  const main = document.createElement("span");
  main.className = "category-main";
  if (folder) {
    if (folder.hasChildren) {
      const arrow = document.createElement("span");
      arrow.className = "category-toggle";
      arrow.setAttribute("role", "button");
      arrow.setAttribute("tabindex", "0");
      arrow.setAttribute("aria-label", folder.collapsed ? "展开" : "收起");
      arrow.setAttribute("aria-expanded", folder.collapsed ? "false" : "true");
      arrow.textContent = folder.collapsed ? "▸" : "▾";
      const toggleFolder = () => {
        state.presetFolderCollapsed[folder.path] = !folder.collapsed;
        renderCategories();
      };
      arrow.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleFolder();
      });
      arrow.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " " && event.keyCode !== 13 && event.keyCode !== 32) return;
        event.preventDefault();
        event.stopPropagation();
        toggleFolder();
      });
      main.appendChild(arrow);
    } else {
      const spacer = document.createElement("span");
      spacer.className = "category-toggle-spacer";
      main.appendChild(spacer);
    }
  }
  const text = document.createElement("span");
  text.className = "category-label";
  text.textContent = label;
  main.appendChild(text);
  const badge = document.createElement("span");
  badge.className = "category-count";
  badge.textContent = String(count);
  button.appendChild(main);
  button.appendChild(badge);
  button.addEventListener("click", () => {
    state.presetCategory = id;
    if (id === "__favorites__") {
      /* 收藏是「分类选择」：显示全部收藏，清掉搜索 */
      state.query = "";
      const search = $("search");
      if (search) search.value = "";
    }
    renderPresets();
  });
  li.appendChild(button);
  return li;
}

function bindFavoriteButton(thumb, item) {
  const active = isPresetFavorite(item.path);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card-favorite-toggle" + (active ? " active" : "");
  button.setAttribute("aria-pressed", active ? "true" : "false");
  button.title = active ? "取消收藏" : "收藏";
  button.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.9z"/></svg>';
  button.addEventListener("click", async (event) => {
    event.stopPropagation();
    await togglePresetFavorite(item);
  });
  button.addEventListener("dblclick", (event) => event.stopPropagation());
  thumb.appendChild(button);
}

function frameUrl(item, index) {
  if (!item.framePattern) return "";
  return previewUrl(item, item.framePattern.replace("%04d", String(index).padStart(4, "0")));
}

function bindPresetHoverPreview(card, img, item) {
  if (!item.animated || item.frames <= 1) return;
  if (item.webpSrc) {
    const stillUrl = previewUrl(item, item.thumb || item.stillSrc);
    let webpTimer = null;
    function stopWebp() {
      if (webpTimer) {
        clearTimeout(webpTimer);
        webpTimer = null;
      }
      if (stillUrl) img.src = stillUrl;
      if (state.presetHoverStop === stopWebp) state.presetHoverStop = null;
    }
    card.addEventListener("mouseenter", () => {
      if (state.presetHoverStop && state.presetHoverStop !== stopWebp) state.presetHoverStop();
      state.presetHoverStop = stopWebp;
      if (webpTimer) clearTimeout(webpTimer);
      webpTimer = setTimeout(() => {
        webpTimer = null;
        img.src = previewUrl(item, item.webpSrc);
      }, 220);
    });
    card.addEventListener("mouseleave", stopWebp);
    return;
  }
  if (!item.framePattern) return;
  const fps = Math.max(1, Number(item.fps) || 6);
  const delay = Math.max(40, Math.round(1000 / fps));
  const frames = [];
  let preloaded = false;
  let timer = null;
  let index = 0;

  function preload() {
    if (preloaded) return;
    preloaded = true;
    for (let i = 0; i < item.frames; i++) {
      const node = new Image();
      node.src = frameUrl(item, i);
      frames.push(node);
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    index = 0;
    img.src = previewUrl(item, item.thumb);
    if (state.presetHoverStop === stop) state.presetHoverStop = null;
  }

  card.addEventListener("mouseenter", () => {
    if (state.presetHoverStop && state.presetHoverStop !== stop) state.presetHoverStop();
    state.presetHoverStop = stop;
    preload();
    if (timer) clearInterval(timer);
    index = 0;
    img.src = frameUrl(item, 0) || previewUrl(item, item.thumb);
    timer = setInterval(() => {
      index = (index + 1) % item.frames;
      img.src = frameUrl(item, index) || previewUrl(item, item.thumb);
    }, delay);
  });
  card.addEventListener("mouseleave", stop);
}

function bindCategoryButton(thumb, item) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card-category-toggle";
  button.title = "移动到分类";
  button.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 7h7l2 2h9v10H3z"/></svg>';
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const rect = button.getBoundingClientRect();
    openCategoryMenu(item, rect.left, rect.bottom + 4);
  });
  button.addEventListener("dblclick", (event) => event.stopPropagation());
  thumb.appendChild(button);
}

function hideCategoryMenu() {
  $("categoryMenu").hidden = true;
}

function showCategoryMenu(x, y) {
  const menu = $("categoryMenu");
  menu.hidden = false;
  const width = menu.offsetWidth || 190;
  const height = menu.offsetHeight || 0;
  menu.style.left = Math.max(8, Math.min(x, window.innerWidth - width - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + "px";
}

function menuTitle(text) {
  const node = document.createElement("div");
  node.className = "preset-category-menu-title";
  node.textContent = text;
  return node;
}

function menuButton(label, active, danger, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = (active ? "active" : "") + (danger ? " danger" : "");
  button.textContent = label;
  button.addEventListener("click", () => {
    hideCategoryMenu();
    action();
  });
  return button;
}

function openCategoryMenu(item, x, y) {
  const menu = $("categoryMenu");
  menu.textContent = "";
  menu.appendChild(menuTitle("移动到分类"));
  const current = localPresetFolder(item);
  menu.appendChild(menuButton("未分类", !current, false, () => assignCategory(item, "")));
  for (const folder of presetFolderCategories()) {
    const label = folder.split("/").filter(Boolean).pop();
    menu.appendChild(menuButton(label, current === folder, false, () =>
      assignCategory(item, folderCategoryId(folder)),
    ));
  }
  showCategoryMenu(x, y);
}

function openPresetMenu(item, x, y) {
  const menu = $("categoryMenu");
  menu.textContent = "";
  menu.appendChild(menuTitle(item.name));
  const favorite = isPresetFavorite(item.path);
  if (!item.external) {
    menu.appendChild(menuButton("重命名", false, false, () => openPresetRename(item)));
  }
  menu.appendChild(menuButton(favorite ? "取消收藏" : "收藏", false, false, () =>
    togglePresetFavorite(item),
  ));
  menu.appendChild(menuButton(item.custom ? "替换上传预览" : "上传预览", false, false, () =>
    uploadPresetPreview(item),
  ));
  if (item.custom) {
    menu.appendChild(menuButton("移除上传预览", false, true, () => removePresetPreview(item)));
  }
  if (item.rendered) {
    menu.appendChild(menuButton("取消渲染", false, false, () => clearPresetRender(item)));
  }
  menu.appendChild(menuButton("预览渲染此条", false, false, () => renderSinglePreset(item)));
  if (item.external) {
    menu.appendChild(
      menuButton("打开所在文件夹", false, false, () => window.hub.reveal(item.path)),
    );
  } else {
    menu.appendChild(menuButton("删除预设", false, true, () => openPresetDelete(item)));

    const separator = document.createElement("div");
    separator.className = "preset-category-menu-separator";
    menu.appendChild(separator);
    menu.appendChild(menuTitle("移动到分类"));
    const current = localPresetFolder(item);
    menu.appendChild(menuButton("未分类", !current, false, () => assignCategory(item, "")));
    for (const folder of presetFolderCategories()) {
      const label = folder.split("/").filter(Boolean).pop();
      menu.appendChild(menuButton(label, current === folder, false, () =>
        assignCategory(item, folderCategoryId(folder)),
      ));
    }
  }
  showCategoryMenu(x, y);
}

async function uploadPresetPreview(item) {
  if (!window.hub || typeof window.hub.pickPresetCustomPreview !== "function") {
    setStatus("当前主进程尚未提供自定义预览接口", true);
    return;
  }
  if (state.customPreviewBusy) {
    setStatus("已有预览正在转换，请先等待或取消", true);
    return;
  }
  let picked;
  try {
    picked = await window.hub.pickPresetCustomPreview();
  } catch (error) {
    setStatus("选择预览文件失败：" + String((error && error.message) || error), true);
    return;
  }
  if (!picked || !picked.ok) {
    if (picked && picked.reason !== "cancelled") setStatus("选择预览文件失败", true);
    return;
  }
  if ([".png", ".jpg", ".jpeg"].includes(picked.ext)) {
    await runPresetPreviewImport(item, picked.filePath, 0);
    return;
  }
  state.customPreviewTarget = item.path;
  state.customPreviewSource = picked.filePath;
  state.customPreviewExt = picked.ext;
  $("presetPreviewFile").textContent = picked.filePath;
  const fps = $("presetPreviewFps");
  fps.value = picked.ext === ".zip" ? "24" : "";
  $("presetPreviewFpsHint").textContent = picked.ext === ".zip"
    ? "PNG 序列按此 FPS 编码；必须填写正整数。"
    : "MP4 留空或填 0 时使用源视频帧率。";
  $("presetPreviewProgress").hidden = true;
  $("presetPreviewDialog").hidden = false;
  fps.focus();
}

async function runPresetPreviewImport(item, source, fps) {
  if (state.customPreviewBusy) return;
  state.customPreviewBusy = true;
  $("presetPreviewProgress").hidden = false;
  $("presetPreviewProgress").textContent = "正在转换预览，请稍候…";
  $("presetPreviewConfirm").disabled = true;
  setStatus("正在转换自定义预览…");
  try {
    const result = await window.hub.importPresetCustomPreview({
      target: item.path,
      source,
      fps,
    });
    if (!result || !result.ok) {
      const messages = {
        cancelled: "已取消上传预览",
        unsupported_type: "不支持的文件类型",
        invalid_zip: "PNG 序列压缩包损坏或无法读取",
        zip_path_escape: "压缩包包含非法路径",
        no_png_frames: "压缩包里没有 PNG 帧",
        ffmpeg_missing: "内置 FFmpeg 缺失",
        ffmpeg_failed: "FFmpeg 转换失败",
        image_decode_failed: "图片无法解码",
        write_failed: "预览文件写入失败",
        already_running: "已有预览正在转换",
      };
      setStatus(messages[result && result.reason] || ("上传预览失败：" + ((result && (result.detail || result.reason)) || "未知原因")), true);
      return false;
    }
    await loadPresets();
    setStatus("已更新预设自定义预览");
    return true;
  } catch (error) {
    setStatus("上传预览失败：" + String((error && error.message) || error), true);
    return false;
  } finally {
    state.customPreviewBusy = false;
    $("presetPreviewConfirm").disabled = false;
    $("presetPreviewProgress").hidden = true;
  }
}

async function submitPresetPreview(event) {
  if (event) event.preventDefault();
  const target = state.customPreviewTarget;
  const source = state.customPreviewSource;
  if (!target || !source) return;
  const raw = String($("presetPreviewFps").value || "").trim();
  const fps = raw ? Number(raw) : 0;
  if (state.customPreviewExt === ".zip" && (!Number.isFinite(fps) || fps < 1)) {
    setStatus("PNG 序列必须填写大于 0 的 FPS", true);
    return;
  }
  const ok = await runPresetPreviewImport({ path: target }, source, fps);
  if (ok) closePresetPreviewDialog();
}

async function removePresetPreview(item) {
  if (!window.hub || typeof window.hub.removePresetCustomPreview !== "function") return;
  if (!window.confirm(`移除「${item.name}」的上传预览？`)) return;
  try {
    const result = await window.hub.removePresetCustomPreview(item.path);
    if (!result || !result.ok) {
      setStatus("移除上传预览失败", true);
      return;
    }
    await loadPresets();
    setStatus("已移除上传预览");
  } catch (error) {
    setStatus("移除上传预览失败：" + String((error && error.message) || error), true);
  }
}

function closePresetPreviewDialog() {
  if (state.customPreviewBusy && window.hub && typeof window.hub.cancelPresetCustomPreview === "function") {
    window.hub.cancelPresetCustomPreview();
  }
  state.customPreviewBusy = false;
  state.customPreviewTarget = "";
  state.customPreviewSource = "";
  state.customPreviewExt = "";
  $("presetPreviewDialog").hidden = true;
  $("presetPreviewConfirm").disabled = false;
  $("presetPreviewProgress").hidden = true;
}

/* 弹窗焦点陷阱：Tab / Shift+Tab 在弹窗内循环（与 about.js 的实现保持一致） */
function trapModalFocus(event, dialog) {
  if (!dialog || dialog.hidden || event.key !== "Tab") return;
  const items = dialog.querySelectorAll(
    "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]",
  );
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
function openCategoryAdminMenu(category, x, y) {
  const menu = $("categoryMenu");
  menu.textContent = "";
  menu.appendChild(menuTitle(category.name));
  menu.appendChild(menuButton("重命名", false, false, () =>
    openCategoryEditor("rename", category),
  ));
  menu.appendChild(menuButton("删除", false, true, () => deleteCategory(category)));
  showCategoryMenu(x, y);
}

function openCategoryEditor(mode, category) {
  state.categoryEditorMode = mode;
  state.categoryEditingId = category ? category.id : "";
  $("categoryEditor").hidden = false;
  $("categoryName").value = category ? category.name : "";
  $("categoryName").focus();
}

function closeCategoryEditor() {
  $("categoryEditor").hidden = true;
  $("categoryName").value = "";
  state.categoryEditingId = "";
}

async function saveCategory(event) {
  event.preventDefault();
  const name = $("categoryName").value.trim();
  if (!name) return;
  const result =
    state.categoryEditorMode === "rename"
      ? await window.hub.renamePresetCategory(state.categoryEditingId, name)
      : await window.hub.createPresetCategory(name);
  if (!result.ok) {
    const messages = {
      already_exists: "分类名称已存在",
      invalid_category: "分类名称无效",
      not_found: "分类不存在",
    };
    setStatus(messages[result.reason] || "分类操作失败：" + (result.reason || "未知原因"), true);
    return;
  }
  const renaming = state.categoryEditorMode === "rename";
  closeCategoryEditor();
  await loadPresets();
  setStatus(renaming ? "分类已重命名" : "已新建分类");
}

async function assignCategory(item, id) {
  const result = await window.hub.assignPresetCategory(item.path, id);
  if (!result.ok) {
    setStatus("移动预设失败：" + (result.reason || "未知原因"), true);
    return;
  }
  if (result.doc) state.presetOrganizer = result.doc;
  await loadPresets();
  setStatus(id ? "已移动到分类" : "已移动到未分类");
}

async function togglePresetFavorite(item) {
  const result = await window.hub.togglePresetFavorite(item.path);
  if (!result.ok) return;
  state.presetOrganizer = result.doc;
  setStatus(result.favorite ? `已收藏「${item.name}」` : `已取消收藏「${item.name}」`);
  renderPresets();
}

async function clearPresetRender(item) {
  if (anyJobBusy()) {
    setStatus("请先停止当前渲染任务，再清空预设预览", true);
    return;
  }
  const result = await window.hub.clearPresetRender(item.path);
  if (!result.ok) return;
  await loadPresets();
  setStatus(`已清空「${item.name}」的预览，下次批渲会重新加入`);
}

async function deleteCategory(category) {
  const result = await window.hub.deletePresetCategory(category.id);
  if (!result.ok) {
    setStatus(
      result.reason === "not_empty"
        ? "分类文件夹内还有预设，请先移动或删除其中的预设"
        : "删除分类失败：" + (result.reason || "未知原因"),
      true,
    );
    return;
  }
  if (state.presetCategory === category.id) state.presetCategory = "all";
  await loadPresets();
  setStatus(`已删除分类「${category.name}」`);
}

async function loadPresetCategories() {
  state.presetOrganizer = await window.hub.loadPresetCategories();
}

function openPresetRename(item) {
  state.presetRenamePath = item.path;
  $("presetRenameDialog").hidden = false;
  $("presetRenameInput").value = item.name;
  $("presetRenameInput").focus();
  $("presetRenameInput").select();
}

function closePresetRename() {
  state.presetRenamePath = "";
  $("presetRenameDialog").hidden = true;
  $("presetRenameInput").value = "";
}

async function savePresetRename(event) {
  event.preventDefault();
  const target = state.presetRenamePath;
  const name = $("presetRenameInput").value.trim();
  if (!target || !name) return;
  const result = await window.hub.renamePreset(target, name);
  if (!result.ok) {
    const messages = {
      invalid_name: "文件名包含不允许的字符",
      name_exists: "同名预设已经存在",
      outside_library: "只能重命名预设库内的文件",
    };
    setStatus(messages[result.reason] || "重命名失败：" + (result.reason || "未知原因"), true);
    return;
  }
  closePresetRename();
  await loadPresetCategories();
  await loadPresets();
  setStatus(`已重命名为「${result.name}」`);
}

function searchItemsForHub(items, query, kind) {
  const q = String(query || "").trim();
  if (!q) return items;
  const records = items.map((item, index) => {
    if (kind === "preset") {
      return {
        id: item.path || String(index),
        name: item.name,
        aliases: [
          item.fileName,
          item.category,
          item.source,
          localPresetFolder(item),
          item.external ? "外部预设" : "我的预设",
        ].filter(Boolean),
        category: localPresetFolder(item) || item.category || "",
        source: item.source || (item.external ? "外部预设" : "我的预设"),
        _item: item,
      };
    }
    return {
      id: item.matchName || String(index),
      name: effectDisplayName(item),
      aliases: [
        item.name,
        item.nameZh,
        item.nameEn,
        item.displayName,
        item.matchName,
        item.plugin,
        item.category,
        item.categoryZh,
        item.categoryEn,
      ].filter(Boolean),
      category: [item.category, item.categoryZh, item.categoryEn].filter(Boolean).join(" "),
      source: [item.plugin, effectGroupLabel(item)].filter(Boolean).join(" "),
      _item: item,
    };
  });
  if (window.DreamEngineSearch && typeof window.DreamEngineSearch.search === "function") {
    return window.DreamEngineSearch.search(q, records).map((entry) => entry.record._item);
  }
  const needle = q.toLowerCase();
  return records
    .filter((record) => [record.name].concat(record.aliases, record.category, record.source).join(" ").toLowerCase().includes(needle))
    .map((record) => record._item);
}
function visiblePresets() {
  let filtered = state.presets.filter((item) => {
    if (state.presetCategory === "__favorites__") return isPresetFavorite(item.path);
    if (state.presetCategory === "__uncategorized__") {
      return !item.external && !localPresetFolder(item);
    }
    if (state.presetCategory.startsWith("folder:")) {
      if (item.external) return false;
      const want = folderPathFromId(state.presetCategory);
      const folder = localPresetFolder(item);
      return !!want && (folder === want || folder.indexOf(want + "/") === 0);
    }
    if (state.presetCategory.startsWith("ae:")) {
      if (!item.external) return false;
      const key = state.presetCategory.slice(3);
      if (isUserPreset(item)) {
        if (key === "用户预设") return true;
        if (key.indexOf("用户预设:") === 0) {
          const folder = key.slice("用户预设:".length);
          const itemFolder = presetFolderPath(item);
          return itemFolder === folder || itemFolder.indexOf(folder + "/") === 0;
        }
        return false;
      }
      return (item.source || "AE 内置") === key;
    }
    return state.presetCategory === "all";
  });
  filtered = filtered.filter((item) => {
    if (state.presetRenderFilter === "rendered") return !!item.rendered;
    if (state.presetRenderFilter === "pending") return !item.rendered;
    return true;
  });
  return searchItemsForHub(filtered, state.query, "preset");
}
function renderPresets() {
  const grid = $("grid");
  if (state.presetHoverStop) state.presetHoverStop();
  const items = visiblePresets();

  grid.textContent = "";
  renderCategories();

  const empty = $("emptyPresets");
  empty.hidden = items.length > 0;
  grid.hidden = items.length === 0;

  for (const item of items) {
    const card = document.createElement("div");
    card.className =
      "card" + (item.external ? " external" : "") + (isPresetSelected(item.path) ? " selected" : "");
    card.dataset.path = item.path;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-pressed", isPresetSelected(item.path) ? "true" : "false");

    const thumb = document.createElement("div");
    thumb.className = "card-thumb";

    if (item.rendered && item.thumb) {
      const img = document.createElement("img");
      img.src = previewUrl(item, item.thumb);
      img.alt = item.name;
      img.loading = "lazy";
      /* 卡片图片不参与浏览器原生拖放，否则从卡片拖出会触发一次空的 drop 导入。 */
      img.draggable = false;
      thumb.appendChild(img);
      bindPresetHoverPreview(card, img, item);
      if (!item.animated || item.frames <= 1) {
        const dot = document.createElement("span");
        dot.className = "card-static-dot";
        dot.title = "静止帧";
        thumb.appendChild(dot);
      }
    } else {
      const ph = document.createElement("div");
      ph.className = "placeholder";
      ph.textContent = item.stale
        ? "预览过期 · 待重渲"
        : item.external ? "AE 预设 · 待渲染" : "待渲染";
      thumb.appendChild(ph);
    }
    bindPresetSelectCheckbox(thumb, item);
    bindFavoriteButton(thumb, item);
    if (!item.external) bindCategoryButton(thumb, item);

    const body = document.createElement("div");
    body.className = "card-body";

    const titleRow = document.createElement("div");
    titleRow.className = "card-title-row";
    const name = document.createElement("div");
    name.className = "card-name";
    name.textContent = item.name;
    name.title = item.name;

    const size = document.createElement("span");
    size.className = "card-size";
    size.textContent = formatSize(item.size);

    const category = document.createElement("div");
    category.className = "card-category";
    if (item.external) {
      category.textContent = `AE ${state.presetCatalog && state.presetCatalog.aeMajor ? state.presetCatalog.aeMajor : ""} · ${presetSourceLabel(item)}`;
      category.title = presetSourceLabel(item, true);
    } else {
      const folder = localPresetFolder(item);
      category.textContent = folder ? folder.split("/").pop() : "未分类";
      category.title = folder;
    }

    titleRow.appendChild(name);
    titleRow.appendChild(size);
    body.appendChild(titleRow);
    body.appendChild(category);
    card.appendChild(thumb);
    card.appendChild(body);
    card.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openPresetContextMenu(item, event.clientX, event.clientY);
    });
    card.addEventListener("click", (event) => {
      const target = event.target;
      if (target && target.closest && target.closest("button, label, input, a")) return;
      if (state.presetMarqueeClickGuard && state.presetMarqueeClickGuard === item.path) {
        /* 卡片上长按进入框选后，松手产生的 click 不再切换选中或打开详情。 */
        state.presetMarqueeClickGuard = "";
        return;
      }
      togglePresetSelected(item);
      showInspector("preset", item);
    });
    card.addEventListener("keydown", (event) => {
      if (event.target !== card) return;
      if (event.key !== "Enter" && event.key !== " " && event.keyCode !== 13 && event.keyCode !== 32) return;
      event.preventDefault();
      togglePresetSelected(item);
      showInspector("preset", item);
    });
    grid.appendChild(card);
  }

  $("tabPresetCount").textContent = String(state.presets.length);
  updatePresetSelectionUI();
}

function isPresetSelected(target) {
  return state.presetSelection.has(pathKey(target));
}

function setPresetSelected(item, selected) {
  const key = pathKey(item.path);
  if (selected) state.presetSelection.set(key, item.path);
  else state.presetSelection.delete(key);
  updatePresetSelectionUI();
  setStatus(
    state.presetSelection.size
      ? `已选择 ${state.presetSelection.size} 个预设`
      : "已清空预设选择",
  );
}

function togglePresetSelected(item) {
  if (!item) return;
  setPresetSelected(item, !isPresetSelected(item.path));
}

function selectedPresetItems() {
  const selected = new Set(state.presetSelection.keys());
  return state.presets.filter((item) => selected.has(pathKey(item.path)));
}

async function setPresetFavorites(items, favorite) {
  let changed = 0;
  for (const item of items) {
    if (isPresetFavorite(item.path) === favorite) continue;
    const result = await window.hub.togglePresetFavorite(item.path);
    if (result && result.ok) changed += 1;
  }
  await loadPresetCategories();
  await loadPresets({ skipSync: true });
  setStatus(favorite ? `已收藏 ${changed} 个所选预设` : `已取消收藏 ${changed} 个所选预设`);
}

async function assignPresetsCategory(items, id) {
  let moved = 0;
  for (const item of items) {
    if (item.external) continue;
    const result = await window.hub.assignPresetCategory(item.path, id);
    if (result && result.ok) moved += 1;
  }
  state.presetSelection.clear();
  await loadPresets({ skipSync: true });
  setStatus(moved ? "已将 " + moved + " 个预设移动到分类" : "没有可移动的预设", !moved);
}

function openPresetBulkDelete(items) {
  const local = items.filter((item) => !item.external);
  if (!local.length) {
    setStatus("所选预设都是 AE 外部预设，不能删除", true);
    return;
  }
  state.presetDeletePaths = local.map((item) => item.path);
  state.presetDeleteName = "";
  $("presetDeleteText").textContent =
    "确定删除所选的 " + local.length + " 个预设？对应的 .ffx 文件会从预设库中移除。";
  const confirm = $("presetDeleteConfirm");
  confirm.disabled = false;
  $("presetDeleteDialog").hidden = false;
  $("presetDeleteCancel").focus();
}

function openPresetBulkMenu(items, x, y) {
  const menu = $("categoryMenu");
  menu.textContent = "";
  menu.appendChild(menuTitle("已选 " + items.length + " 个预设"));
  const allFavorite = items.every((item) => isPresetFavorite(item.path));
  menu.appendChild(menuButton(allFavorite ? "取消收藏所选" : "收藏所选", false, false, () =>
    setPresetFavorites(items, !allFavorite),
  ));
  menu.appendChild(menuButton("预览渲染所选", false, false, () => renderSelectedPresets()));
  menu.appendChild(menuButton("删除所选", false, true, () => openPresetBulkDelete(items)));
  const separator = document.createElement("div");
  separator.className = "preset-category-menu-separator";
  menu.appendChild(separator);
  menu.appendChild(menuTitle("移动到分类"));
  menu.appendChild(menuButton("未分类", false, false, () => assignPresetsCategory(items, "")));
  for (const folder of presetFolderCategories()) {
    const label = folder.split("/").filter(Boolean).pop();
    menu.appendChild(menuButton(label, false, false, () =>
      assignPresetsCategory(items, folderCategoryId(folder)),
    ));
  }
  showCategoryMenu(x, y);
}

function openPresetContextMenu(item, x, y) {
  if (!isPresetSelected(item.path)) {
    state.presetSelection.clear();
    setPresetSelected(item, true);
  }
  const items = selectedPresetItems();
  if (items.length > 1) openPresetBulkMenu(items, x, y);
  else openPresetMenu(item, x, y);
}

function bindPresetSelectCheckbox(thumb, item) {
  const label = document.createElement("label");
  label.className = "card-select";
  label.title = "选择这个预设用于渲染";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = isPresetSelected(item.path);
  box.setAttribute("aria-label", "选择 " + item.name);
  label.appendChild(box);

  const swallow = (event) => {
    event.stopPropagation();
  };
  label.addEventListener("pointerdown", swallow);
  label.addEventListener("click", swallow);
  label.addEventListener("dblclick", (event) => event.stopPropagation());
  box.addEventListener("change", () => setPresetSelected(item, box.checked));
  thumb.appendChild(label);
}

function updatePresetSelectionUI() {
  const count = state.presetSelection.size;
  const renderBtn = $("btnRenderSelected");
  renderBtn.textContent = `预览渲染 (${count})`;
  renderBtn.disabled = count === 0 || anyJobBusy();
  $("btnClearSelection").disabled = count === 0;
  const selectionBar = $("presetSelectionBar");
  /* 框选进行中不改选择栏显隐：否则第一次框选时网格会被选择栏推下去，选框跟着跳。 */
  if (selectionBar && !state.presetMarquee) selectionBar.hidden = count === 0;
  const selectionText = $("presetSelectionText");
  if (selectionText) selectionText.textContent = `已选 ${count} 项`;
  const exportBtn = $("btnPresetPackageExport");
  if (exportBtn) exportBtn.disabled = count === 0;
  const selectAllBtn = $("btnSelectAllPresets");
  if (selectAllBtn) {
    const candidates = visiblePresets();
    const allSelected = candidates.length > 0 && candidates.every((item) =>
      state.presetSelection.has(pathKey(item.path)),
    );
    selectAllBtn.disabled = candidates.length === 0 || allSelected;
  }

  for (const card of document.querySelectorAll("#grid .card")) {
    const selected = state.presetSelection.has(pathKey(card.dataset.path || ""));
    card.classList.toggle("selected", selected);
    card.setAttribute("aria-pressed", selected ? "true" : "false");
    const box = card.querySelector(".card-select input");
    if (box && box.checked !== selected) box.checked = selected;
  }
}

function selectAllVisiblePresets() {
  const candidates = visiblePresets();
  if (!candidates.length) {
    setStatus("当前筛选下没有可选择的预设", true);
    return;
  }
  for (const item of candidates) {
    state.presetSelection.set(pathKey(item.path), item.path);
  }
  updatePresetSelectionUI();
  setStatus(`已全选当前筛选的 ${candidates.length} 个预设`);
}

function clearPresetSelection() {
  if (!state.presetSelection.size) return;
  state.presetSelection.clear();
  updatePresetSelectionUI();
  setStatus("已清空预设选择");
}

/* 空白处按下后移动不超过这个距离仍算单击（用于点击空白清空选择）。 */
const PRESET_MARQUEE_CLICK_SLOP = 4;
/* 卡片上按住超过这个时长进入框选；提前松开仍是普通点击，移动超过阈值则取消长按。 */
const PRESET_MARQUEE_HOLD_MS = 400;
const PRESET_MARQUEE_HOLD_SLOP = 6;

function rectsIntersect(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/* 取消待触发的卡片长按；suppressClick 用于 Esc 中断后不让松手变成一次卡片点击。 */
function cancelPresetMarqueeHold(suppressClick) {
  const hold = state.presetMarqueeHold;
  if (!hold) return;
  state.presetMarqueeHold = null;
  if (hold.timer) clearTimeout(hold.timer);
  window.removeEventListener("pointermove", hold.onMove, true);
  window.removeEventListener("pointerup", hold.onEnd, true);
  window.removeEventListener("pointercancel", hold.onEnd, true);
  window.removeEventListener("wheel", hold.onCancel, true);
  window.removeEventListener("scroll", hold.onCancel, true);
  if (suppressClick && hold.cardPath) state.presetMarqueeClickGuard = hold.cardPath;
}

/* 点落在元素的滚动条上时交还给原生滚动条，不开始框选。 */
function pointerOnElementScrollbar(event, element) {
  const rect = element.getBoundingClientRect();
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  ) {
    return false;
  }
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const hasVertical = element.offsetWidth - element.clientWidth > 0;
  const hasHorizontal = element.offsetHeight - element.clientHeight > 0;
  if (hasVertical && x >= element.clientLeft + element.clientWidth) return true;
  if (hasHorizontal && y >= element.clientTop + element.clientHeight) return true;
  return false;
}

/* 卡片、控件、分类栏与工具条保持原有交互，只有列表容器的空白区域可以起框。 */
function isPresetMarqueeBlockedTarget(target) {
  if (!target || !target.closest) return false;
  return !!target.closest(
    ".card, .preset-sidebar, .sidebar-resizer, .toolbar, .selection-bar, " +
      "button, input, label, a, select, textarea, summary, [role='button']",
  );
}

function normalizedMarqueeRect(startX, startY, endX, endY) {
  return {
    left: Math.min(startX, endX),
    top: Math.min(startY, endY),
    right: Math.max(startX, endX),
    bottom: Math.max(startY, endY),
  };
}

function updatePresetMarqueeSelection(grid, marqueeRect) {
  const marquee = state.presetMarquee;
  if (!marquee) return;

  /* 默认相对拖动前的选择做切换：框内原本未选的选中、已选的取消，框外保持不变；
     Ctrl/Shift 保持追加（只增不减）。 */
  state.presetSelection = new Map(marquee.baseSelection);
  for (const card of grid.querySelectorAll(".card")) {
    if (!rectsIntersect(card.getBoundingClientRect(), marqueeRect)) continue;
    const path = card.dataset.path || "";
    if (!path) continue;
    const key = pathKey(path);
    if (marquee.append) {
      state.presetSelection.set(key, path);
    } else if (marquee.baseSelection.has(key)) {
      state.presetSelection.delete(key);
    } else {
      state.presetSelection.set(key, path);
    }
  }
  updatePresetSelectionUI();
}

function cancelPresetMarquee() {
  const marquee = state.presetMarquee;
  if (!marquee) return;
  state.presetSelection = new Map(marquee.baseSelection);
  marquee.element.remove();
  marquee.grid.classList.remove("marquee-active");
  if (marquee.grid.hasPointerCapture && marquee.grid.hasPointerCapture(marquee.pointerId)) {
    marquee.grid.releasePointerCapture(marquee.pointerId);
  }
  state.presetMarquee = null;
  updatePresetSelectionUI();
  setStatus(
    state.presetSelection.size
      ? `已选择 ${state.presetSelection.size} 个预设`
      : "已清空预设选择",
  );
}

function finishPresetMarquee(pointerId) {
  const marquee = state.presetMarquee;
  if (!marquee || marquee.pointerId !== pointerId) return;
  marquee.element.remove();
  marquee.grid.classList.remove("marquee-active");
  if (marquee.grid.hasPointerCapture && marquee.grid.hasPointerCapture(pointerId)) {
    marquee.grid.releasePointerCapture(pointerId);
  }
  state.presetMarquee = null;
  updatePresetSelectionUI();
  setStatus(
    state.presetSelection.size
      ? `已选择 ${state.presetSelection.size} 个预设`
      : "已清空预设选择",
  );
}

function startPresetMarquee(grid, options) {
  const gridRect = grid.getBoundingClientRect();
  /* 起点记 client 坐标：pointermove 时网格即使轻微位移，选框也不会和按下点脱节。 */
  const startClientX = options.startClientX;
  const startClientY = options.startClientY;
  const startX = startClientX - gridRect.left + grid.scrollLeft;
  const startY = startClientY - gridRect.top + grid.scrollTop;

  const element = document.createElement("div");
  element.className = "preset-marquee";
  element.style.left = `${startX}px`;
  element.style.top = `${startY}px`;
  element.style.width = "0";
  element.style.height = "0";
  grid.appendChild(element);
  grid.classList.add("marquee-active");

  state.presetMarquee = {
    pointerId: options.pointerId,
    grid,
    element,
    startX,
    startY,
    startClientX,
    startClientY,
    append: !!options.append,
    baseSelection: new Map(options.baseSelection),
    fromCard: !!options.fromCard,
  };

  if (grid.setPointerCapture) grid.setPointerCapture(options.pointerId);
}

function bindPresetMarquee(grid) {
  if (!grid) return;
  /* 监听挂在预设库容器上：网格四周的缝隙、padding 与空白处都能起框。 */
  const surface = grid.closest(".preset-layout") || grid;

  surface.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    if (state.view !== "presets") return;
    cancelPresetMarqueeHold();
    /* 上一次长按框选留下的点击拦截标记在下一次按下时作废。 */
    state.presetMarqueeClickGuard = "";
    if (event.pointerType === "touch") return;
    if (grid.hidden || state.presetMarquee) return;
    const target = event.target instanceof Element ? event.target : null;
    if (pointerOnElementScrollbar(event, grid)) return;

    /* 起点记 client 坐标：pointermove 时网格即使轻微位移，选框也不会和按下点脱节。 */
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const append = event.ctrlKey || event.shiftKey;
    /* 无论是否追加，都保存拖动前的选择；Esc 取消时据此恢复。 */
    const baseSelection = new Map(state.presetSelection);

    const card = target && target.closest ? target.closest(".card") : null;
    if (card) {
      if (target.closest("button, input, label, a, select, textarea, summary")) return;
      /* 卡片上先不启动框选：按住超过阈值才进入框选，提前松开仍走普通点击。 */
      const hold = {
        pointerId: event.pointerId,
        grid,
        startClientX,
        startClientY,
        append,
        baseSelection,
        cardPath: card.dataset.path || "",
        timer: 0,
        onMove: null,
        onEnd: null,
        onCancel: null,
      };
      hold.onMove = (moveEvent) => {
        if (moveEvent.pointerId !== hold.pointerId) return;
        if (
          Math.abs(moveEvent.clientX - startClientX) > PRESET_MARQUEE_HOLD_SLOP ||
          Math.abs(moveEvent.clientY - startClientY) > PRESET_MARQUEE_HOLD_SLOP
        ) {
          cancelPresetMarqueeHold();
        }
      };
      hold.onEnd = (endEvent) => {
        if (endEvent.pointerId !== hold.pointerId) return;
        cancelPresetMarqueeHold();
      };
      hold.onCancel = () => cancelPresetMarqueeHold();
      window.addEventListener("pointermove", hold.onMove, true);
      window.addEventListener("pointerup", hold.onEnd, true);
      window.addEventListener("pointercancel", hold.onEnd, true);
      window.addEventListener("wheel", hold.onCancel, true);
      window.addEventListener("scroll", hold.onCancel, true);
      hold.timer = setTimeout(() => {
        if (state.presetMarqueeHold !== hold) return;
        cancelPresetMarqueeHold();
        if (state.view !== "presets" || grid.hidden) return;
        /* 长按成立后拦截松手时的卡片 click，避免再切换一次选中或弹出详情。 */
        state.presetMarqueeClickGuard = hold.cardPath;
        startPresetMarquee(grid, {
          pointerId: hold.pointerId,
          startClientX: hold.startClientX,
          startClientY: hold.startClientY,
          append: hold.append,
          baseSelection: hold.baseSelection,
          fromCard: true,
        });
      }, PRESET_MARQUEE_HOLD_MS);
      state.presetMarqueeHold = hold;
      return;
    }

    if (isPresetMarqueeBlockedTarget(target)) return;

    event.preventDefault();
    startPresetMarquee(grid, {
      pointerId: event.pointerId,
      startClientX,
      startClientY,
      append,
      baseSelection,
      fromCard: false,
    });
  });

  surface.addEventListener("pointermove", (event) => {
    const marquee = state.presetMarquee;
    if (!marquee || marquee.pointerId !== event.pointerId) return;
    event.preventDefault();

    const gridRect = grid.getBoundingClientRect();
    /* 选框几何用视口坐标计算，再换算成网格内容坐标来定位元素。 */
    const viewportRect = normalizedMarqueeRect(
      marquee.startClientX,
      marquee.startClientY,
      event.clientX,
      event.clientY,
    );
    const left = viewportRect.left - gridRect.left + grid.scrollLeft;
    const top = viewportRect.top - gridRect.top + grid.scrollTop;

    marquee.element.style.left = `${left}px`;
    marquee.element.style.top = `${top}px`;
    marquee.element.style.width = `${viewportRect.right - viewportRect.left}px`;
    marquee.element.style.height = `${viewportRect.bottom - viewportRect.top}px`;

    updatePresetMarqueeSelection(grid, viewportRect);
  });

  surface.addEventListener("pointerup", (event) => {
    const marquee = state.presetMarquee;
    if (!marquee || marquee.pointerId !== event.pointerId) return;
    const moved = Math.max(
      Math.abs(event.clientX - marquee.startClientX),
      Math.abs(event.clientY - marquee.startClientY),
    );
    if (moved < PRESET_MARQUEE_CLICK_SLOP) {
      if (marquee.fromCard) {
        /* 卡片上长按后原地松手：保持拖动前的选择，不触发卡片点击。 */
        state.presetSelection = new Map(marquee.baseSelection);
      } else if (!marquee.append) {
        /* 在空白处单击（没有拖动）：显式清空选择。 */
        state.presetSelection = new Map();
      }
    } else {
      updatePresetMarqueeSelection(
        grid,
        normalizedMarqueeRect(
          marquee.startClientX,
          marquee.startClientY,
          event.clientX,
          event.clientY,
        ),
      );
    }
    finishPresetMarquee(event.pointerId);
  });
  surface.addEventListener("pointercancel", (event) => {
    if (state.presetMarquee && state.presetMarquee.pointerId === event.pointerId) {
      cancelPresetMarquee();
    }
  });
}

function prunePresetSelection() {
  const alive = new Set(state.presets.map((item) => pathKey(item.path)));
  for (const key of [...state.presetSelection.keys()]) {
    if (!alive.has(key)) state.presetSelection.delete(key);
  }
}

/* ---------- 预览渲染：库 → 流程的交接 ---------- */

/*
 * 把库里的选择「种入」运行计划，然后跳到流程的第 3 步（确认渲染配置）。
 * 库里的勾选不动（Q2：种入是拷贝，不是搬走）。
 */
function handoffToPreview(kind, payload) {
  if (anyJobBusy()) {
    setStatus("已有渲染任务在运行，请先等待结束或停止", true);
    return false;
  }
  if (!window.PreviewFlow || typeof window.PreviewFlow.enterFromLibrary !== "function") {
    setStatus("预览渲染流程尚未加载（renderer/flow.js）", true);
    return false;
  }
  window.PreviewFlow.enterFromLibrary(kind, payload || {});
  return true;
}

/* 效果库条目 → 运行计划条目 */
function effectPlanItem(item) {
  let status = "excluded";
  if (item.status === "blacklisted") status = "blacklisted";
  else if (item.generated) status = "rendered";
  else if (item.renderable) status = "pending";
  const reason =
    item.status === "blacklisted" ? String(item.reason || "黑名单") : String(item.reason || "");
  return {
    key: String(item.matchName || ""),
    name: effectDisplayName(item),
    meta: [item.plugin || "", item.category || ""].filter(Boolean).join(" · "),
    status,
    reason,
    matchName: String(item.matchName || ""),
    plugin: String(item.plugin || ""),
    category: String(item.category || ""),
  };
}

async function renderSelectedPresets() {
  const paths = [...state.presetSelection.values()];
  if (!paths.length) return;
  const byKey = new Map(state.presets.map((item) => [pathKey(item.path), item]));
  const items = paths.map((presetPath) => {
    const item = byKey.get(pathKey(presetPath)) || { path: presetPath };
    return {
      key: presetPath,
      name: item.name || presetPath.split(/[\\/]/).pop() || presetPath,
      meta: [item.external ? "AE 预设" : "我的预设", item.rendered ? "已生成" : "未生成"].join(" · "),
      status: item.rendered ? "rendered" : "pending",
      stale: !!item.stale,
      previewKey: item.previewKey,
      presetPath,
      fps: Number(item.fps) || 0,
      cellSize: Number(item.cellSize) || 720,
      format: String(item.format || "png"),
    };
  });
  handoffToPreview("preset", { items, entry: { view: "presets" } });
}

async function loadPresets(options = {}) {
  if (!options.skipSync && hubHas("syncAePresets")) {
    try {
      const synced = await window.hub.syncAePresets({ force: !!options.force });
      state.presetCatalog = synced && synced.ok ? synced : null;
    } catch {
      /* 同步失败不阻塞预设库读取 */
    }
  }
  let data;
  try {
    data = await window.hub.listPresets();
  } catch (error) {
    /* 读接口失败（Documents 只读、文件被占用等）不能变成未处理拒绝，也不能让库空白无提示 */
    setStatus("读取预设库失败：" + String((error && error.message) || error), true);
    renderPresets();
    return;
  }
  state.presets = data.items || [];
  state.presetFolders = Array.isArray(data.folders) ? data.folders : [];
  if (state.presetCategory.startsWith("folder:")) {
    const wanted = folderPathFromId(state.presetCategory);
    if (!state.presetFolders.includes(wanted)) state.presetCategory = "all";
  } else if (
    state.presetCategory !== "all" &&
    state.presetCategory !== "__favorites__" &&
    state.presetCategory !== "__uncategorized__" &&
    !state.presetCategory.startsWith("ae:")
  ) {
    state.presetCategory = "all";
  }
  prunePresetSelection();
  renderPresets();
  paintSyncStatus();
}

async function syncAePresets(force) {
  if (state.presetSyncing) return;
  if (!hubHas("syncAePresets")) {
    setStatus("主进程尚未提供 AE 预设同步接口", true);
    return;
  }
  state.presetSyncing = true;
  $("btnSyncAePresets").disabled = true;
  setStatus("正在同步 AE 预设（只建索引，不复制文件）…");
  try {
    const result = await window.hub.syncAePresets({ force: !!force });
    if (!result || !result.ok) {
      const reason = (result && result.reason) || "";
      setStatus(
        reason === "no_ae" ? "没有找到可用的 After Effects" : "同步 AE 预设失败：" + reason,
        true,
      );
      return;
    }
    state.presetCatalog = result;
    await loadPresets({ skipSync: true });
    const suffix = result.cached ? "（缓存）" : "";
    setStatus(`已同步 ${result.count} 个 AE ${result.aeMajor || ""} 预设${suffix}`);
  } finally {
    state.presetSyncing = false;
    $("btnSyncAePresets").disabled = false;
  }
}

function openPresetDelete(item) {
  if (item.external) {
    setStatus("AE 外部预设不能从预设库删除，请到 AE 预设目录中管理", true);
    return;
  }
  state.presetDeletePath = item.path;
  state.presetDeletePaths = [item.path];
  state.presetDeleteName = item.name;
  $("presetDeleteText").textContent =
    `确定删除预设「${item.name}」？对应的 .ffx 文件会从预设库中移除。`;
  const confirm = $("presetDeleteConfirm");
  confirm.disabled = false;
  $("presetDeleteDialog").hidden = false;
  $("presetDeleteCancel").focus();
}

function closePresetDelete() {
  state.presetDeletePath = "";
  state.presetDeletePaths = [];
  state.presetDeleteName = "";
  $("presetDeleteDialog").hidden = true;
}

async function confirmPresetDelete() {
  const targets = state.presetDeletePaths.length
    ? state.presetDeletePaths.slice()
    : (state.presetDeletePath ? [state.presetDeletePath] : []);
  const name = state.presetDeleteName;
  if (!targets.length) return;
  const confirm = $("presetDeleteConfirm");
  confirm.disabled = true;
  let deleted = 0;
  for (const target of targets) {
    const result = await window.hub.deletePreset(target);
    if (result && result.ok) deleted += 1;
  }
  if (!deleted) {
    confirm.disabled = false;
    setStatus("删除预设失败", true);
    return;
  }
  closePresetDelete();
  setStatus(name ? `已删除预设「${name}」` : `已删除 ${deleted} 个预设`);
  await loadPresets();
}

async function finishAddPresets(result) {
  const imported = result.imported || [];
  const skipped = result.skipped || [];
  if (imported.length) {
    setStatus(`已添加 ${imported.length} 个预设`);
    await loadPresets();
  } else if (skipped.length) {
    setStatus("没有添加任何文件（只接受 .ffx）", true);
  }
}

async function exportPresetPackage() {
  const presetPaths = [...state.presetSelection.values()];
  if (!presetPaths.length) {
    setStatus("请先勾选要导出的预设", true);
    return;
  }
  setStatus("正在导出预设包…");
  try {
    const result = await window.hub.exportPresetPackage({ presetPaths });
    if (!result || !result.ok) {
      setStatus(
        result && result.reason === "cancelled"
          ? "已取消导出"
          : "导出预设包失败：" + ((result && (result.detail || result.reason)) || "未知原因"),
        true,
      );
      return;
    }
    setStatus(`已导出 ${result.items} 个预设，${result.files} 个文件`);
  } catch (error) {
    setStatus("导出预设包失败：" + String((error && error.message) || error), true);
  }
}

async function importPresetPackage() {
  if (!hubHas("importPresetPackage")) {
    setStatus("主进程尚未提供预设包导入接口", true);
    return;
  }
  setStatus("正在导入预设包…");
  try {
    const result = await window.hub.importPresetPackage();
    if (!result || !result.ok) {
      setStatus(
        result && result.reason === "cancelled"
          ? "已取消导入"
          : "导入预设包失败：" + ((result && (result.detail || result.reason)) || "未知原因"),
        true,
      );
      return;
    }
    await loadPresets();
    setStatus(`已导入 ${result.added} 个预设，${result.previews || 0} 个预览`);
  } catch (error) {
    setStatus("导入预设包失败：" + String((error && error.message) || error), true);
  }
}

async function addPresets() {
  await finishAddPresets(await window.hub.pickPresets({ category: selectedPresetCategoryPath() }));
}

async function addDroppedPresets(files) {
  if (!files || !files.length) return;
  const paths = [];
  for (const file of files) {
    try {
      const path = window.hub.getPathForFile(file);
      if (path) paths.push(path);
    } catch {
      /* 非文件拖拽不进入导入流程 */
    }
  }
  if (!paths.length) {
    setStatus("没有读取到可添加的文件", true);
    return;
  }
  await finishAddPresets(await window.hub.importPaths(paths, selectedPresetCategoryPath()));
}

/* ---------- 效果库 ---------- */

/* 效果库只读展示 AE 扫描结果：分类栏按插件分组（内置统一显示为「AE 内置」），
 * 不支持新建/重命名/右键菜单，分类会跟着「同步 AE 分类」自动更新。 */
const EFFECT_GROUP_BUILTIN = "AE 内置";
const EFFECT_GROUP_FALLBACK = "其它插件";

function effectGroupLabel(item) {
  if (!item || item.source === "builtin") return EFFECT_GROUP_BUILTIN;
  return String(item.plugin || EFFECT_GROUP_FALLBACK);
}

function effectCategoryKey(item) {
  return String((item && item.category) || "");
}

function effectCategoryLabel(item) {
  return effectCategoryKey(item) || "未分类";
}

/* hasPreview 由数据层给出；老数据没有该字段时退回看 framePattern */
function effectHasPreview(item) {
  if (item && item.previewCurrent === false) return false;
  if (item && typeof item.hasPreview === "boolean") return item.hasPreview;
  return !!(item && item.framePattern);
}

function effectStatusLabel(item) {
  if (item && item.status === "pending") return "待渲染";
  if (item && item.status === "blacklisted") return "已跳过";
  return "暂无预览";
}

/* ---------- 效果库：收藏 / 选择 ---------- */

function effectIsFavorite(matchName) {
  return state.effectFavorites.has(String(matchName || ""));
}

function applyEffectFavorites(list) {
  state.effectFavorites = new Set();
  for (const name of list || []) {
    const key = String(name || "");
    if (key) state.effectFavorites.add(key);
  }
}

/* 就地更新星标状态，避免收藏一次就重建 1000+ 张卡片 */
function updateEffectFavoriteButtons() {
  const grid = $("effectGrid");
  if (!grid) return;
  for (const card of grid.children) {
    const matchName = String((card.dataset && card.dataset.matchName) || "");
    const active = effectIsFavorite(matchName);
    const thumb = card.children[0];
    if (!thumb) continue;
    for (const child of thumb.children) {
      if (!String(child.className || "").includes("card-favorite-toggle")) continue;
      child.classList.toggle("active", active);
      child.setAttribute("aria-pressed", active ? "true" : "false");
      child.title = active ? "取消收藏" : "收藏";
    }
  }
}

function effectIsSelected(matchName) {
  return state.effectSelection.has(String(matchName || ""));
}

function effectSelectionBox(card) {
  const thumb = card && card.children && card.children[0];
  if (!thumb) return null;
  for (const child of thumb.children) {
    if (!String(child.className || "").includes("card-select")) continue;
    const box = child.children[0];
    if (box && box.type === "checkbox") return box;
  }
  return null;
}

function updateEffectSelectionUI() {
  const count = state.effectSelection.size;
  const renderBtn = $("btnEffectRenderSelected");
  if (renderBtn) {
    renderBtn.textContent = `预览渲染 (${count})`;
    renderBtn.disabled = count === 0 || anyJobBusy();
  }
  const clearBtn = $("btnEffectClearSelection");
  if (clearBtn) clearBtn.disabled = count === 0;
  const selectionBar = $("effectSelectionBar");
  if (selectionBar) selectionBar.hidden = count === 0;
  const selectionText = $("effectSelectionText");
  if (selectionText) selectionText.textContent = `已选 ${count} 项`;
  const selectAllBtn = $("btnSelectAllEffects");
  if (selectAllBtn) {
    const candidates = visibleEffects().filter((item) => item.renderable);
    const allSelected = candidates.length > 0 && candidates.every((item) =>
      state.effectSelection.has(String(item.matchName || "")),
    );
    selectAllBtn.disabled = candidates.length === 0 || allSelected;
  }

  const grid = $("effectGrid");
  if (!grid) return;
  for (const card of grid.children) {
    const matchName = String((card.dataset && card.dataset.matchName) || "");
    const selected = effectIsSelected(matchName);
    card.classList.toggle("selected", selected);
    card.setAttribute("aria-pressed", selected ? "true" : "false");
    const box = effectSelectionBox(card);
    if (box && box.checked !== selected) box.checked = selected;
  }
}

/* 数据刷新后丢掉已经不存在的选择项，并换成最新的条目对象 */
function pruneEffectSelection() {
  const alive = new Map();
  for (const item of state.effects) {
    if (item.renderable) alive.set(String(item.matchName || ""), item);
  }
  for (const key of [...state.effectSelection.keys()]) {
    if (!alive.has(key)) state.effectSelection.delete(key);
    else state.effectSelection.set(key, alive.get(key));
  }
}

/* 来源分组顺序：AE 内置第一，其它插件按名称排，「其它插件」最后 */
function compareEffectGroupLabels(a, b) {
  if (a === EFFECT_GROUP_BUILTIN) return -1;
  if (b === EFFECT_GROUP_BUILTIN) return 1;
  if (a === EFFECT_GROUP_FALLBACK) return 1;
  if (b === EFFECT_GROUP_FALLBACK) return -1;
  return a.localeCompare(b, "zh-CN");
}

/* 按 items 原顺序分组：组内分类按首次出现顺序，组间顺序再按来源排序 */
function effectGroups() {
  const groups = [];
  const byLabel = new Map();
  for (const item of state.effects) {
    const label = effectGroupLabel(item);
    let group = byLabel.get(label);
    if (!group) {
      group = { label, items: [], categories: [], categoryMap: new Map() };
      byLabel.set(label, group);
      groups.push(group);
    }
    group.items.push(item);
    const category = effectCategoryKey(item);
    if (!category) continue;
    let row = group.categoryMap.get(category);
    if (!row) {
      row = { category, count: 0 };
      group.categoryMap.set(category, row);
      group.categories.push(row);
    }
    row.count++;
  }
  groups.sort((a, b) => compareEffectGroupLabels(a.label, b.label));
  return groups;
}

function visibleEffects() {
  let filtered = state.effects.filter((item) => {
    if (state.effectCategory !== "all") {
      const category = effectCategoryKey(item);
      if (state.effectCategory === "__favorites__") {
        if (!effectIsFavorite(item.matchName)) return false;
      } else if (state.effectCategory === "__uncategorized__") {
        if (category) return false;
      } else if (effectGroupLabel(item) + "\u0000" + category !== state.effectCategory) {
        return false;
      }
    }
    return true;
  });
  filtered = filtered.filter((item) => {
    if (state.effectRenderFilter === "rendered") return effectHasPreview(item);
    if (state.effectRenderFilter === "pending") return !effectHasPreview(item);
    return true;
  });
  return searchItemsForHub(filtered, state.effectQuery, "effect");
}
function effectCategoryRow(id, label, count) {
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  const active = state.effectCategory === id;
  button.className =
    "category-item" + (id === "__favorites__" ? " favorite-category" : "") + (active ? " active" : "");
  const text = document.createElement("span");
  text.className = "category-label";
  text.textContent = label;
  const badge = document.createElement("span");
  badge.className = "category-count";
  badge.textContent = String(count);
  button.appendChild(text);
  button.appendChild(badge);
  button.addEventListener("click", () => {
    state.effectCategory = id;
    if (id === "__favorites__") {
      /* 收藏是「分类选择」：显示全部收藏，清掉搜索 */
      state.effectQuery = "";
      const search = $("effectSearch");
      if (search) search.value = "";
    }
    paintEffectsLibrary();
  });
  li.appendChild(button);
  return li;
}

function renderEffectCategories(groups) {
  const list = $("effectCategoryList");
  if (!list) return;
  const available = new Set(["all", "__uncategorized__", "__favorites__"]);
  for (const group of groups) {
    for (const row of group.categories) {
      available.add(group.label + "\u0000" + row.category);
    }
  }
  if (!available.has(state.effectCategory)) state.effectCategory = "all";

  list.textContent = "";
  list.appendChild(
    effectCategoryRow(
      "__favorites__",
      "收藏",
      state.effects.filter((item) => effectIsFavorite(item.matchName)).length,
    ),
  );
  list.appendChild(effectCategoryRow("all", "全部效果", state.effects.length));
  const uncategorized = state.effects.filter((item) => !effectCategoryKey(item)).length;
  if (uncategorized) {
    list.appendChild(effectCategoryRow("__uncategorized__", "未分类", uncategorized));
  }
  for (const group of groups) {
    const collapsed = !!state.effectGroupCollapsed[group.label];
    list.appendChild(effectGroupHeaderRow(group, collapsed));
    if (collapsed) continue;
    for (const row of group.categories) {
      list.appendChild(
        effectCategoryRow(group.label + "\u0000" + row.category, row.category, row.count),
      );
    }
  }
}

/* 来源分组头：可点击折叠，箭头 ▾（展开）/ ▸（收起），状态持久化在 localStorage */
function effectGroupHeaderRow(group, collapsed) {
  const li = document.createElement("li");
  li.className = "effect-group-toggle";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "category-item category-group-head" + (collapsed ? " collapsed" : "");
  button.setAttribute("aria-expanded", collapsed ? "false" : "true");
  const rendered = group.items.filter((item) => effectHasPreview(item)).length;
  button.title =
    `共 ${group.items.length} 条` + (rendered ? `，已生成 ${rendered} 条` : "");
  const arrow = document.createElement("span");
  arrow.className = "group-arrow";
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "▾";
  const label = document.createElement("span");
  label.className = "category-label";
  label.textContent = group.label;
  const count = document.createElement("span");
  count.className = "category-count";
  count.textContent = String(group.items.length);
  button.appendChild(arrow);
  button.appendChild(label);
  button.appendChild(count);
  button.addEventListener("click", () => toggleEffectGroupCollapsed(group.label));
  li.appendChild(button);
  return li;
}

function readEffectCollapsedGroups() {
  try {
    const raw = localStorage.getItem(EFFECT_GROUP_COLLAPSED_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    for (const [label, value] of Object.entries(parsed)) {
      if (value) state.effectGroupCollapsed[label] = true;
    }
  } catch {
    /* 本地状态损坏时按全部展开处理 */
  }
}

function saveEffectCollapsedGroups() {
  try {
    const doc = {};
    for (const [label, value] of Object.entries(state.effectGroupCollapsed)) {
      if (value) doc[label] = true;
    }
    localStorage.setItem(EFFECT_GROUP_COLLAPSED_KEY, JSON.stringify(doc));
  } catch {
    /* 持久化失败不影响本次使用 */
  }
}

function toggleEffectGroupCollapsed(label) {
  if (state.effectGroupCollapsed[label]) delete state.effectGroupCollapsed[label];
  else state.effectGroupCollapsed[label] = true;
  saveEffectCollapsedGroups();
  /* 只重绘分类栏：折叠不影响网格，避免 1000+ 张卡片跟着重建 */
  renderEffectCategories(effectGroups());
}

function effectSpritePosition(item) {
  const cellSize = Math.max(1, Number(item.cellSize) || 720);
  const columns = Math.max(1, Number(item.columns) || 1);
  const rows = Math.max(1, Number(item.rows) || 1);
  const x = Number(item.x) || 0;
  const y = Number(item.y) || 0;
  const posX = columns > 1 ? (x / cellSize / (columns - 1)) * 100 : 0;
  const posY = rows > 1 ? (y / cellSize / (rows - 1)) * 100 : 0;
  return {
    size: `${columns * 100}% ${rows * 100}%`,
    position: `${posX.toFixed(4)}% ${posY.toFixed(4)}%`,
  };
}

/* 内置是 8×8 整网、插件是单行 8 格：用背景百分比裁切，格子永远精确等于缩略框 */
function applyEffectPreview(preview, item, frameIndex) {
  if (!preview) return;
  const framePattern = String((item && item.framePattern) || "");
  const webpSequence = item && (item.format === "webp-sequence" || /\.webp$/i.test(framePattern));
  if (item.webpSrc || webpSequence) {
    preview.style.backgroundSize = "cover";
    preview.style.backgroundPosition = "center";
    const stillFrame = Number(item.stillFrame) || 0;
    const source = Number(frameIndex) === stillFrame && item.stillSrc
      ? item.stillSrc
      : (frameUrl(item, frameIndex) || item.stillSrc || item.webpSrc);
    const sourceUrl = source && /^(?:file|data):/i.test(String(source))
      ? source
      : toFileUrl(source);
    if (sourceUrl) preview.style.backgroundImage = `url("${sourceUrl}")`;
    return;
  }
  const slice = effectSpritePosition(item);
  preview.style.backgroundSize = slice.size;
  preview.style.backgroundPosition = slice.position;
  const url = frameUrl(item, frameIndex);
  if (url) preview.style.backgroundImage = `url("${url}")`;
}

function bindEffectHoverPreview(card, preview, item) {
  if (item.webpSrc) {
    const image = document.createElement("img");
    image.className = "effect-preview-webp";
    image.alt = "";
    image.loading = "lazy";
    preview.appendChild(image);
    let timer = null;
    function stop() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      image.classList.remove("playing");
      if (image.getAttribute("src")) image.removeAttribute("src");
      if (state.effectHoverStop === stop) state.effectHoverStop = null;
    }
    if (item.animated && Number(item.frames) > 1) {
      card.addEventListener("mouseenter", () => {
        if (state.effectHoverStop && state.effectHoverStop !== stop) state.effectHoverStop();
        state.effectHoverStop = stop;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          image.onload = () => image.classList.add("playing");
          image.src = toFileUrl(item.webpSrc);
        }, 220);
      });
      card.addEventListener("mouseleave", stop);
    }
    return;
  }
  if (!item.animated || Number(item.frames) <= 1 || !item.framePattern) return;
  const frames = Math.max(1, Number(item.frames) || 1);
  const fps = Math.max(1, Number(item.fps) || 12);
  const delay = Math.max(40, Math.round(1000 / fps));
  const stillFrame = Math.min(frames - 1, Math.max(0, Number(item.stillFrame) || 0));
  const frameNodes = [];
  let preloaded = false;
  let timer = null;

  function preload() {
    if (preloaded) return;
    preloaded = true;
    for (let i = 0; i < frames; i++) {
      const node = new Image();
      node.src = frameUrl(item, i);
      frameNodes.push(node);
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    applyEffectPreview(preview, item, stillFrame);
    if (state.effectHoverStop === stop) state.effectHoverStop = null;
  }

  card.addEventListener("mouseenter", () => {
    if (state.effectHoverStop && state.effectHoverStop !== stop) state.effectHoverStop();
    state.effectHoverStop = stop;
    preload();
    if (timer) clearInterval(timer);
    let index = 0;
    applyEffectPreview(preview, item, index);
    timer = setInterval(() => {
      index = (index + 1) % frames;
      applyEffectPreview(preview, item, index);
    }, delay);
  });
  card.addEventListener("mouseleave", stop);
}

function bindEffectFavoriteButton(thumb, item) {
  const active = effectIsFavorite(item.matchName);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card-favorite-toggle" + (active ? " active" : "");
  button.dataset.matchName = String(item.matchName || "");
  button.setAttribute("aria-pressed", active ? "true" : "false");
  button.title = active ? "取消收藏" : "收藏";
  button.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.9z"/></svg>';
  button.addEventListener("pointerdown", (event) => event.stopPropagation());
  button.addEventListener("click", async (event) => {
    event.stopPropagation();
    await toggleEffectFavorite(item);
  });
  button.addEventListener("dblclick", (event) => event.stopPropagation());
  thumb.appendChild(button);
}

function setEffectSelected(item, selected) {
  const matchName = String((item && item.matchName) || "");
  if (!matchName || !item.renderable) return;
  if (selected) state.effectSelection.set(matchName, item);
  else state.effectSelection.delete(matchName);
  updateEffectSelectionUI();
  setStatus(
    state.effectSelection.size
      ? `已选择 ${state.effectSelection.size} 个效果`
      : "已清空效果选择",
  );
}

function toggleEffectSelected(item) {
  if (!item || !item.renderable) return;
  setEffectSelected(item, !effectIsSelected(item.matchName));
}

function bindEffectSelectCheckbox(thumb, item) {
  if (!item.renderable) return;
  const label = document.createElement("label");
  label.className = "card-select";
  label.title = "选择这个效果用于渲染";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = effectIsSelected(item.matchName);
  box.setAttribute("aria-label", "选择 " + effectDisplayName(item));
  label.appendChild(box);
  const swallow = (event) => event.stopPropagation();
  label.addEventListener("pointerdown", swallow);
  label.addEventListener("click", swallow);
  label.addEventListener("dblclick", swallow);
  box.addEventListener("change", () => setEffectSelected(item, box.checked));
  thumb.appendChild(label);
}

async function toggleEffectFavorite(item) {
  const matchName = String((item && item.matchName) || "");
  if (!matchName) return;
  if (!hubHas("toggleEffectFavorite")) {
    setStatus("主进程尚未提供效果收藏接口", true);
    return;
  }
  let result = null;
  try {
    result = await window.hub.toggleEffectFavorite(matchName);
  } catch {
    result = null;
  }
  if (!result || !result.ok) {
    setStatus("收藏失败：" + ((result && result.reason) || "未知原因"), true);
    return;
  }
  applyEffectFavorites(result.items);
  if (state.effectCategory === "__favorites__") {
    paintEffectsLibrary();
  } else {
    updateEffectFavoriteButtons();
    renderEffectCategories(effectGroups());
  }
  setStatus(
    result.favorite
      ? `已收藏「${effectDisplayName(item)}」`
      : `已取消收藏「${effectDisplayName(item)}」`,
  );
}

function selectUnrenderedEffects() {
  const candidates = visibleEffects().filter(
    (item) => item.renderable && !item.hasPreview && item.status === "pending",
  );
  if (!candidates.length) {
    setStatus("当前筛选下没有待渲染的效果", true);
    return;
  }
  for (const item of candidates) {
    state.effectSelection.set(String(item.matchName || ""), item);
  }
  updateEffectSelectionUI();
  setStatus(`已选择 ${candidates.length} 个待渲染效果`);
}

function selectAllVisibleEffects() {
  const candidates = visibleEffects().filter((item) => item.renderable);
  if (!candidates.length) {
    setStatus("当前筛选下没有可选择的效果", true);
    return;
  }
  for (const item of candidates) {
    state.effectSelection.set(String(item.matchName || ""), item);
  }
  updateEffectSelectionUI();
  setStatus(`已全选当前筛选的 ${candidates.length} 个效果`);
}

function clearEffectLibrarySelection() {
  if (!state.effectSelection.size) return;
  state.effectSelection.clear();
  updateEffectSelectionUI();
  setStatus("已清空效果选择");
}

/* 与渲染页「选择效果」共用同一个启动接口（预览渲染流程） */
async function renderSelectedEffects() {
  const items = [...state.effectSelection.values()];
  if (!items.length) return;
  handoffToPreview("effect", {
    items: items.map(effectPlanItem),
    entry: { view: "effects" },
  });
}

async function renderSingleEffect(item) {
  if (!item || !item.renderable) {
    setStatus("这个效果不能预览渲染", true);
    return;
  }
  handoffToPreview("effect", {
    items: [effectPlanItem(item)],
    entry: { view: "effects" },
    /* 单独渲染承诺强制重渲：绕过已生成预览与黑名单 */
    force: true,
  });
}

/* 右键「手动调参…」：种入这一条并直接展开调参 */
function openEffectTuning(item) {
  if (!item) return;
  handoffToPreview("effect", {
    items: [effectPlanItem(item)],
    entry: { view: "effects" },
    manualTuning: true,
    /* 调参后要按新参数重渲，已生成的条目不能跳过 */
    force: true,
  });
}

async function clearEffectRender(item) {
  if (!item || !item.generated) return;
  if (!hubHas("clearEffectRender")) {
    setStatus("主进程尚未提供取消渲染接口", true);
    return;
  }
  let result = null;
  try {
    result = await window.hub.clearEffectRender(item.matchName);
  } catch {
    result = null;
  }
  if (!result || !result.ok) {
    setStatus("取消渲染失败：" + ((result && result.reason) || "未知原因"), true);
    return;
  }
  await loadEffects();
  const deleted = Number(result.deleted) || 0;
  setStatus(
    `已取消「${effectDisplayName(item)}」的预览渲染` + (deleted ? `，清理 ${deleted} 个文件` : ""),
  );
}

/* 效果库右键菜单：复用预设库的 #categoryMenu 容器与 menuButton 帮助函数 */
function openEffectMenu(item, x, y) {
  const menu = $("categoryMenu");
  if (!menu) return;
  menu.textContent = "";
  menu.appendChild(menuTitle(effectDisplayName(item)));
  const favorite = effectIsFavorite(item.matchName);
  menu.appendChild(menuButton(favorite ? "取消收藏" : "收藏", favorite, false, () =>
    toggleEffectFavorite(item),
  ));
  if (item.renderable) {
    menu.appendChild(menuButton("预览渲染此条", false, false, () => renderSingleEffect(item)));
  }
  if (item.source === "plugin" || item.manual) {
    menu.appendChild(menuButton("手动调参…", false, false, () => openEffectTuning(item)));
  }
  if (item.generated) {
    menu.appendChild(menuButton("取消渲染", false, true, () => clearEffectRender(item)));
  }
  showCategoryMenu(x, y);
}


/** 手动调参启动的独立 AE 版本；下拉与「渲染」页共用 .ae-version-select，切换时全局同步。 */
function effectCardNode(item) {
  const card = document.createElement("div");
  card.className = "card" + (effectIsSelected(item.matchName) ? " selected" : "");
  card.dataset.matchName = String(item.matchName || "");
  card.setAttribute("role", "button");
  card.setAttribute("tabindex", "0");
  card.setAttribute("aria-pressed", effectIsSelected(item.matchName) ? "true" : "false");

  const name = effectDisplayName(item);
  const category = effectCategoryLabel(item);
  const hasPreview = effectHasPreview(item);
  const frames = Math.max(1, Number(item.frames) || 1);
  const stillFrame = Math.min(frames - 1, Math.max(0, Number(item.stillFrame) || 0));

  const thumb = document.createElement("div");
  thumb.className = "card-thumb";
  let preview = null;
  if (hasPreview && (item.webpSrc || item.framePattern)) {
    preview = document.createElement("div");
    preview.className = "effect-preview";
    applyEffectPreview(preview, item, stillFrame);
    thumb.appendChild(preview);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "placeholder";
    placeholder.textContent = effectStatusLabel(item);
    thumb.appendChild(placeholder);
  }
  if (hasPreview && !item.animated) {
    const dot = document.createElement("span");
    dot.className = "card-static-dot";
    dot.title = "静止帧";
    thumb.appendChild(dot);
  }
  if (preview) bindEffectHoverPreview(card, preview, item);
  bindEffectSelectCheckbox(thumb, item);
  bindEffectFavoriteButton(thumb, item);

  const body = document.createElement("div");
  body.className = "card-body";
  const nameNode = document.createElement("div");
  nameNode.className = "card-name";
  nameNode.textContent = name;
  const categoryNode = document.createElement("div");
  categoryNode.className = "card-category";
  categoryNode.textContent = category;
  body.appendChild(nameNode);
  body.appendChild(categoryNode);
  if (item.manual) {
    const manualBadge = document.createElement("span");
    manualBadge.className = "card-manual-badge" + (item.manualUnverified ? " warning" : "");
    manualBadge.textContent = item.manualUnverified ? "手动⚠" : "手动";
    manualBadge.title = item.manualVerified
      ? "手动覆盖已通过写入验证"
      : item.manualUnverified
        ? "手动覆盖中有参数写入后像素无变化"
        : "使用手动覆盖表，尚未验证写入";
    body.appendChild(manualBadge);
  }

  const statusLabel = hasPreview ? "" : effectStatusLabel(item);
  card.title = [name, String(item.matchName || ""), category, statusLabel]
    .filter(Boolean)
    .join("\n");
  card.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    openEffectMenu(item, event.clientX, event.clientY);
  });
  card.appendChild(thumb);
  card.appendChild(body);
  card.addEventListener("click", (event) => {
    const target = event.target;
    if (target && target.closest && target.closest("button, label, input, a")) return;
    toggleEffectSelected(item);
    showInspector("effect", item);
  });
  card.addEventListener("keydown", (event) => {
    if (event.target !== card) return;
    if (event.key !== "Enter" && event.key !== " " && event.keyCode !== 13 && event.keyCode !== 32) return;
    event.preventDefault();
    toggleEffectSelected(item);
    showInspector("effect", item);
  });
  return card;
}

function paintEffectEmpty(hasData) {
  const empty = $("emptyEffects");
  if (!empty) return;
  const title = document.createElement("p");
  title.className = "empty-title";
  const subs = [];
  if (hasData) {
    title.textContent = "没有符合筛选的效果";
    subs.push("试试清空搜索、切换来源，或者点左侧的「全部效果」。");
  } else {
    title.textContent = "效果库还是空的";
    subs.push("效果预览要到「渲染」页生成，生成后会自动出现在这里。");
    subs.push("内置效果预览随 DreamEngine 面板安装，装好后重启 Hub 就能看到。");
    subs.push("分类会跟随 After Effects 自动同步，不用手动新建。");
  }
  empty.textContent = "";
  empty.appendChild(title);
  for (const text of subs) {
    const sub = document.createElement("p");
    sub.className = "empty-sub";
    sub.textContent = text;
    empty.appendChild(sub);
  }
}

function effectCounts() {
  const counts = (state.effectData && state.effectData.counts) || {};
  const total = Number(counts.total) || state.effects.length;
  const builtin =
    Number(counts.builtin) || state.effects.filter((item) => item.source === "builtin").length;
  const plugin = Number(counts.plugin) || Math.max(0, total - builtin);
  const rendered =
    Number(counts.rendered) || state.effects.filter((item) => effectHasPreview(item)).length;
  const orphaned = Number(counts.orphaned) || 0;
  const categories =
    Number(counts.categories) ||
    new Set(state.effects.map((item) => effectCategoryKey(item)).filter(Boolean)).size;
  return { total, builtin, plugin, rendered, orphaned, categories };
}

function paintEffectSyncButton() {
  const button = $("btnEffectSyncCategories");
  if (!button) return;
  const scanning = !!state.pluginCatalogScanning;
  button.disabled = scanning || anyJobBusy() || !hubHas("scanPluginEffects");
  button.textContent = scanning ? "正在同步…" : "同步 AE 分类";
  const importButton = $("btnEffectPreviewImport");
  const exportButton = $("btnEffectPreviewExport");
  if (importButton) importButton.disabled = scanning || anyJobBusy();
  if (exportButton) exportButton.disabled = scanning || anyJobBusy();
}

function paintEffectsLibrary() {
  const grid = $("effectGrid");
  if (!grid) return;
  if (state.effectHoverStop) state.effectHoverStop();
  const groups = effectGroups();
  renderEffectCategories(groups);
  const items = visibleEffects();

  grid.textContent = "";
  grid.hidden = items.length === 0;
  const empty = $("emptyEffects");
  if (empty) empty.hidden = items.length > 0;
  if (!items.length) paintEffectEmpty(state.effects.length > 0);
  for (const item of items) grid.appendChild(effectCardNode(item));

  $("tabEffectCount").textContent = String(effectCounts().total);
  updateEffectSelectionUI();
  paintEffectSyncButton();
}

async function loadEffects() {
  let data = null;
  if (hubHas("listEffects")) {
    try {
      data = await window.hub.listEffects();
    } catch {
      data = null;
    }
  }
  state.effectData = data && data.ok ? data : null;
  state.effects = data && data.ok && Array.isArray(data.items) ? data.items : [];
  const favorites =
    data && data.ok && Array.isArray(data.favorites)
      ? data.favorites
      : data && data.ok
        ? state.effects.filter((item) => item.favorite).map((item) => item.matchName)
        : [];
  applyEffectFavorites(favorites);
  pruneEffectSelection();
  paintEffectsLibrary();
}

async function refreshEffects() {
  await loadEffects();
  setStatus("已刷新");
}

async function importEffectPreviewPackage() {
  if (!hubHas("importEffectPreviewPackage")) {
    setStatus("主进程尚未提供预览包导入接口", true);
    return;
  }
  setStatus("正在导入效果预览包…");
  try {
    const result = await window.hub.importEffectPreviewPackage();
    if (!result || !result.ok) {
      if (result && result.reason === "cancelled") {
        setStatus("已取消导入");
        return;
      }
      setStatus("导入失败：" + String((result && (result.detail || result.reason)) || "未知原因"), true);
      return;
    }
    await loadEffects();
    setStatus(`已导入 ${result.added} 条效果预览，覆盖 ${result.replaced} 条`);
  } catch (error) {
    setStatus("导入失败：" + String((error && error.message) || error), true);
  }
}

function effectExportPluginEntries() {
  const counts = new Map();
  const items = (state.effectData && state.effectData.items) || [];
  for (const item of items) {
    if (!item || !item.hasPreview) continue;
    const plugin = String(item.plugin || "其它插件");
    counts.set(plugin, (counts.get(plugin) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "zh-CN"));
}

function openEffectExportDialog() {
  const entries = effectExportPluginEntries();
  if (!entries.length) {
    setStatus("当前没有可导出的效果预览", true);
    return;
  }
  const list = $("effectExportPluginList");
  list.textContent = "";
  for (const [plugin, count] of entries) {
    const label = document.createElement("label");
    label.className = "effect-export-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = plugin;
    input.checked = true;
    const name = document.createElement("span");
    name.textContent = plugin;
    const total = document.createElement("span");
    total.textContent = `${count} 条`;
    label.appendChild(input);
    label.appendChild(name);
    label.appendChild(total);
    list.appendChild(label);
  }
  $("effectExportDialog").hidden = false;
}

function closeEffectExportDialog() {
  const dialog = $("effectExportDialog");
  if (dialog) dialog.hidden = true;
}

function selectedEffectExportPlugins() {
  return [...document.querySelectorAll("#effectExportPluginList input:checked")]
    .map((input) => input.value);
}

async function exportEffectPreviewPackage() {
  if (!hubHas("exportEffectPreviewPackage")) {
    setStatus("主进程尚未提供预览包导出接口", true);
    return;
  }
  const plugins = selectedEffectExportPlugins();
  if (!plugins.length) {
    setStatus("请选择至少一个插件", true);
    return;
  }
  closeEffectExportDialog();
  setStatus("正在导出效果预览包…");
  try {
    const result = await window.hub.exportEffectPreviewPackage({ plugins });
    if (!result || !result.ok) {
      if (result && result.reason === "cancelled") {
        setStatus("已取消导出");
        return;
      }
      setStatus("导出失败：" + String((result && (result.detail || result.reason)) || "未知原因"), true);
      return;
    }
    setStatus(`已导出 ${result.items} 条效果预览，共 ${result.files} 个文件`);
  } catch (error) {
    setStatus("导出失败：" + String((error && error.message) || error), true);
  }
}

async function syncEffectCategories() {
  if (state.pluginCatalogScanning) return;
  if (!hubHas("scanPluginEffects")) {
    setStatus("主进程尚未提供扫描插件目录接口", true);
    return;
  }
  setStatus("正在同步 AE 分类…");
  state.pluginCatalogScanning = true;
  try {
    const started = await window.hub.scanPluginEffects({});
    if (!started || !started.ok) {
      setStatus("扫描启动失败：" + ((started && started.reason) || "未知原因"), true);
      return;
    }
    let phase = "";
    let message = "";
    for (let i = 0; i < 300; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const snap = await window.hub.pluginEffectsSnapshot();
      const st = (snap && snap.state) || snap || {};
      phase = String(st.phase || "");
      message = String(st.message || "");
      if (phase === "done" || phase === "failed" || phase === "cancelled") break;
    }
    await refreshPluginCatalog();
    await loadEffects();
    if (phase === "done") {
      setStatus("插件目录已同步");
    } else if (phase === "failed") {
      setStatus("同步 AE 分类失败：" + (message || "扫描进程报告失败，详见日志"), true);
    } else if (phase === "cancelled") {
      setStatus("同步 AE 分类已取消", true);
    } else {
      setStatus("同步 AE 分类超时（10 分钟），请重试或查看日志", true);
    }
  } catch (error) {
    setStatus("同步 AE 分类失败：" + String((error && error.message) || error), true);
  } finally {
    state.pluginCatalogScanning = false;
    paintEffectsLibrary();
  }
}

/* ---------- 渲染页 ---------- */

async function refreshAeState() {
  const snap = await window.hub.snapshot();
  state.snapshot = snap;
  const badge = $("aeState");
  if (badge) {
    const ae = snap.ae || {};
    const selected = (ae.installed || []).find((item) => item.exe === ae.exe);
    badge.textContent = ae.running
      ? "After Effects 运行中"
      : selected
        ? (selected.version ? "After Effects " + selected.version : selected.name)
        : "未检测到 After Effects";
  }
  fillSettings(snap);
  return snap;
}

function closeRenderLog() {
  $("renderLogDialog").hidden = true;
}

async function renderSinglePreset(item) {
  if (!item || !item.path) return;
  handoffToPreview("preset", {
    items: [
      {
        key: item.path,
        name: item.name || item.path.split(/[\\/]/).pop() || item.path,
        meta: [item.external ? "AE 预设" : "我的预设", item.rendered ? "已生成" : "未生成"].join(" · "),
        status: item.rendered ? "rendered" : "pending",
        presetPath: item.path,
        previewKey: item.previewKey,
        fps: Number(item.fps) || 0,
        cellSize: Number(item.cellSize) || 720,
        format: String(item.format || "png"),
      },
    ],
    entry: { view: "presets" },
    /* 单独渲染承诺强制重渲：绕过已生成预览与黑名单 */
    force: true,
  });
}

/* ---------- 插件效果预览 ---------- */

/* ---------- 插件目录 / 选择效果 ---------- */

const EFFECT_STATUS = {
  pending: { label: "待渲染", className: "pending" },
  rendered: { label: "已生成", className: "rendered" },
  blacklisted: { label: "已跳过", className: "skipped" },
  excluded: { label: "不可渲染", className: "blocked" },
  no_preview: { label: "不可渲染", className: "blocked" },
};

const EFFECT_REASONS = {
  pseudo: "伪效果",
  obsolete: "已过时",
  no_category: "没有分类",
  poor_preview: "预览效果差",
  crash: "渲染崩溃",
  render_error: "渲染报错",
  render_timeout: "渲染超时",
  ae_dialog: "AE 报错",
};

function effectDisplayName(item) {
  return item.displayName || item.nameZh || item.nameEn || item.matchName || "(未命名效果)";
}

function effectReasonLabel(item) {
  if (!item || !item.reason) return "";
  return EFFECT_REASONS[item.reason] || String(item.reason);
}

function catalogItems() {
  return (state.pluginCatalog && state.pluginCatalog.items) || [];
}

async function refreshPluginCatalog() {
  let catalog = null;
  if (hubHas("pluginEffectsCatalog")) {
    try {
      catalog = await window.hub.pluginEffectsCatalog();
    } catch {
      catalog = null;
    }
  }
  state.pluginCatalog = catalog && catalog.ok ? catalog : null;
  paintSyncStatus();
}

/* ---------- 设置页 ---------- */

/* 设置页的「打开目录」按钮：路径放 dataset 和 title，界面上不再铺长路径 */
function setRevealTarget(id, dir) {
  const node = $(id);
  if (!node) return;
  node.dataset.path = dir || "";
  node.title = dir ? "打开 " + dir : "";
}

function revealSettingPath(id) {
  const node = $(id);
  const target = (node && node.dataset.path) || "";
  if (!target) {
    setStatus("没有可打开的目录", true);
    return;
  }
  window.hub.reveal(target);
}

/* ---------- 重装 AE 面板 ---------- */

function setPanelReinstallStatus(text, isError) {
  const node = $("setPanelReinstallStatus");
  if (!node) return;
  node.textContent = window.AEV_HubI18n ? window.AEV_HubI18n.t(text) : text;
  node.style.color = isError ? "var(--danger)" : "";
}

function openPanelReinstallDialog() {
  if (state.panelReinstalling) return;
  const dialog = $("panelReinstallDialog");
  if (!dialog) return;
  dialog.hidden = false;
  $("panelReinstallCancel").focus();
}

function closePanelReinstallDialog() {
  const dialog = $("panelReinstallDialog");
  if (!dialog || dialog.hidden) return;
  dialog.hidden = true;
}

function panelReinstallFailureText(result) {
  const reason = String((result && result.reason) || "");
  const detail = String((result && result.detail) || "").trim();
  if (reason === "busy") return "已有重装任务正在进行";
  if (reason === "source_missing") return "找不到 Hub 自带的面板资源，请重新安装 Hub";
  if (reason === "unsupported_platform") return "仅支持在 Windows 上重装 AE 面板";
  if (reason === "timeout") return "重装超时，请关闭 After Effects 后重试";
  if (reason === "installer_failed" && !detail) return "重装失败，请关闭 After Effects 后重试";
  return "重装失败：" + (detail || reason || "未知原因");
}

async function confirmPanelReinstall() {
  if (state.panelReinstalling) return;
  closePanelReinstallDialog();
  if (!hubHas("reinstallPanel")) {
    setPanelReinstallStatus("当前 Hub 版本不支持重装面板", true);
    setStatus("当前 Hub 版本不支持重装面板", true);
    return;
  }
  state.panelReinstalling = true;
  const button = $("btnReinstallPanel");
  if (button) {
    button.disabled = true;
    button.textContent = window.AEV_HubI18n ? window.AEV_HubI18n.t("正在重装…") : "正在重装…";
  }
  setPanelReinstallStatus("正在重装 AE 面板…");
  setStatus("正在重装 AE 面板…");
  try {
    const result = await window.hub.reinstallPanel();
    if (result && result.ok) {
      setPanelReinstallStatus("面板已重装");
      setStatus("AE 面板已重装，重新打开 AE 面板即可生效");
      try {
        await refreshAeState();
      } catch {
        /* 刷新快照失败不影响重装结果 */
      }
    } else {
      const message = panelReinstallFailureText(result);
      setPanelReinstallStatus(message, true);
      setStatus(message, true);
    }
  } catch (error) {
    const message = "重装失败：" + String((error && error.message) || error);
    setPanelReinstallStatus(message, true);
    setStatus(message, true);
  } finally {
    state.panelReinstalling = false;
    if (button) {
      button.disabled = false;
      button.textContent = "重装 AE 面板";
    }
  }
}

function formatSyncTime(iso) {
  const time = Date.parse(String(iso || ""));
  if (!Number.isFinite(time)) return "";
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* 同步结果直接写在按钮下面，点完不用再去底部状态栏找 */
function paintSyncStatus() {
  const presetNode = $("setPresetSync");
  if (presetNode) {
    const catalog = state.presetCatalog;
    const count = catalog ? Number(catalog.count) || 0 : 0;
    presetNode.textContent = count
      ? `${count} 个 · ${formatSyncTime(catalog.scannedAt) || "已同步"}`
      : "尚未同步";
  }
  const effectNode = $("setEffectSync");
  if (effectNode) {
    const catalog = state.pluginCatalog;
    const count = catalog && Array.isArray(catalog.items) ? catalog.items.length : 0;
    effectNode.textContent = count
      ? `${count} 条效果 · ${formatSyncTime(catalog.scannedAt) || "已同步"}`
      : "尚未同步";
  }
}

function paintAeInstallations(ae) {
  const list = $("aeInstallations");
  if (!list) return;
  list.replaceChildren();
  const current = pathKey(ae.exe);
  const pinned = pathKey(ae.manualExe);
  function append(parent, tag, cls, text) {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    parent.appendChild(node);
    return node;
  }
  const rows = [...(ae.installed || []), ...(ae.missing || []).map((exe) => ({ exe, missing: true }))];
  for (const item of rows) {
    const active = current === pathKey(item.exe);
    const isDefault = pinned === pathKey(item.exe);
    const row = append(list, "div", "ae-install" + (active ? " active" : item.missing ? " missing" : ""));
    row.setAttribute("role", "listitem");
    const heading = append(row, "div", "ae-install-heading");
    const label = item.version ? "After Effects " + item.version : item.name || "After Effects";
    append(heading, "span", "", label);
    if (item.missing) append(heading, "span", "ae-badge", "文件不存在");
    if (isDefault) append(heading, "span", "ae-badge", "默认");
    else if (active) append(heading, "span", "ae-badge", "使用中");
    if (!item.missing) append(heading, "span", "ae-source", item.saved ? "已保存" : "自动检测");
    append(row, "code", "ae-install-path", item.exe);
    const actions = append(row, "div", "ae-actions");
    if (!isDefault && !item.missing) {
      const use = append(actions, "button", "btn ghost", "设为默认");
      use.addEventListener("click", () => changeAe("setDefaultAe", item.exe));
    }
    const remove = append(actions, "button", "btn ghost ae-remove", "移除");
    remove.title = "从列表移除，不会卸载 AE";
    remove.addEventListener("click", () => changeAe("removeAePath", item.exe));
  }
  if (!rows.length) append(list, "div", "ae-empty", "未检测到 After Effects");
  $("setAeExe").textContent = pinned && !ae.manualValid
    ? "默认路径不可用，已恢复自动检测"
    : pinned ? "预设和效果分类跟随默认版本" : "自动检测";
  $("btnClearAeExe").hidden = !pinned;
}

function fillSettings(snap) {
  const ext = snap.ext || {};
  $("extVersion").textContent = ext.version ? "v" + ext.version : "";
  $("setExtVersion").textContent = ext.installed
    ? "已安装" + (ext.version ? " v" + ext.version : "")
    : "未安装（请先跑安装包）";
  setRevealTarget("btnOpenExt", ext.extDir);

  const ae = snap.ae || {};
  paintAeInstallations(ae);
  const permissionNode = $("setAeScriptPermission");
  if (permissionNode) {
    const permission = ext.aeScriptPermission;
    if (!permission || !permission.status) {
      permissionNode.textContent = "未检测";
      permissionNode.title = "";
    } else if (permission.status === "enabled") {
      permissionNode.textContent = "已开启";
      permissionNode.title = permission.checkedAt ? "检测时间：" + permission.checkedAt : "";
    } else if (permission.status === "disabled") {
      const versions = (Array.isArray(permission.items) ? permission.items : [])
        .filter((item) => item && item.enabled === false)
        .map((item) => item.version)
        .filter(Boolean)
        .join("、");
      permissionNode.textContent = "未开启" + (versions ? "（AE " + versions + "）" : "");
      permissionNode.title = "After Effects → 编辑 → 首选项 → 脚本与表达式 → 允许脚本写入文件和访问网络";
    } else {
      permissionNode.textContent = "未知";
      permissionNode.title = "启动一次 After Effects 后再重新安装以检测";
    }
  }
  $("setPresets").textContent = snap.paths.presets;
  const presetSize = (snap.paths && snap.paths.presetSize) || { bytes: 0, files: 0 };
  $("setPresetSize").textContent =
    (presetSize.bytes ? formatSize(presetSize.bytes) : "0 B") +
    ` · ${presetSize.files || 0} 个文件`;
  setRevealTarget("btnOpenBg", snap.paths.backgrounds);
  setRevealTarget("btnOpenProbe", snap.paths.probe);

  $("setPreviewRoot").textContent = snap.paths.previewRoot || "—";
  const previewSize = (snap.paths && snap.paths.previewSize) || { bytes: 0, files: 0 };
  $("setPreviewSize").textContent = (previewSize.bytes ? formatSize(previewSize.bytes) : "0 B") + ` · ${previewSize.files || 0} 个文件`;
  const guardNode = $("setAeGuard");
  if (guardNode) {
    guardNode.checked =
      window.PreviewFlow && window.PreviewFlow.aeGuardEnabled
        ? window.PreviewFlow.aeGuardEnabled()
        : true;
  }
  paintSyncStatus();
}

function applyTheme(theme) {
  const value = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = value;
  const select = $("setTheme");
  if (select) select.value = value;
}

async function setTheme(theme) {
  if (!hubHas("setTheme")) {
    setStatus("主进程尚未提供主题设置接口", true);
    return;
  }
  const result = await window.hub.setTheme(theme);
  if (!result || !result.ok) {
    setStatus("保存主题失败：" + ((result && result.reason) || "未知原因"), true);
    return;
  }
  applyTheme(theme);
  setStatus(theme === "light" ? "已切换为浅色主题" : "已切换为深色主题");
}

function applyCardStyle(cardStyle) {
  const value = cardStyle === "overlay" ? "overlay" : "below";
  document.documentElement.dataset.cardStyle = value;
  const select = $("setCardStyle");
  if (select) select.value = value;
}

async function setCardStyle(cardStyle) {
  if (!hubHas("setCardStyle")) {
    setStatus("主进程尚未提供卡片呈现方式设置接口", true);
    return;
  }
  const result = await window.hub.setCardStyle(cardStyle);
  if (!result || !result.ok) {
    setStatus("保存卡片呈现方式失败：" + ((result && result.reason) || "未知原因"), true);
    return;
  }
  applyCardStyle(cardStyle);
  setStatus(cardStyle === "overlay" ? "已切换为卡片内显示" : "已切换为卡片下方显示");
}

/* 面板没有设置页：语言偏好存在共享的 ui_prefs.json，由 Hub 读写 */
async function refreshUiPrefs() {
  const select = $("setPanelLang");
  if (!select || !hubHas("readUiPrefs")) return;
  try {
    const prefs = await window.hub.readUiPrefs();
    const lang = (prefs && prefs.panelLang) || "zh";
    select.value = lang;
    applyTheme(prefs && prefs.theme);
    applyCardStyle(prefs && prefs.cardStyle);
    $("setPanelNav").value = prefs && prefs.panelNav === "classic" ? "classic" : "orbit";
    if (window.AEV_HubI18n) window.AEV_HubI18n.setLanguage(lang);
  } catch {
    select.value = "zh";
    applyTheme("dark");
    applyCardStyle("below");
    if (window.AEV_HubI18n) window.AEV_HubI18n.setLanguage("zh");
  }
}

async function setPanelLanguage(lang) {
  if (!hubHas("setPanelLanguage")) {
    setStatus("主进程尚未提供面板语言设置接口", true);
    return;
  }
  const result = await window.hub.setPanelLanguage(lang);
  if (!result || !result.ok) {
    setStatus("保存面板语言失败：" + ((result && result.reason) || "未知原因"), true);
    return;
  }
  if (window.AEV_HubI18n) window.AEV_HubI18n.setLanguage(lang);
  setStatus(lang === "en" ? "Interface language changed to English. Reopen the panel to apply it." : "界面语言已改为中文，重新打开面板后生效");
}

function chooseAeExe() {
  return changeAe("chooseAeExe");
}

function clearAeExe() {
  return changeAe("clearAeExe");
}

async function changeAe(action, exe) {
  if (!hubHas(action)) {
    setStatus("主进程尚未提供 AE 路径设置接口", true);
    return;
  }
  const manager = $("aeManager");
  if (manager.inert) return;
  if (anyJobBusy()) {
    setStatus("请等待当前 AE 任务结束后再管理安装路径", true);
    return;
  }
  manager.inert = true;
  try {
    const result = await window.hub[action](exe);
    if (!result || !result.ok) {
      if (result && result.reason === "cancelled") {
        setStatus("已取消选择 AfterFX.exe");
        return;
      }
      const messages = {
        busy: "请等待当前 AE 任务结束后再管理安装路径",
        invalid_ae_exe: "请选择名为 AfterFX.exe 的文件",
        not_found: "所选文件不存在",
      };
      const reason = String((result && result.reason) || "");
      setStatus("保存 AE 路径失败：" + (messages[reason] || reason || "未知原因"), true);
      return;
    }
    await refreshAeSelection();
    const messages = {
      chooseAeExe: result.duplicate ? "该路径已在列表中" : "已添加 AE",
      setDefaultAe: "已更新默认 AE",
      removeAePath: "已移除 AE 路径",
      rescanAe: "已重新检测 AE",
      clearAeExe: "已恢复自动检测 AE",
    };
    setStatus(messages[action]);
  } catch (error) {
    setStatus("保存 AE 路径失败：" + String((error && error.message) || error), true);
  } finally {
    manager.inert = false;
  }
}

async function refreshAeSelection() {
  const previous = state.snapshot?.ae?.exe;
  const snap = await refreshAeState();
  const changed = pathKey(previous) !== pathKey(snap.ae.exe);
  if (changed) {
    if (state.presetCategory.startsWith("ae:")) state.presetCategory = "all";
    state.effectCategory = "all";
  }
  window.PreviewFlow?.setDefaultAe(snap.ae.exe, previous);
  await Promise.all([loadPresets(), refreshPluginCatalog(), loadEffects()]);
}

async function choosePreviewRoot() {
  if (!hubHas("choosePreviewRoot")) {
    setStatus("主进程尚未提供预览目录设置接口", true);
    return;
  }
  if (anyJobBusy()) {
    setStatus("请先停止当前渲染任务，再切换预览目录", true);
    return;
  }
  try {
    const result = await window.hub.choosePreviewRoot();
    if (!result || !result.ok) {
      if (result && result.reason === "cancelled") {
        setStatus("已取消切换预览目录");
        return;
      }
      const messages = {
        busy: "有渲染任务正在运行，请先停止",
        nested_root: "新目录不能位于当前预览目录内部，也不能反向包含当前目录",
        target_unavailable: "目标目录不可用",
      };
      const reason = String((result && result.reason) || "");
      const detail = String((result && result.detail) || "");
      setStatus("切换预览目录失败：" + (messages[reason] || detail || reason || "未知原因"), true);
      return;
    }
    await refreshAeState();
    await loadPresets();
    await loadEffects();
    setStatus(`预览产物目录已切换到 ${result.root}`);
  } catch (error) {
    setStatus("切换预览目录失败：" + String((error && error.message) || error), true);
  }
}

async function resetPreviewRoot() {
  if (!hubHas("resetPreviewRoot")) {
    setStatus("主进程尚未提供恢复默认预览目录接口", true);
    return;
  }
  if (anyJobBusy()) {
    setStatus("请先停止当前渲染任务，再恢复默认预览目录", true);
    return;
  }
  try {
    const result = await window.hub.resetPreviewRoot();
    if (!result || !result.ok) {
      const messages = {
        busy: "有渲染任务正在运行，请先停止",
        migration_failed: "迁移预览文件失败",
      };
      const reason = String((result && result.reason) || "");
      const detail = String((result && result.detail) || "");
      setStatus("恢复默认预览目录失败：" + (messages[reason] || detail || reason || "未知原因"), true);
      return;
    }
    await refreshAeState();
    await loadPresets();
    await loadEffects();
    setStatus(`已恢复默认预览目录：${$("setPreviewRoot").textContent}`);
  } catch (error) {
    setStatus("恢复默认预览目录失败：" + String((error && error.message) || error), true);
  }
}

async function choosePresetRoot() {
  if (!hubHas("choosePresetRoot")) {
    setStatus("主进程尚未提供预设目录设置接口", true);
    return;
  }
  if (anyJobBusy()) {
    setStatus("请先停止当前渲染任务，再切换预设目录", true);
    return;
  }
  try {
    const result = await window.hub.choosePresetRoot();
    if (!result || !result.ok) {
      if (result && result.reason === "cancelled") {
        setStatus("已取消切换预设目录");
        return;
      }
      const messages = {
        busy: "有渲染任务正在运行，请先停止",
        empty_root: "目录路径无效",
        nested_root: "新目录不能位于当前预设目录内部，也不能反向包含当前目录",
        target_not_empty: "目标目录必须为空",
        target_unavailable: "目标目录不可用",
        source_unavailable: "当前预设目录不可用",
        migration_failed: "迁移预设文件失败",
        settings_write_failed: "保存预设目录设置失败",
      };
      const reason = String((result && result.reason) || "");
      const detail = String((result && result.detail) || "");
      setStatus("切换预设目录失败：" + (messages[reason] || detail || reason || "未知原因"), true);
      return;
    }
    await refreshAeState();
    await loadPresets({ skipSync: true });
    setStatus(
      result.cleanupWarning
        ? `预设库目录已切换到 ${result.root}；旧目录未能完全清理：${result.cleanupWarning}`
        : `预设库目录已切换到 ${result.root}`,
      !!result.cleanupWarning,
    );
  } catch (error) {
    setStatus("切换预设目录失败：" + String((error && error.message) || error), true);
  }
}

async function resetPresetRoot() {
  if (!hubHas("resetPresetRoot")) {
    setStatus("主进程尚未提供恢复默认预设目录接口", true);
    return;
  }
  if (anyJobBusy()) {
    setStatus("请先停止当前渲染任务，再恢复默认预设目录", true);
    return;
  }
  try {
    const result = await window.hub.resetPresetRoot();
    if (!result || !result.ok) {
      const messages = {
        busy: "有渲染任务正在运行，请先停止",
        target_not_empty: "默认预设目录不是空目录，无法自动迁回",
        migration_failed: "迁移预设文件失败",
        settings_write_failed: "保存预设目录设置失败",
      };
      const reason = String((result && result.reason) || "");
      const detail = String((result && result.detail) || "");
      setStatus("恢复默认预设目录失败：" + (messages[reason] || detail || reason || "未知原因"), true);
      return;
    }
    await refreshAeState();
    await loadPresets({ skipSync: true });
    setStatus(
      result.cleanupWarning
        ? `已恢复默认预设目录：${$("setPresets").textContent}；旧目录未能完全清理：${result.cleanupWarning}`
        : `已恢复默认预设目录：${$("setPresets").textContent}`,
      !!result.cleanupWarning,
    );
  } catch (error) {
    setStatus("恢复默认预设目录失败：" + String((error && error.message) || error), true);
  }
}

/* ---------- 绑定 ---------- */

/* 卡片 3D 聚焦：指针在卡片上移动时轻微倾斜并跟随高光，离开后回正。
   用事件委托绑在网格上，卡片重建后无需重新绑定。 */
function bindCardTilt(grid) {
  if (!grid) return;
  let active = null;
  let frame = 0;

  const reset = (card) => {
    if (!card) return;
    card.style.removeProperty("--tilt-x");
    card.style.removeProperty("--tilt-y");
  };

  grid.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    const target = event.target instanceof Element ? event.target : null;
    const card = target && target.closest(".card");
    if (!card || card.parentElement !== grid) return;
    if (active && active !== card) reset(active);
    active = card;
    const rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      card.style.setProperty("--tilt-x", `${(-py * 8).toFixed(2)}deg`);
      card.style.setProperty("--tilt-y", `${(px * 10).toFixed(2)}deg`);
      card.style.setProperty("--glare-x", `${((px + 0.5) * 100).toFixed(1)}%`);
      card.style.setProperty("--glare-y", `${((py + 0.5) * 100).toFixed(1)}%`);
    });
  });

  grid.addEventListener("pointerout", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const card = target && target.closest(".card");
    if (!card || card.parentElement !== grid) return;
    if (card.contains(event.relatedTarget)) return;
    reset(card);
    if (active === card) active = null;
  });

  grid.addEventListener("pointerleave", () => {
    reset(active);
    active = null;
  });
}

function bind() {
  bindCardTilt($("grid"));
  bindCardTilt($("effectGrid"));
  bindPresetMarquee($("grid"));
  presetSidebar.init();
  effectSidebar.init();
  readEffectCollapsedGroups();
  document.getElementById("tabs").addEventListener("click", (event) => {
    const tab = event.target.closest(".tab");
    if (tab) setView(tab.dataset.view);
  });
  for (const button of document.querySelectorAll(".library-switch-btn")) {
    button.addEventListener("click", () => setView(button.dataset.view));
  }
  for (const chip of document.querySelectorAll("[data-preset-filter]")) {
    chip.addEventListener("click", () => {
      state.presetRenderFilter = chip.dataset.presetFilter || "all";
      for (const row of document.querySelectorAll("[data-preset-filter]")) {
        row.classList.toggle("active", row === chip);
      }
      renderPresets();
    });
  }
  for (const chip of document.querySelectorAll("[data-effect-filter]")) {
    chip.addEventListener("click", () => {
      state.effectRenderFilter = chip.dataset.effectFilter || "all";
      for (const row of document.querySelectorAll("[data-effect-filter]")) {
        row.classList.toggle("active", row === chip);
      }
      paintEffectsLibrary();
    });
  }
  $("inspectorClose").addEventListener("click", hideInspector);
  $("inspectorPrimary").addEventListener("click", async () => {
    if (!inspectorItem) return;
    if (inspectorKind === "preset") await renderSinglePreset(inspectorItem);
    else await renderSingleEffect(inspectorItem);
  });
  $("inspectorSecondary").addEventListener("click", async () => {
    if (!inspectorItem) return;
    if (inspectorKind === "preset") await uploadPresetPreview(inspectorItem);
    else openEffectTuning(inspectorItem);
  });
  $("inspectorFavorite").addEventListener("click", async () => {
    if (!inspectorItem) return;
    if (inspectorKind === "preset") await togglePresetFavorite(inspectorItem);
    else await toggleEffectFavorite(inspectorItem);
    showInspector(inspectorKind, inspectorItem);
  });
  $("inspectorMore").addEventListener("click", () => {
    if (!inspectorItem) return;
    const rect = $("inspectorMore").getBoundingClientRect();
    if (inspectorKind === "preset") openPresetContextMenu(inspectorItem, rect.left, rect.bottom + 4);
    else openEffectMenu(inspectorItem, rect.left, rect.bottom + 4);
  });
  $("btnImport").addEventListener("click", addPresets);
  $("btnPresetPackageImport").addEventListener("click", importPresetPackage);
  $("btnPresetPackageExport").addEventListener("click", exportPresetPackage);
  $("btnCategoryAdd").addEventListener("click", () => openCategoryEditor("create", null));
  $("categoryEditor").addEventListener("submit", saveCategory);
  $("categoryCancel").addEventListener("click", closeCategoryEditor);
  $("categoryName").addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeCategoryEditor();
  });
  document.addEventListener("mousedown", (event) => {
    const menu = $("categoryMenu");
    if (!menu.hidden && !menu.contains(event.target)) hideCategoryMenu();
  });
  $("presetDeleteCancel").addEventListener("click", closePresetDelete);
  $("presetDeleteConfirm").addEventListener("click", confirmPresetDelete);
  $("presetDeleteDialog").addEventListener("mousedown", (event) => {
    if (event.target === $("presetDeleteDialog")) closePresetDelete();
  });
  $("presetRenameForm").addEventListener("submit", savePresetRename);
  $("presetPreviewForm").addEventListener("submit", submitPresetPreview);
  $("presetPreviewCancel").addEventListener("click", closePresetPreviewDialog);
  $("presetPreviewDialog").addEventListener("mousedown", (event) => {
    if (event.target === $("presetPreviewDialog")) closePresetPreviewDialog();
  });
  $("presetRenameCancel").addEventListener("click", closePresetRename);
  $("presetRenameDialog").addEventListener("mousedown", (event) => {
    if (event.target === $("presetRenameDialog")) closePresetRename();
  });
  document.addEventListener("keydown", (event) => {
    trapModalFocus(event, $("presetDeleteDialog"));
    trapModalFocus(event, $("presetRenameDialog"));
    trapModalFocus(event, $("presetPreviewDialog"));
    trapModalFocus(event, $("panelReinstallDialog"));
    if (event.key === "Escape" && state.presetMarquee) cancelPresetMarquee();
    if (event.key === "Escape" && state.presetMarqueeHold) cancelPresetMarqueeHold(true);
    if (event.key === "Escape" && !$("presetDeleteDialog").hidden) closePresetDelete();
    if (event.key === "Escape" && !$("presetRenameDialog").hidden) closePresetRename();
    if (event.key === "Escape" && !$("presetPreviewDialog").hidden) closePresetPreviewDialog();
    if (event.key === "Escape" && !$("panelReinstallDialog").hidden) closePanelReinstallDialog();
    if (event.key === "Escape") hideCategoryMenu();
    if (event.key === "Escape" && !$("libraryInspector").hidden) hideInspector();
  });

  const presetView = $("viewPresets");
  /* 拖到预设视图以外时也要阻止 Chromium 的默认行为，否则可能把窗口导航到被拖入的文件 */
  window.addEventListener("dragover", (event) => {
    if ([...(event.dataTransfer?.types || [])].includes("Files")) event.preventDefault();
  });
  window.addEventListener("drop", (event) => {
    if ([...(event.dataTransfer?.types || [])].includes("Files")) event.preventDefault();
  });
  presetView.addEventListener("dragenter", (event) => {
    if ([...(event.dataTransfer?.types || [])].includes("Files")) {
      presetView.classList.add("drop-over");
    }
  });
  presetView.addEventListener("dragover", (event) => {
    if ([...(event.dataTransfer?.types || [])].includes("Files")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }
  });
  presetView.addEventListener("dragleave", (event) => {
    if (!presetView.contains(event.relatedTarget)) presetView.classList.remove("drop-over");
  });
  presetView.addEventListener("drop", async (event) => {
    event.preventDefault();
    presetView.classList.remove("drop-over");
    const files = [...(event.dataTransfer?.files || [])];
    /* 图片/文本等非文件拖放没有 Files，直接忽略，不当成导入失败。 */
    if (!files.length) return;
    await addDroppedPresets(files);
  });

  $("btnRefresh").addEventListener("click", async () => {
    await loadPresets();
    setStatus("已刷新");
  });

  $("btnSelectAllPresets").addEventListener("click", selectAllVisiblePresets);
  $("btnClearSelection").addEventListener("click", clearPresetSelection);
  $("btnRenderSelected").addEventListener("click", renderSelectedPresets);
  $("btnSyncAePresets").addEventListener("click", () => syncAePresets(true));

  $("search").addEventListener("input", (event) => {
    state.query = event.target.value;
    renderPresets();
  });

  $("btnEffectRefresh").addEventListener("click", refreshEffects);
  $("btnEffectSyncCategories").addEventListener("click", syncEffectCategories);
  $("btnEffectPreviewImport").addEventListener("click", importEffectPreviewPackage);
  $("btnEffectPreviewExport").addEventListener("click", openEffectExportDialog);
  $("effectExportCancel").addEventListener("click", closeEffectExportDialog);
  $("effectExportConfirm").addEventListener("click", exportEffectPreviewPackage);
  $("effectExportSelectAll").addEventListener("click", () => {
    for (const input of document.querySelectorAll("#effectExportPluginList input")) {
      input.checked = true;
    }
  });
  $("effectExportClear").addEventListener("click", () => {
    for (const input of document.querySelectorAll("#effectExportPluginList input")) {
      input.checked = false;
    }
  });
  $("effectExportDialog").addEventListener("click", (event) => {
    if (event.target === $("effectExportDialog")) closeEffectExportDialog();
  });
  $("btnEffectSelectUnrendered").addEventListener("click", selectUnrenderedEffects);
  $("btnSelectAllEffects").addEventListener("click", selectAllVisibleEffects);
  $("btnEffectClearSelection").addEventListener("click", clearEffectLibrarySelection);
  $("btnEffectRenderSelected").addEventListener("click", renderSelectedEffects);
  $("effectSearch").addEventListener("input", (event) => {
    state.effectQuery = event.target.value;
    paintEffectsLibrary();
  });

  $("renderLogClose").addEventListener("click", closeRenderLog);
  $("renderLogCloseBottom").addEventListener("click", closeRenderLog);
  $("renderLogOpenFolder").addEventListener("click", () => {
    if (state.snapshot) window.hub.reveal(state.snapshot.paths.probe);
  });
  $("renderLogDialog").addEventListener("click", (event) => {
    if (event.target === $("renderLogDialog")) closeRenderLog();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("renderLogDialog").hidden) {
      event.preventDefault();
      closeRenderLog();
    }
    if (event.key === "Escape" && !$("effectExportDialog").hidden) {
      event.preventDefault();
      closeEffectExportDialog();
    }
  });

  $("btnOpenExt").addEventListener("click", () => revealSettingPath("btnOpenExt"));
  $("btnReinstallPanel").addEventListener("click", openPanelReinstallDialog);
  $("panelReinstallCancel").addEventListener("click", closePanelReinstallDialog);
  $("panelReinstallConfirm").addEventListener("click", confirmPanelReinstall);
  $("panelReinstallDialog").addEventListener("mousedown", (event) => {
    if (event.target === $("panelReinstallDialog")) closePanelReinstallDialog();
  });
  $("btnOpenPresets").addEventListener("click", () => window.hub.reveal($("setPresets").textContent));
  $("btnOpenBg").addEventListener("click", () => revealSettingPath("btnOpenBg"));
  $("btnOpenProbe").addEventListener("click", () => revealSettingPath("btnOpenProbe"));
  $("btnChoosePreviewRoot").addEventListener("click", choosePreviewRoot);
  $("btnChoosePresetRoot").addEventListener("click", choosePresetRoot);
  $("btnChooseAeExe").addEventListener("click", chooseAeExe);
  $("btnRescanAe").addEventListener("click", () => changeAe("rescanAe"));
  $("btnClearAeExe").addEventListener("click", clearAeExe);
  $("btnResetPreviewRoot").addEventListener("click", resetPreviewRoot);
  $("btnResetPresetRoot").addEventListener("click", resetPresetRoot);
  $("btnOpenPreviewRoot").addEventListener("click", () => window.hub.reveal($("setPreviewRoot").textContent));
  $("setPanelLang").addEventListener("change", (event) => {
    setPanelLanguage(event.target.value);
  });
  $("setTheme").addEventListener("change", (event) => {
    setTheme(event.target.value);
  });
  $("setCardStyle").addEventListener("change", (event) => {
    setCardStyle(event.target.value);
  });
  $("setPanelNav").addEventListener("change", async (event) => {
    const select = event.target;
    select.disabled = true;
    try {
      const result = await window.hub.setPanelNav(select.value);
      if (!result || !result.ok) throw new Error("setPanelNav");
      setStatus("导航已保存，返回 AE 面板后生效");
    } catch {
      await refreshUiPrefs();
      setStatus("保存面板导航失败", true);
    } finally {
      select.disabled = false;
    }
  });
  $("setAeGuard").addEventListener("change", (event) => {
    if (!(window.PreviewFlow && window.PreviewFlow.setAeGuardEnabled)) return;
    window.PreviewFlow.setAeGuardEnabled(!!event.target.checked);
    setStatus(event.target.checked ? "已开启 AE 崩溃修复自动处理" : "已关闭 AE 崩溃修复自动处理");
  });

  if (window.hub && typeof window.hub.onEffectPreviewsBuilt === "function") {
    window.hub.onEffectPreviewsBuilt(async (result) => {
      await loadEffects();
      if (result && result.ok) {
        const failed = Array.isArray(result.failed) ? result.failed : [];
        if (failed.length) {
          // 逐条隔离后单条失败不再中断整批：明确报出成功数与被跳过的效果，
          // 否则用户只看到"已生成 N 条"，不知道还有几条没出来。
          const names = failed.slice(0, 3).map((f) => f.matchName).join("、");
          const more = failed.length > 3 ? ` 等 ${failed.length} 条` : "";
          setStatus(
            `已生成 ${result.built} 条动画预览，${failed.length} 条跳过（${names}${more}）`,
            true,
          );
        } else {
          setStatus(`已生成 ${result.built} 条动画预览`);
        }
      } else if (result) {
        setStatus("动画预览生成失败：" + String(result.reason || "未知原因"), true);
      }
    });
  }

}

async function boot() {
  try {
    bind();
    if (window.AEV_HubI18n) await window.AEV_HubI18n.init();
    await refreshUiPrefs();
    const snap = await refreshAeState();
    await loadPresetCategories();
    await loadPresets();
    await loadEffects();
    await refreshPluginCatalog();

    if (!snap.ext.installed) {
      setStatus("没有检测到已安装的 DreamEngine 面板，先跑安装包里的安装脚本", true);
    }
  } catch (error) {
    setStatus("Hub 初始化失败：" + String((error && error.message) || error), true);
  }
}

boot();
