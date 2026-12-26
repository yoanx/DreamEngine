/* ============================================================
 * i18n.js —— 界面文案字典（中 / 英）
 *
 * 为什么单列一个文件：文案散在 index.html 与四五个脚本里，一旦要加语言
 * 就得满仓库找字符串。集中到一张表之后：
 *   · 静态文案在 HTML 上标 data-i18n="key"，applyI18n() 统一替换
 *   · 动态文案在 JS 里用 L("key") 取当前语言
 *
 * 约定：
 *   · 每一项是 [中文, English] 两元数组，顺序固定
 *   · 带占位符的用 {0} {1}，替换走 L("key", [a, b])
 *   · 不要在这里放 HTML 标签 —— 全部按纯文本写入（textContent）
 *
 * 语法：ES5（与其它面板脚本一致）。
 * ============================================================ */

var AEV_I18N = {
  /* ---------- 顶栏 / 视图切换 ---------- */
  "tab.effects": ["效果", "Effects"],
  "tab.presets": ["预设", "Presets"],
  "tab.curve": ["曲线", "Curves"],
  "tab.materials": ["素材", "Materials"],
  "app.title": ["DreamEngine", "DreamEngine"],
  "tab.aria": ["主视图切换", "Main views"],
  "common.cancel": ["取消", "Cancel"],
  "favorites.filter": ["收藏", "Favorites"],
  "recent.filter": ["最近使用", "Recent"],
  "favorites.add": ["收藏", "Add to favorites"],
  "favorites.remove": ["取消收藏", "Remove from favorites"],

  /* ---------- 介绍弹窗 ---------- */
  "about.open": ["关于 DreamEngine", "About DreamEngine"],
  "about.close": ["关闭介绍", "Close about"],
  "about.linksAria": ["作者链接", "Creator links"],
  "about.tagline": ["AE 效果 / 预设 / 曲线 / 素材", "AE effects / presets / curves / media"],
  "about.douyin": ["抖音", "Douyin"],
  "about.github": ["GitHub 源码", "GitHub source"],
  "about.qqGroup": ["QQ 交流群", "QQ group"],
  "about.copy": ["复制", "Copy"],
  "about.copied": ["已复制", "Copied"],
  "about.copyFailed": ["复制失败", "Copy failed"],

  /* ---------- 效果墙 ---------- */
  "search.effects": ["搜索效果、分类、拼音或 matchName", "Search effects, categories, pinyin, or matchName"],
  "filter.builtin": ["内置", "Built-in"],
  "filter.other": ["其它插件", "Other plugins"],
  "sidebar.title": ["分类", "Categories"],
  "sidebar.resize": ["调整分类栏宽度", "Resize categories"],
  "sidebar.all": ["全部", "All"],
  "empty.effects": ["没有匹配的效果", "No matching effects"],
  "card.addHint": ["（双击或点 + 添加到 AE 选中图层）", " (double-click or click + to add to the selected layer)"],
  "card.addButton": ["添加到选中层", "Add to selected layer"],

  /* ---------- 预设视图 ---------- */
  "preset.title": ["预设库", "Preset library"],
  "preset.search": ["搜索预设、模板或拼音", "Search presets, templates or pinyin"],
  "tpl.save": ["存为模板", "Save template"],
  "tpl.mine": ["我的模板", "My templates"],
  "tpl.layer": ["图层模板", "Layer template"],
  "tpl.selected": ["所选 {0} 层", "Selected ({0})"],
  "tpl.whole": ["整个合成", "Composition"],
  "tpl.name": ["模板名称", "Template name"],
  "tpl.category": ["分类（可选）", "Category (optional)"],
  "tpl.collect": ["一并复制外部素材", "Copy external footage"],
  "tpl.hint": ["自动生成当前帧封面和悬停预览。字体和插件需另行安装。", "The current frame and hover preview are generated automatically. Fonts and plug-ins are not bundled."],
  "tpl.dirty": ["将先保存当前 AE 工程。", "Your AE project will be saved first."],
  "tpl.saveProject": ["保存工程并创建", "Save project & create"],
  "tpl.confirm": ["保存", "Save"],
  "tpl.empty": ["选中时间线上的图层，点击「存为模板」。也可以保存整个合成。", "Select layers in the timeline and click Save template, or save an entire composition."],
  "tpl.layers": ["{0} 层", "{0} layers"],
  "tpl.precomp": ["预合成", "Precomp"],
  "tpl.insertLayers": ["插入可编辑图层", "Insert editable layers"],
  "tpl.insertComp": ["作为预合成插入", "Insert as precomp"],
  "tpl.edit": ["编辑名称和分类", "Edit name and category"],
  "tpl.remove": ["移出模板库", "Remove from library"],
  "tpl.question": ["将「{0}」移出模板库？已插入的图层不受影响，磁盘上的模板和素材会保留。", "Remove “{0}” from the library? Inserted layers, template files and footage are kept."],
  "tpl.starting": ["正在准备模板…", "Preparing template…"],
  "tpl.opening": ["正在提取图层和依赖…", "Extracting layers and dependencies…"],
  "tpl.collecting": ["正在整理素材…", "Preparing footage…"],
  "tpl.rendering": ["正在生成封面和动态预览…", "Rendering cover and preview…"],
  "tpl.saved": ["已保存「{0}」及预览", "Saved “{0}” with preview"],
  "tpl.added": ["，含 {0} 个关联图层", " including {0} linked layers"],
  "tpl.inserted": ["已插入「{0}」", "Inserted “{0}”"],
  "tpl.empty_comp": ["当前合成没有图层", "This composition is empty"],
  "tpl.empty_name": ["请填写模板名称", "Enter a template name"],
  "tpl.changed": ["工程或选区已变化，请重新点击「存为模板」", "Project or selection changed. Reopen Save template."],
  "tpl.unsupported": ["需要 Windows 版 AE 和 CEP 进程接口", "Requires AE on Windows with the CEP process API"],
  "tpl.permission": ["请在 AE 首选项中允许脚本写入文件", "Allow scripts to write files in AE preferences"],
  "tpl.not_saved": ["工程未成功保存，请检查文件路径和写入权限", "Could not save the project. Check the path and write permissions."],
  "tpl.copy_failed": ["复制失败，请检查磁盘空间和写入权限", "Copy failed. Check free space and write permissions."],
  "tpl.missing_media": ["模板中有丢失的素材，请在 AE 中重新链接后保存", "Relink missing footage in AE before saving."],
  "tpl.sequence": ["序列帧暂不支持复制，请取消勾选复制素材", "Uncheck Copy external footage to keep image sequences linked."],
  "tpl.layered_file": ["分层设计文件暂不支持复制，请取消勾选复制素材", "Uncheck Copy external footage to keep layered files linked."],
  "tpl.proxy": ["请先移除素材代理再保存模板", "Remove footage proxies before saving."],
  "tpl.missing": ["模板文件缺失或损坏", "Template files are missing or damaged"],
  "tpl.newer_version": ["模板来自更高版本，请使用相同或更高版本的 AE", "Open this template in its original or a newer AE version."],
  "tpl.open_failed": ["无法打开工程副本", "Could not open the project copy"],
  "tpl.preview_failed": ["预览生成失败，模板尚未加入库", "Preview failed. Template was not added."],
  "tpl.launch_failed": ["后台 AE 未能启动，请检查 AE 和脚本权限", "Could not start background AE. Check AE and scripting permissions."],
  "tpl.timeout": ["后台处理超时，请稍后重新打开预设页检查模板", "Timed out. Reopen Presets later to check the template."],
  "tpl.failed": ["模板操作失败（{0}）", "Template operation failed ({0})"],
  "preset.openHub": ["打开 DreamEngine Hub", "Open DreamEngine Hub"],
  "preset.addCategory": ["新建预设分类", "New preset category"],
  "preset.categoryName": ["分类名称", "Category name"],
  "preset.saveCategory": ["保存分类", "Save category"],
  "preset.uncategorized": ["未分类", "Uncategorized"],
  "preset.allCategories": ["全部预设", "All presets"],
  "preset.expand": ["展开", "Expand"],
  "preset.collapse": ["收起", "Collapse"],
  "preset.moveCategory": ["移动到分类", "Move to category"],
  "preset.removeCategory": ["移出分类", "Remove from category"],
  "preset.renameCategory": ["重命名分类", "Rename category"],
  "preset.deleteCategory": ["删除分类", "Delete category"],
  "preset.categoryExists": ["分类名称已存在", "That category name already exists"],
  "preset.categoryCreated": ["已新建分类「{0}」", "Created category “{0}”"],
  "preset.categoryRenamed": ["分类已重命名", "Category renamed"],
  "preset.categoryDeleted": ["分类已删除，原预设回到未分类", "Category deleted; its presets are now uncategorized"],
  "preset.categoryNotEmpty": ["分类文件夹内还有预设，请先移动或删除其中的预设", "This category folder still contains presets; move or delete them first"],
  "preset.categoryDeleteFailed": ["删除分类失败：{0}", "Delete category failed: {0}"],
  "preset.categoryCreateFailed": ["创建或重命名分类失败：{0}", "Create or rename category failed: {0}"],
  "preset.categoryMoveFailed": ["移动预设失败：{0}", "Move preset failed: {0}"],
  "preset.deleteTitle": ["删除预设", "Delete preset"],
  "preset.deleteQuestion": ["确定删除预设「{0}」？对应的 .ffx 文件会从预设库中移除。",
    "Delete preset “{0}”? The .ffx file will be removed from the preset library."],
  "preset.deleteCancel": ["取消", "Cancel"],
  "preset.deleteConfirm": ["删除", "Delete"],
  "preset.deleted": ["已删除预设「{0}」", "Deleted preset “{0}”"],
  "preset.deleteFailed": ["删除预设失败：{0}", "Failed to delete preset: {0}"],
  /* ---------- 素材视图 ---------- */
  "materials.aria": ["素材库", "Materials"],
  "materials.title": ["素材库", "Materials"],
  "materials.categories": ["素材分类", "Material categories"],
  "materials.chooseRoot": ["选择素材目录", "Choose media folder"],
  "materials.refresh": ["刷新", "Refresh"],
  "materials.search": ["搜索素材或拼音", "Search materials or pinyin"],
  "materials.empty": ["当前分类没有素材", "No materials in this category"],
  "materials.noRoot": ["尚未选择素材根目录", "No media root selected"],
  "materials.all": ["全部素材", "All materials"],
  "materials.video": ["视频", "Video"],
  "materials.image": ["图片", "Image"],
  "materials.audio": ["音频", "Audio"],
  "materials.project": ["工程", "Projects"],
  "materials.script": ["脚本", "Scripts"],
  "materials.missing": ["文件缺失", "Missing file"],
  "materials.summary": ["共 {0} 个素材 · 当前显示 {1} 个", "{0} materials · {1} shown"],
  "materials.scanned": ["已索引 {0} 个素材", "Indexed {0} materials"],
  "materials.readFailed": ["读取素材索引失败：{0}", "Could not read the material index: {0}"],
  "materials.imported": ["已导入「{0}」", "Imported “{0}”"],
  "materials.importedProject": ["已把工程「{0}」导入项目", "Imported project “{0}”"],
  "materials.addedToComp": ["已把「{0}」加到当前合成 {1} 秒", "Added “{0}” to the current comp at {1}s"],
  "materials.importFailed": ["导入失败：{0}", "Import failed: {0}"],
  "materials.noComp": ["素材已导入项目，但 AE 里没有打开的合成", "Imported into the project, but no composition is open"],
  "materials.changeRoot": ["更换素材目录", "Change media folder"],
  "materials.refreshTitle": ["刷新", "Refresh"],
  "materials.folderItems": ["{0} 项", "{0} items"],
  "materials.emptyFolder": ["这个文件夹里没有素材", "No materials in this folder"],
  "materials.back": ["返回上一级", "Back to parent folder"],
  "materials.backHint": ["双击返回上一级", "Double-click to go back"],

  /* ---------- 曲线视图 ---------- */
  "curve.aria": ["曲线编辑", "Curve editor"],
  "curve.value": ["值", "V"],
  "curve.valueTitle": ["值曲线（可编辑）", "Value curve (editable)"],
  "curve.toolbarAria": ["曲线工具", "Curve tools"],
  "curve.modeTwo": ["两点", "Two"],
  "curve.modeTwoTitle": ["两点模式：拖两端把手", "Two-point mode: drag the two handles"],
  "curve.modeMulti": ["多点", "Multi"],
  "curve.modeMultiTitle": ["多点模式：双击加点、拖节点与把手", "Multi-point mode: double-click to add nodes"],
  "curve.toolRead": ["读取", "Read"],
  "curve.toolReadTitle": ["读取选中关键帧的曲线", "Read the curve of the selected keys"],
  "curve.toolReverse": ["反向", "Reverse"],
  "curve.toolReverseTitle": ["曲线反向（只改本地）", "Reverse the curve (local only)"],
  "curve.toolSwap": ["换键", "Swap"],
  "curve.toolSwapTitle": ["交换选中的两个关键帧", "Swap the two selected keyframes"],
  "curve.toolFreezeLeft": ["冻左", "Freeze L"],
  "curve.toolFreezeLeftTitle": ["把选中区间冻结为首键的值", "Freeze at the first selected value"],
  "curve.toolFreezeRight": ["冻右", "Freeze R"],
  "curve.toolFreezeRightTitle": ["把选中区间冻结为末键的值", "Freeze at the last selected value"],
  "curve.toolSnap": ["吸附", "Snap"],
  "curve.toolSnapTitle": ["吸附到 0.1 网格", "Snap to a 0.1 grid"],
  "curve.toolUndo": ["撤销", "Undo"],
  "curve.toolUndoTitle": ["撤销本地曲线改动", "Undo the local graph edit"],
  "curve.toolRedo": ["重做", "Redo"],
  "curve.toolRedoTitle": ["重做本地曲线改动", "Redo the local graph edit"],
  "curve.toolReset": ["重置", "Reset"],
  "curve.toolResetTitle": ["恢复默认两点曲线", "Reset to the default two-node curve"],
  "curve.apply": ["应用", "Apply"],
  "curve.applyTitle": ["应用到 AE 选中关键帧", "Apply to the selected keyframes"],
  "curve.saveCurrentTitle": ["保存当前曲线为预设", "Save the current curve as a preset"],
  "curve.splitAria": ["调整曲线与预设的比例", "Resize the curve and presets panes"],
  "curve.presetsTitle": ["预设", "PRESETS"],
  "curve.scrollPrev": ["上一组工具", "Previous tools"],
  "curve.scrollNext": ["下一组工具", "More tools"],
  "curve.applying": ["应用中…", "Applying…"],
  "curve.overwrite": ["覆盖", "Overwrite"],
  "curve.discard": ["放弃", "Discard"],
  "curve.conflictAria": ["并发冲突", "Concurrent change"],
  "curve.savePresetTitle": ["保存曲线预设", "Save curve preset"],
  "curve.saveCurrent": ["保存当前", "Save current"],
  "curve.presetName": ["预设名称", "Preset name"],
  "curve.save": ["保存", "Save"],
  "curve.cancel": ["取消", "Cancel"],
  "curve.deletePresetTitle": ["删除曲线预设", "Delete curve preset"],
  "curve.delete": ["删除", "Delete"],

  /* ---------- 底栏 ---------- */
  "status.ready": ["准备扫描", "Ready"],
  "status.columns": ["每行", "Per row"],
  "status.columnsAria": ["每行卡片数量", "Cards per row"],
  "status.columnsDown": ["减少每行卡片数", "Fewer cards per row"],
  "status.columnsUp": ["增加每行卡片数", "More cards per row"],

  /* ---------- 状态栏 / 运行消息 ---------- */
  "msg.scanning": ["正在读取效果清单…", "Reading the effect list…"],
  "msg.scanned": ["{0} 个效果 · {1} 个分类", "{0} effects · {1} categories"],
  "msg.noCatalog": ["读取失败：{0}", "Read failed: {0}"],
  "msg.noComp": ["AE 里没有打开的合成", "No composition open in AE"],
  "msg.noLayer": ["请先在 AE 里选中一个图层，再双击效果",
    "Select a layer in AE first, then double-click an effect"],
  "msg.addFailed": ["添加失败：{0}", "Add failed: {0}"],
  "msg.applied": ["已应用曲线", "Curve applied"],
  "msg.hubOpening": ["正在打开 DreamEngine Hub…", "Opening DreamEngine Hub…"],
  "msg.hubOpened": ["已打开 DreamEngine Hub", "DreamEngine Hub opened"],
  "msg.hubMissing": ["未找到 DreamEngine Hub，请先安装或启动一次 Hub",
    "DreamEngine Hub was not found. Install it or launch Hub once first."],
  "msg.unknown": ["未知原因", "unknown"],

  /* ---------- 动态消息（library.js 里以 L(key, args) 取） ---------- */
  "msg.readFail": ["读取失败：{0}", "Read failed: {0}"],
  "msg.noExtDir": ["无法取得扩展目录", "Could not resolve the extension folder"],
  "msg.emptyCatalog": ["AE catalog 返回空值", "AE catalog returned nothing"],
  /* ---------- 预设视图的提示 ---------- */
  "preset.applyHint": ["（双击或点 + 应用到当前合成）", " (double-click or click + to apply to the current comp)"],
  "preset.applyButton": ["应用预设", "Apply preset"],
  "preset.fallbackCategory": ["预设", "Presets"],
  "preset.applied": ["已将「{0}」应用到「{1}」，新增 {2} 个效果",
    "Applied “{0}” (layer {1}, {2} effect(s) added)"],
  "preset.appliedAnimation": ["已将「{0}」应用到「{1}」", "Applied “{0}” to “{1}”"],
  "preset.noComp": ["请先在 AE 里选中一个合成", "Select a composition in AE first"],
  "preset.noLayer": ["请先在合成中添加图层", "Add a layer to the composition first"],
  "preset.locked": ["请先解锁目标图层", "Unlock the target layer first"],
  "preset.noFile": ["找不到预设文件，请刷新预设库", "Preset file not found. Refresh the preset library."],
  "preset.noChange": ["未检测到变化，请检查图层类型是否匹配", "No change detected. Check the target layer type."],
  "preset.noResult": ["AE 未返回有效的应用结果", "AE did not return a valid result."],
  "preset.notApplied": ["预设没有生效：{0}", "The preset had no effect: {0}"],
  "preset.missingPlugins": ["缺少 {0} 个插件效果：{1} 等",
    "Missing {0} plugin effect(s): {1} …"]
};

/** 取文案。lang: "zh" | "en"；args 可选，替换 {0} {1}… */
function AEV_t(key, lang, args) {
  var row = AEV_I18N[key];
  var text = row ? (lang === "en" ? row[1] : row[0]) : key;
  if (args && args.length) {
    for (var i = 0; i < args.length; i++) {
      text = text.replace("{" + i + "}", String(args[i]));
    }
  }
  return text;
}

/**
 * 把页面上所有静态文案换成指定语言。
 *
 * 四种挂载方式：
 *   data-i18n      → textContent
 *   data-i18n-title→ title
 *   data-i18n-aria → aria-label
 *   data-i18n-ph   → placeholder
 *
 * 只用 textContent，不碰 innerHTML：文案来自我们自己的表，但没必要开这个口子。
 */
function AEV_applyI18n(lang) {
  var i;
  var nodes;

  nodes = document.querySelectorAll("[data-i18n]");
  for (i = 0; i < nodes.length; i++) {
    nodes[i].textContent = AEV_t(nodes[i].getAttribute("data-i18n"), lang);
  }

  nodes = document.querySelectorAll("[data-i18n-title]");
  for (i = 0; i < nodes.length; i++) {
    nodes[i].setAttribute("title", AEV_t(nodes[i].getAttribute("data-i18n-title"), lang));
  }

  nodes = document.querySelectorAll("[data-i18n-aria]");
  for (i = 0; i < nodes.length; i++) {
    nodes[i].setAttribute("aria-label", AEV_t(nodes[i].getAttribute("data-i18n-aria"), lang));
  }

  nodes = document.querySelectorAll("[data-i18n-ph]");
  for (i = 0; i < nodes.length; i++) {
    nodes[i].setAttribute("placeholder", AEV_t(nodes[i].getAttribute("data-i18n-ph"), lang));
  }

  try {
    document.documentElement.setAttribute("lang", lang === "en" ? "en" : "zh-CN");
  } catch (e) {}
}
