var AEV_Library = (function () {
  var templateUI;
  var state = {
    lang: "zh",
    query: "",
    names: {},
    previews: {},
    previewsByKey: {},
    presetPreviewsByPath: {},
    sharedPresetPreviews: {},
    presetIndexLoading: false,
    previewVariants: {},
    effectBackground: "",
    catalog: [],
    items: [],
    extensionPath: "",
    previewRoot: "",
    presetRoot: "",
    previewDataCache: {},
    // 有图但配方/素材已变、需要重渲的条目（来自 AEV_PreviewGen.staleList）
    stale: {},
    // 插件 L2 预览：被拉黑的效果与已生成数量（独立索引，不进 entries）
    pluginBlacklist: {},
    pluginPreviewCount: 0,
    // 预设库（M3）：用户自建库里的 .ffx 和 Hub 生成的预览索引
    presets: [],
    templates: [],
    templateRoot: "",
    presetFolders: [],
    presetFolder: "",
    presetQuery: "",
    presetCategory: "all",
    // 用户预设文件夹树的展开状态：path -> true 表示已收起
    presetFolderCollapsed: {},
    presetFavoritesOnly: false,
    presetOrganizer: { categories: [], assignments: {}, favorites: {} },
    presetEditorMode: "create",
    presetEditingId: "",
    presetClickPath: "",
    presetClickAt: 0,
    deletePresetPath: "",
    deletePresetName: "",
    // 左侧栏选中的分类键（空 = 全部）
    category: "",
    effectFavoritesOnly: false,
    recentEffectsOnly: false,
    recentEffectIds: {},
    recentPresetIds: {},
    presetRecentOnly: false,
    // AE 菜单里的分类顺序（从 catalog 首次出现顺序推导）
    categoryOrder: [],
    // 效果 / 预设 / 素材各自记录实际卡片宽度与每行列数
    thumbSizes: { effects: 132, presets: 180, materials: 132 },
    thumbColumns: { effects: 0, presets: 0, materials: 0 },
    // 当前主视图：effects = 效果预览，presets = 预设预览，curve = 曲线编辑
    view: "effects",
    // 已知「帧内容完全相同」的预览：这些是静态效果，不该轮播（会闪）
    staticPreviews: {}
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function isFavorite(kind, id) {
    if (kind === "presets") {
      return !!(
        window.AEV_Prefs &&
        state.presetOrganizer.favorites &&
        state.presetOrganizer.favorites[AEV_Prefs.pathKey(id)]
      );
    }
    return window.AEV_Prefs && AEV_Prefs.isFavorite(kind, id);
  }

  function appendStarIcon(button) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute(
      "d",
      "M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.9z"
    );
    svg.appendChild(path);
    button.appendChild(svg);
  }

  function syncFavoriteButton(button, kind, id) {
    var active = isFavorite(kind, id);
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.setAttribute("aria-label", L(active ? "favorites.remove" : "favorites.add"));
    button.title = L(active ? "favorites.remove" : "favorites.add");
  }

  function favoriteButton(kind, id, onChange) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "favorite-toggle";
    syncFavoriteButton(button, kind, id);
    appendStarIcon(button);
    button.addEventListener("click", function (event) {
      event.stopPropagation();
      if (kind === "presets") {
        engine(
          "AEV_PresetCategories.toggleFavoriteJson(" + JSON.stringify(id) + ")",
          function (result) {
            var data = parseEngineResult(result);
            if (!data || data.status === "error") return;
            updatePresetOrganizer(data);
            syncFavoriteButton(button, kind, id);
            if (state.presetFavoritesOnly && !isFavorite("presets", id)) {
              if (onChange) onChange();
              return;
            }
            renderPresetSidebar(lastPresetBase);
          }
        );
        return;
      }
      AEV_Prefs.toggleFavorite(kind, id);
      if (onChange) onChange();
    });
    button.addEventListener("dblclick", function (event) {
      event.stopPropagation();
    });
    return button;
  }

  function loadJson(path, callback, cacheBust) {
    var request = new XMLHttpRequest();
    var url = String(path || "");
    if (cacheBust) {
      url += (url.indexOf("?") >= 0 ? "&" : "?") + "_=" + new Date().getTime();
    }
    request.open("GET", url, true);
    request.onreadystatechange = function () {
      if (request.readyState !== 4) return;
      if ((request.status === 200 || request.status === 0) && request.responseText) {
        var data;
        try {
          data = JSON.parse(request.responseText);
        } catch (error) {
          callback(error);
          return;
        }
        callback(null, data);
      } else {
        callback(new Error(L("msg.readFail", [path])));
      }
    };
    request.send();
  }

  /** 可选索引：插件 L2 索引/黑名单在首次安装时根本不存在，不能中断 refresh */
  function loadOptionalJson(path, callback) {
    // 可选索引会由 Hub 在面板运行期间重写；加时间戳避免 CEP 返回旧的本地缓存。
    loadJson(path, function (error, data) {
      callback(error ? null : data);
    }, true);
  }

  /**
   * 取本机效果清单。
   * 走 runEngine 而不是单独 evalFile：单独 eval 会把 catalog 模块整个重置，
   * 模块里的会话缓存（枚举 1371 条的结果）就白丢了。
   * force=true 表示「重新扫描」——用户装了新插件后要能看到。
   */
  function loadPreviewRoot(callback) {
    loadOptionalJson("data/preview_settings.json", function (data) {
      state.previewRoot = String((data && data.root) || "");
      callback();
    });
  }

  function loadPresetRoot(callback) {
    loadOptionalJson("data/preset_settings.json", function (data) {
      state.presetRoot = String((data && data.root) || "");
      callback();
    });
  }
  function getCatalog(callback, force) {
    Bridge.getExtensionPath(function (extensionPath) {
      if (!extensionPath) {
        callback(new Error(L("msg.noExtDir")));
        return;
      }
      state.extensionPath = extensionPath;
      Bridge.runEngine(
        extensionPath,
        "AEV_Catalog.getCatalogJson(" + (force ? "true" : "false") + ")",
        function (result) {
          if (!result || result.indexOf("ERR:") === 0) {
            callback(new Error(result || L("msg.emptyCatalog")));
            return;
          }
          var catalog;
          try {
            catalog = JSON.parse(result);
          } catch (error) {
            callback(error);
            return;
          }
          callback(null, catalog);
        }
      );
    });
  }

  // 排除规则统一放在 viewmodel，面板与离线清单生成共用同一份判断
  function isActiveEffect(effect) {
    return !AEV_ViewModel.isExcludable(effect);
  }

  function addPreviewVariant(preview) {
    if (!preview || !preview.matchName) return;
    var key = preview.matchName;
    if (!state.previewVariants[key]) state.previewVariants[key] = [];
    state.previewVariants[key].push(preview);
  }

  function selectPreviews() {
    state.previews = {};
    state.previewsByKey = {};
    for (var matchName in state.previewVariants) {
      if (!state.previewVariants.hasOwnProperty(matchName)) continue;
      var preview = AEV_ViewModel.choosePreview(state.previewVariants[matchName]);
      if (preview) {
        state.previews[matchName] = preview;
        if (preview.previewKey) {
          state.previewsByKey[preview.previewKey] = preview;
        }
      }
    }
  }

  /* 效果墙只列 AE 当前装着的效果（旧的「全部已安装」开关已去掉） */
  function rebuildItems() {
    var i;
    var items = [];
    for (i = 0; i < state.catalog.length; i++) {
      if (isActiveEffect(state.catalog[i])) {
        items.push(
          AEV_ViewModel.buildItem(
            state.catalog[i],
            state.names,
            state.previews,
            state.stale,
            state.previewsByKey
          )
        );
      }
    }
    state.items = items;
  }

  // 同一时刻鼠标只能悬停在一张卡片上。延时等待和预加载也属于可取消的播放。
  var activePreviewCard = null;
  function bindHoverPreview(card, play, reset) {
    var hoverTimer = null;
    card.__stopPreview = function () {
      if (activePreviewCard !== card) return;
      activePreviewCard = null;
      clearTimeout(hoverTimer);
      hoverTimer = null;
      reset();
    };
    function schedule() {
      if (activePreviewCard === card || Date.now() < previewSuppressUntil) return;
      stopAllPreviewPlayback();
      activePreviewCard = card;
      hoverTimer = setTimeout(function () {
        hoverTimer = null;
        play();
      }, 220);
    }
    card.addEventListener("mouseenter", schedule);
    card.addEventListener("aev:resume-preview", schedule);
    card.addEventListener("mouseleave", card.__stopPreview);
  }

  /** 效果和预设共用。帧序列先预加载再播放，避免切换背景时闪烁。 */
  function attachPreview(thumb, card, preview, isAnimated, stillIndex) {
    var stillUrl = preview.stillSrc ? dataUrl(preview.stillSrc) : "";
    /* 统一 cover 居中。
       旧版这里要用 spriteSlice 按 manifest 的 cellSize/columns 算
       background-size/position，因为那时的预览是「一张整网 + 按 cell 切格」。
       现在所有预览都已经是裁好的单帧/单张（内置走 frames+stills，插件走 webpSrc），
       整网切片不再存在，继续算反而会让图片被放大错位。 */
    thumb.style.backgroundSize = "cover";
    thumb.style.backgroundPosition = "center";
    if (preview.webpSrc) {
      stillUrl = stillUrl || dataUrl(preview.webpSrc);
      thumb.style.backgroundImage = 'url("' + stillUrl + '")';
      var animated = document.createElement("img");
      animated.className = "preview-webp still";
      animated.alt = "";
      animated.src = stillUrl;
      thumb.appendChild(animated);
      var stopWebp = function () {
        animated.onload = null;
        animated.classList.remove("playing");
        animated.classList.add("still");
        if (animated.getAttribute("src") !== stillUrl) animated.src = stillUrl;
      };
      var startWebp = function () {
        animated.onload = function () {
          animated.classList.remove("still");
          animated.classList.add("playing");
        };
        animated.src = dataUrl(preview.webpSrc);
      };
      if (isAnimated && Number(preview.frames) > 1) {
        bindHoverPreview(card, startWebp, stopWebp);
      }
      return;
    }
    if (!preview.frameSrc) {
      thumb.style.backgroundImage = 'url("' + (stillUrl || dataUrl(preview.src)) + '")';
      return;
    }
    var frameCount = preview.frames || 1;
    var durationSeconds = Number(preview.duration) || 0;
    var sourceFps = Number(preview.fps) || 0;
    var frameDelay = durationSeconds > 0
      ? (durationSeconds * 1000) / frameCount
      : (sourceFps > 0 ? 1000 / sourceFps : 83);
    frameDelay = Math.max(16, Math.round(frameDelay));
    var frameIndex = 0;
    var playTimer = null;
    var showFrame = function (index) {
      thumb.style.backgroundImage =
        'url("' + framePath(preview.frameSrc, index) + '")';
    };
    var stop = function () {
      if (!playTimer) return;
      clearInterval(playTimer);
      playTimer = null;
      if (stillUrl) thumb.style.backgroundImage = 'url("' + stillUrl + '")';
      else showFrame(still);
    };
    var startPlaying = function () {
      if (activePreviewCard !== card || playTimer || Date.now() < previewSuppressUntil) return;
      frameIndex = 0;
      showFrame(frameIndex);
      playTimer = setInterval(function () {
        frameIndex = (frameIndex + 1) % frameCount;
        showFrame(frameIndex);
      }, frameDelay);
    };
    var play = function () {
      if (!isAnimated || playTimer || frameCount < 2 || Date.now() < previewSuppressUntil) return;
      if (preview.__ready) {
        startPlaying();
        return;
      }
      var urls = [];
      for (var f = 0; f < frameCount; f++) urls.push(framePath(preview.frameSrc, f));
      preloadFrames(urls, function () {
        preview.__ready = true;
        if (card.matches(":hover")) startPlaying();
      });
    };
    var indexedStill = Number(preview.stillFrame);
    var still = stillIndex === undefined
      ? (isFinite(indexedStill) && indexedStill >= 0 ? indexedStill : Math.floor(frameCount / 2))
      : stillIndex;
    if (still < 0) still = 0;
    if (still > frameCount - 1) still = frameCount - 1;
    // 显式 stillSrc 是索引生成时选出的可见静止帧；优先用它，避免首帧全黑。
    if (stillUrl) thumb.style.backgroundImage = 'url("' + stillUrl + '")';
    else showFrame(still);
    if (isAnimated && frameCount > 1) {
      bindHoverPreview(card, play, stop);
    }
  }

  /** 插件名：数据层是中文 key，显示时按语言换 */
  function pluginLabel(plugin) {
    if (plugin === "内置") return L("filter.builtin");
    if (plugin === "其它插件") return L("filter.other");
    return plugin;
  }

  function createCard(item) {
    var card = document.createElement("div");
    card.className = "effect-card" + (item.stale ? " stale" : "");
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", AEV_ViewModel.resolveName(item, state.lang));

    var thumb = document.createElement("div");
    thumb.className = "thumb";
    if (item.hasPreview) {
      var preview = item.preview;
      var webpSequence = preview.format === "webp-sequence" ||
        /\.webp$/i.test(String(preview.frameSrc || preview.src || ""));
      // 单文件动画（webpSrc）是新的打包形态：一个文件里装着整段动画。
      // 旧判定把「24 帧 / 24fps」写死成必要条件，导致 8 帧、13 帧的效果
      // 即使带 webpSrc 也被判成静态、永不 hover 起播。这里改为按「是否多帧」判定，
      // 帧数只用于决定要不要播，不再用作格式校验。
      var webpAnimated = !!preview.webpSrc && Number(preview.frames) > 1;
      var previewCurrent =
        webpAnimated ||
        webpSequence ||
        (Number(preview.effectPreviewVersion) === 2 &&
          Number(preview.frames) === 24 &&
          Number(preview.fps) === 24);
      var isAnimated =
        previewCurrent &&
        state.staticPreviews[item.matchName] !== true &&
        (!preview.frameSrc || (preview.frames || 1) > 1);
      var stillIndex = undefined;
      attachPreview(thumb, card, preview, isAnimated, stillIndex);
    } else {
      var placeholder = document.createElement("span");
      placeholder.className = "thumb-placeholder";
      var skipReason = state.pluginBlacklist[item.matchName];
      if (skipReason) {
        placeholder.textContent = state.lang === "zh" ? "已跳过" : "Skipped";
        card.title = (state.lang === "zh" ? "已跳过：" : "skipped: ") + skipReason;
      } else if (item.plugin !== "内置") {
        placeholder.textContent = state.lang === "zh" ? "待离线生成" : "Offline render";
      } else {
        placeholder.textContent = state.lang === "zh" ? "无预览" : "No preview";
      }
      thumb.appendChild(placeholder);
    }
    thumb.appendChild(favoriteButton("effects", item.matchName, render));

    /* hover 时浮出的「加到选中层」入口。
       双击仍是主路径；+ 只是给鼠标用户一个可见的替代。 */
    var addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "card-plus";
    addButton.textContent = "+";
    addButton.title = L("card.addButton");
    addButton.setAttribute("aria-label", L("card.addButton"));
    addButton.addEventListener("click", function (event) {
      event.stopPropagation();
      applyToSelectedLayer(item);
    });
    addButton.addEventListener("dblclick", function (event) {
      event.stopPropagation();
    });
    thumb.appendChild(addButton);

    var copy = document.createElement("div");
    copy.className = "card-copy";

    var name = document.createElement("span");
    name.className = "card-name";
    name.textContent = AEV_ViewModel.resolveName(item, state.lang);

    var meta = document.createElement("span");
    meta.className = "card-meta";
    var dot = document.createElement("span");
    dot.className = "plugin-dot" + (item.installed === false ? " missing" : "");
    var category = document.createElement("span");
    category.className = "card-category";
    var categoryText = AEV_ViewModel.resolveCategory(item, state.lang);
    if (item.installed === false) {
      categoryText = state.lang === "zh" ? "当前机器未安装" : "Not installed";
    }
    /* item.plugin 是数据层的 key（"内置" / "其它插件"），过滤逻辑依赖它，
       所以不能改数据；只在显示时换成当前语言。 */
    category.textContent =
      categoryText.indexOf(item.plugin) === 0
        ? categoryText
        : pluginLabel(item.plugin) + " · " + categoryText;

    meta.appendChild(dot);
    meta.appendChild(category);
    copy.appendChild(name);
    copy.appendChild(meta);
    card.appendChild(thumb);
    card.appendChild(copy);
    // 双击 = 把这个效果加到 AE 当前选中的图层。
    // 单击不做任何事：效果墙是浏览用的，误加效果会污染用户的工程。
    card.addEventListener("dblclick", function () {
      applyToSelectedLayer(item);
    });
    // 键盘可达：Enter / Space 明确执行「加到选中层」，与双击等价。
    card.addEventListener("keydown", function (event) {
      if (event.target !== card) return;
      if (
        event.key === "Enter" ||
        event.key === " " ||
        event.keyCode === 13 ||
        event.keyCode === 32
      ) {
        event.preventDefault();
        applyToSelectedLayer(item);
      }
    });
    return card;
  }

  var lazyCardObserver = null;

  /** 只创建视口附近的完整卡片；离屏项保留轻量槽位。 */
  function renderLazyCards(container, items, slotClass, factory) {
    if (!container) return;
    if (lazyCardObserver) lazyCardObserver.disconnect();
    container.textContent = "";

    function makeSlot(item) {
      var slot = document.createElement("div");
      var card = null;
      slot.className = "card-slot " + slotClass;
      slot.__mount = function () {
        if (card) return;
        card = factory(item);
        slot.appendChild(card);
        slot.classList.add("mounted");
      };
      slot.__unmount = function () {
        if (!card) return;
        if (activePreviewCard === card) stopAllPreviewPlayback();
        if (card.parentNode === slot) slot.removeChild(card);
        card = null;
        slot.classList.remove("mounted");
      };
      return slot;
    }

    if (!window.IntersectionObserver) {
      var all = document.createDocumentFragment();
      for (var a = 0; a < items.length; a++) {
        var fallbackSlot = makeSlot(items[a]);
        fallbackSlot.__mount();
        all.appendChild(fallbackSlot);
      }
      container.appendChild(all);
      return;
    }

    var scrollRoot = container.closest(".preset-main, main") || null;
    lazyCardObserver = new IntersectionObserver(function (entries, observer) {
      if (observer !== lazyCardObserver) return;
      for (var i = 0; i < entries.length; i++) {
        var slot = entries[i].target;
        if (entries[i].isIntersecting) slot.__mount();
        else slot.__unmount();
      }
    }, { root: scrollRoot, rootMargin: "400px 0px", threshold: 0.01 });

    var fragment = document.createDocumentFragment();
    var slots = [];
    for (var i = 0; i < items.length; i++) {
      var slot = makeSlot(items[i]);
      slots.push(slot);
      fragment.appendChild(slot);
    }
    container.appendChild(fragment);
    for (var j = 0; j < slots.length; j++) lazyCardObserver.observe(slots[j]);
    /* 首批卡片立即挂载，避免滚动到新页面时出现一帧空槽位。 */
    var initial = Math.min(slots.length, 12);
    for (var k = 0; k < initial; k++) slots[k].__mount();
  }

  /**
   * 把效果加到 AE 里当前选中的图层。
   *
   * 走引擎侧的 AEV_Apply.addToSelectedJson：那边负责找合成与选中层、
   * 挂效果、内置效果套显式配方（插件效果一个参数都不碰）。
   */
  function applyToSelectedLayer(item) {
    if (!state.extensionPath) {
      setStatus(state.lang === "zh" ? "扩展路径未知，请先点「重新扫描」" : "Unknown extension path", true);
      return;
    }
    var label = AEV_ViewModel.resolveName(item, state.lang);
    engine(
      "AEV_Apply.addToSelectedJson(" + JSON.stringify(item.matchName) + ")",
      function (result) {
        var data = parseEngineResult(result);
        if (!data || data.status !== "ok") {
          var reason = (data && data.reason) || "";
          var message;
          if (reason === "no_layer") {
            message = state.lang === "zh"
              ? "请先在 AE 里选中一个图层，再双击效果"
              : "Select a layer in AE first, then double-click an effect";
          } else if (reason === "no_comp") {
            message = state.lang === "zh"
              ? "AE 里没有打开的合成"
              : "No composition open in AE";
          } else {
            message = state.lang === "zh"
              ? "添加失败：" + reason
              : "Failed to add: " + reason;
          }
          setStatus(message, true);
          return;
        }
        recordRecent("effects", item.matchName);
        render();
        setStatus(
          (state.lang === "zh" ? "已把「" : "Added ") +
            label +
            (state.lang === "zh" ? "」加到图层「" : "\" to layer \"") +
            (data.layer || "?") +
            (state.lang === "zh" ? "」" : "\""),
          false
        );
      }
    );
  }

  function recentIdsFor(kind, items, idGetter) {
    var valid = {};
    var ids = {};
    for (var i = 0; i < items.length; i++) {
      var id = String(idGetter(items[i]) || "");
      if (id) valid[id] = true;
    }
    if (window.AEV_Recent && typeof window.AEV_Recent.list === "function") {
      var rows = window.AEV_Recent.list(kind, Object.keys(valid));
      for (var r = 0; r < rows.length; r++) ids[rows[r]] = true;
    }
    return ids;
  }

  function recordRecent(kind, id) {
    if (!window.AEV_Recent || typeof window.AEV_Recent.record !== "function") return;
    window.AEV_Recent.record(kind, id);
    if (kind === "effects") state.recentEffectIds[String(id)] = true;
    else state.recentPresetIds[String(id)] = true;
  }
  function render() {
    if (state.view !== "effects") return;
    stopAllPreviewPlayback();
    state.recentEffectIds = recentIdsFor("effects", state.items, function (item) { return item.matchName; });
    var visible = AEV_ViewModel.filterItems(state.items, {
      lang: state.lang,
      query: state.query
    });
    var sidebarItems = visible;
    // 分类与收藏是两个独立条件，可以同时生效。
    if (state.category) {
      var narrowed = [];
      for (var c = 0; c < visible.length; c++) {
        if (AEV_ViewModel.categoryKey(visible[c]) === state.category) {
          narrowed.push(visible[c]);
        }
      }
      visible = narrowed;
    }
    if (state.effectFavoritesOnly) {
      var favoriteItems = [];
      for (var f = 0; f < visible.length; f++) {
        if (isFavorite("effects", visible[f].matchName)) favoriteItems.push(visible[f]);
      }
      visible = favoriteItems;
    }
    if (state.recentEffectsOnly) {
      var recentItems = [];
      for (var rf = 0; rf < visible.length; rf++) {
        if (state.recentEffectIds[visible[rf].matchName]) recentItems.push(visible[rf]);
      }
      visible = recentItems;
    }
    // 有搜索词时保留搜索评分顺序；无搜索词时按 AE 分类排列。
    if (!state.query) visible = AEV_ViewModel.sortItems(visible, "category", state.lang);

    var grid = byId("previewGrid");
    var empty = byId("emptyState");
    renderLazyCards(grid, visible, "effect-slot", createCard);
    empty.hidden = visible.length !== 0;
    renderSidebar(sidebarItems);
  }

  /**
   * 左侧分类栏。
   * 分类顺序取自 AE 菜单（catalog 里首次出现的顺序），
   * 计数取当前插件筛选后的结果，所以切来源时数字会跟着变。
   */
  function renderSidebar(visible) {
    var list = byId("categoryList");
    if (!list) return;
    var stats = AEV_ViewModel.categoryCounts(visible, state.lang);
    var order = state.categoryOrder.length
      ? state.categoryOrder
      : Object.keys(stats.counts);

    list.textContent = "";
    var total = visible.length;
    var favoriteCount = 0;
    var recentCount = 0;
    for (var f = 0; f < visible.length; f++) {
      if (isFavorite("effects", visible[f].matchName)) favoriteCount++;
      if (state.recentEffectIds[visible[f].matchName]) recentCount++;
    }

    list.appendChild(
      categoryButton("__favorites__", L("favorites.filter"), favoriteCount, state.effectFavoritesOnly, true)
    );
    list.appendChild(recentCategoryButton(recentCount));
    list.appendChild(
      categoryButton("", state.lang === "zh" ? "全部分类" : "All categories", total, !state.category && !state.recentEffectsOnly, false)
    );

    for (var i = 0; i < order.length; i++) {
      var key = order[i];
      var count = stats.counts[key];
      if (!count) continue;
      var label = stats.labels[key] || key;
      list.appendChild(categoryButton(key, label, count, state.category === key, false));
    }

    // catalog 里没有但确实存在的分类（理论上不会出现）兜底追加
    var extra = [];
    for (var name in stats.counts) {
      if (order.indexOf(name) < 0) extra.push(name);
    }
    for (var e = 0; e < extra.length; e++) {
      list.appendChild(
        categoryButton(extra[e], stats.labels[extra[e]] || extra[e], stats.counts[extra[e]], state.category === extra[e], false)
      );
    }
  }

  function recentCategoryButton(count) {
    var li = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "category-item recent-category" + (state.recentEffectsOnly ? " active" : "");
    button.appendChild(textSpan("category-label", L("recent.filter")));
    button.appendChild(textSpan("category-count", String(count)));
    button.addEventListener("click", function () {
      // 最近使用是一个独立分类：与普通分类单选互斥，再点一次保持选中。
      state.recentEffectsOnly = true;
      state.category = "";
      render();
    });
    li.appendChild(button);
    return li;
  }
  function categoryButton(key, label, count, active, favoriteRow) {
    var li = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "category-item" +
      (favoriteRow ? " favorite-category" : "") +
      (active ? " active" : "");
    button.setAttribute("data-key", key);

    var text = document.createElement("span");
    text.className = "category-label";
    text.textContent = label;

    var badge = document.createElement("span");
    badge.className = "category-count";
    badge.textContent = String(count);

    button.appendChild(text);
    button.appendChild(badge);
    button.addEventListener("click", function () {
      if (favoriteRow) state.effectFavoritesOnly = !state.effectFavoritesOnly;
      else {
        state.category = key;
        state.recentEffectsOnly = false;
      }
      render();
    });
    li.appendChild(button);
    return li;
  }

  /** 取当前语言的文案。args 可选，替换 {0} {1}…；字典在 js/i18n.js */
  function L(key, args) {
    if (typeof AEV_t === "function") return AEV_t(key, state.lang, args);
    return key;
  }

  function setLanguage(lang) {
    state.lang = lang;
    /* 静态文案：HTML 上标了 data-i18n 的全部换掉（按钮 title、占位符…） */
    if (typeof AEV_applyI18n === "function") AEV_applyI18n(lang);
    if (window.AEV_Orbit) AEV_Orbit.sync();
    /* 底栏那条是上一次操作留下的、用旧语言拼出来的字符串，
       语言一换它就不再匹配 —— 直接回到「就绪」 */
    setStatus(L("status.ready"), false);
    render();
    // 曲线视图的标签（预设下拉、提示语）跟着语言走
    if (window.AEV_CurveUI && typeof AEV_CurveUI.relang === "function") {
      AEV_CurveUI.relang();
    }
    if (window.AEV_MaterialsUI) AEV_MaterialsUI.setLanguage(lang);
    if (state.view === "presets") renderPresetList();
    var presetDeleteText = byId("presetDeleteText");
    var presetDeleteDialog = byId("presetDeleteDialog");
    if (presetDeleteDialog && !presetDeleteDialog.hidden && presetDeleteText) {
      presetDeleteText.textContent = L("preset.deleteQuestion", [state.deletePresetName]);
    }
  }

  /**
   * 卡片大小：底栏 +/- 按钮控制「每行卡片数」。
   *
   * 网格用 repeat(N, minmax(0, 1fr)) 等分可用宽度，卡片始终铺满面板；
   * --view-size 写成由 N 反推出的实际卡片宽度，原有字号自适应、
   * compact 逻辑与素材预览高度继续沿用它。
   *
   * 列数范围由面板宽度限制：下限保证单卡不宽于旧滑块上限（避免被拉得过大），
   * 上限保证卡片不窄于 56px（避免挤成一团）。
   */
  var THUMB_MIN_CARD = 56;
  var THUMB_MAX = 360;
  var MATERIAL_THUMB_MAX = 180;
  var THUMB_COMPACT = 80;
  var THUMB_GRID_GAP = 8;
  var thumbPreferredColumns = { effects: 0, presets: 0, materials: 0 };
  var thumbLegacySizes = { effects: 132, presets: 180, materials: 132 };

  function thumbMaxFor(view) {
    return view === "materials" ? MATERIAL_THUMB_MAX : THUMB_MAX;
  }

  function loadThumbPreferences() {
    if (!window.AEV_Prefs) return;
    for (var view in thumbPreferredColumns) {
      if (!thumbPreferredColumns.hasOwnProperty(view)) continue;
      var columns = AEV_Prefs.thumbColumns(view);
      if (columns) thumbPreferredColumns[view] = columns;
      // 旧数据只存像素尺寸；首次使用前按当前面板宽度换算成列数，不删除旧键。
      var legacy = AEV_Prefs.thumbSize(view);
      if (legacy) thumbLegacySizes[view] = legacy;
    }
  }

  function thumbGridId(view) {
    if (view === "effects") return "previewGrid";
    if (view === "presets") return "presetList";
    if (view === "materials") return "materialGrid";
    return "";
  }

  /** 当前视图的卡片网格实际可用宽度；隐藏视图返回 0。 */
  function availableThumbWidth(view) {
    var grid = byId(thumbGridId(view));
    var width = grid ? grid.clientWidth : 0;
    return width > 0 ? Math.floor(width) : 0;
  }

  function thumbColumnBounds(view) {
    var width = availableThumbWidth(view);
    if (width <= 0) {
      var legacyWidth = thumbLegacySizes[view] || thumbLegacySizes.effects;
      width = Math.max(THUMB_MIN_CARD, legacyWidth * 3);
    }
    var maxColumns = Math.max(
      1,
      Math.floor((width + THUMB_GRID_GAP) / (THUMB_MIN_CARD + THUMB_GRID_GAP))
    );
    var maxCard = thumbMaxFor(view);
    var minColumns = Math.max(
      1,
      Math.ceil((width + THUMB_GRID_GAP) / (maxCard + THUMB_GRID_GAP))
    );
    if (minColumns > maxColumns) minColumns = maxColumns;
    return { width: width, min: minColumns, max: maxColumns };
  }

  /** 旧像素尺寸换算成列数：按旧卡片宽度 + 网格间距估算当时能放几列。 */
  function legacyColumnCount(view, bounds) {
    var legacy = thumbLegacySizes[view] || thumbLegacySizes.effects;
    var columns = Math.floor(
      (bounds.width + THUMB_GRID_GAP) / (legacy + THUMB_GRID_GAP)
    );
    return Math.max(bounds.min, Math.min(bounds.max, columns));
  }

  function syncThumbLayout() {
    var view = state.view;
    if (!state.thumbColumns.hasOwnProperty(view)) return;
    var bounds = thumbColumnBounds(view);
    var preferred = thumbPreferredColumns[view];
    if (!preferred) preferred = legacyColumnCount(view, bounds);
    var columns = Math.max(bounds.min, Math.min(bounds.max, preferred));
    var grid = byId(thumbGridId(view));
    var size = (bounds.width - (columns - 1) * THUMB_GRID_GAP) / columns;
    // .grid 在 compact 下把间距收到 6px；按实际间距反推卡片宽度，
    // 让 --view-size 仍然等于真实列宽（预设网格没有 compact 间距规则）。
    var compact = size < THUMB_COMPACT;
    if (grid && grid.classList.contains("grid") && compact) {
      size = (bounds.width - (columns - 1) * 6) / columns;
    }
    size = Math.round(size * 100) / 100;

    state.thumbColumns[view] = columns;
    state.thumbSizes[view] = size;
    document.documentElement.style.setProperty("--view-size", size + "px");
    var fontMain = Math.max(10, Math.min(18, size * 0.075));
    var fontMeta = Math.max(9, Math.min(13, size * 0.055));
    var textPad = Math.max(3, Math.min(10, size * 0.035));
    var textGap = Math.max(2, Math.min(6, size * 0.015));
    document.documentElement.style.setProperty("--card-font-main", fontMain.toFixed(1) + "px");
    document.documentElement.style.setProperty("--card-font-meta", fontMeta.toFixed(1) + "px");
    document.documentElement.style.setProperty("--card-text-pad", textPad.toFixed(1) + "px");
    document.documentElement.style.setProperty("--card-text-gap", textGap.toFixed(1) + "px");

    if (grid) {
      grid.classList.toggle("compact", compact);
      grid.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
    }
    var output = byId("thumbSizeValue");
    if (output) output.textContent = String(columns);
    var down = byId("thumbSizeDown");
    var up = byId("thumbSizeUp");
    if (down) down.disabled = columns <= bounds.min;
    if (up) up.disabled = columns >= bounds.max;
  }

  function changeThumbColumns(delta) {
    var view = state.view;
    if (!state.thumbColumns.hasOwnProperty(view)) return;
    var bounds = thumbColumnBounds(view);
    var current = state.thumbColumns[view] ||
      thumbPreferredColumns[view] ||
      legacyColumnCount(view, bounds);
    var next = current + delta;
    if (next < bounds.min || next > bounds.max) return;
    thumbPreferredColumns[view] = next;
    if (window.AEV_Prefs) AEV_Prefs.setThumbColumns(view, next);
    syncThumbLayout();
  }

  function syncThumbControl(view) {
    var wrap = byId("sizeSliderWrap");
    var visible = view !== "curve";
    if (wrap) wrap.hidden = !visible;
    if (!visible || !state.thumbColumns.hasOwnProperty(view)) return;
    syncThumbLayout();
  }

  function setStatus(text, isError) {
    var status = byId("statusText");
    status.textContent = text;
    // 底栏固定单行省略，长错误详情挂到 title 上仍能看全
    status.title = text;
    status.className = isError ? "error" : "";
  }

  /**
   * 重新读取当前预览与 AE 效果清单。
   * @param {function} done    完成回调
   * @param {boolean} force    true = 强制重扫 AE 效果清单
   */
  function refresh(done, force) {
    setStatus(state.lang === "zh" ? "正在扫描 AE 效果…" : "Scanning AE effects…", false);
    // 重新扫描会把卡片全部重建；旧预览的 Image/base64 缓存没有复用价值，
    // 先释放掉，避免一次「重新扫描」在面板里留下上一轮的整库预览。
    clearPreviewCaches();

    loadJson("data/names.json", function (namesError, namesData) {
      if (namesError) {
        finish(namesError);
        return;
      }
      var names = {};
      for (var i = 0; i < namesData.items.length; i++) {
        names[namesData.items[i].matchName] = namesData.items[i];
      }
      state.names = names;

      loadJson("data/manifest.json", function (manifestError, manifestData) {
        if (manifestError) {
          finish(manifestError);
          return;
        }
        state.previews = {};
        state.previewVariants = {};
        /* 不再有 sheets/sheet 索引：那是「一张整网 + 按 cell 切格」时代的产物。
           现在每个预览自带文件（帧序列的 frameSrc 或单文件的 webpSrc），
           src 只作为缺字段时的兜底，不再从 sheets 里反查。 */
        for (var p = 0; p < manifestData.items.length; p++) {
          var preview = manifestData.items[p];
          if (!preview.src && preview.frameSrc) {
            // 帧序列没有单张 src 时，用第 0 帧兜底（静止态显示用）
            preview.src = String(preview.frameSrc).replace("%04d", "0000");
          }
          addPreviewVariant(preview);
        }

        // ---- 插件 L2 预览（可选索引，首次安装时不存在） ----
        // 只合入显示用的 state.previews；面板不写回任何预览索引。
        loadOptionalJson("data/plugin_manifest.json", function (pluginData) {
          loadOptionalJson("data/plugin_blacklist.json", function (blacklistData) {
            state.pluginBlacklist = {};
            var blackItems = (blacklistData && blacklistData.items) || [];
            for (var b = 0; b < blackItems.length; b++) {
              state.pluginBlacklist[blackItems[b].matchName] =
                blackItems[b].reason || "crash";
            }

            state.pluginPreviewCount = 0;
            var pluginItems = (pluginData && pluginData.items) || [];
            for (var q = 0; q < pluginItems.length; q++) {
              var pluginPreview = pluginItems[q];
              // 帧序列的第 0 帧作为 src 兜底（静止时不依赖轮播）
              if (!pluginPreview.src && pluginPreview.frameSrc) {
                pluginPreview.src = pluginPreview.frameSrc.replace("%04d", "0000");
              }
              addPreviewVariant(pluginPreview);
              state.pluginPreviewCount++;
            }

            // 静态预览名单：这些条目各帧内容完全相同，播起来只会闪。
            // 由 tools/mark_animated.mjs 生成；没有这个文件时全部当动态。
            loadOptionalJson("data/animated.json", function (animData) {
              state.staticPreviews = {};
              var animItems = (animData && animData.items) || [];
              for (var an = 0; an < animItems.length; an++) {
                if (animItems[an].animated === false) {
                  state.staticPreviews[animItems[an].matchName] = true;
                }
              }

              getCatalog(function (catalogError, catalogData) {
                if (catalogError) {
                  finish(catalogError);
                  return;
                }
                state.catalog = catalogData.effects;
                selectPreviews();
                // 分类顺序 = AE 菜单里的顺序（catalog 里各类首次出现的次序）
                state.categoryOrder = AEV_ViewModel.categoryOrder(state.catalog);
                checkStale(function () {
                  rebuildItems();
                  render();
                  var staleCount = Object.keys(state.stale).length;
                  var ready = state.lang === "zh" ? "效果库已就绪" : "Library ready";
                  if (staleCount > 0) {
                    ready +=
                      state.lang === "zh"
                        ? "（" + staleCount + " 张预览待刷新）"
                        : " (" + staleCount + " previews stale)";
                  }
                  setStatus(ready, false);
                  if (done) done(null);
                });
              }, force);
            });
          });
        });
      });
    });

    function finish(error) {
      setStatus(String(error.message || error), true);
      if (done) done(error);
    }
  }

  /* ---------- 生成队列：与 engine/*.jsx 的唯一交互面 ---------- */

  function parseEngineResult(text) {
    if (!text) return { status: "error", reason: "empty_result" };
    if (text.indexOf("ERR") === 0) return { status: "error", reason: text };
    try {
      return JSON.parse(text);
    } catch (error) {
      return { status: "error", reason: "bad_json" };
    }
  }

  function engine(expr, callback) {
    Bridge.runEngine(state.extensionPath, expr, callback);
  }

  /** 扩展路径可能在面板刚启动或引擎异常后为空；操作时重取一次，不能静默吞掉点击。 */
  function ensureExtensionPath(callback) {
    if (state.extensionPath) {
      callback(null, state.extensionPath);
      return;
    }
    Bridge.getExtensionPath(function (extensionPath) {
      if (!extensionPath) {
        callback(new Error(L("msg.noExtDir")));
        return;
      }
      state.extensionPath = extensionPath;
      callback(null, extensionPath);
    });
  }

  /** 向 AE 侧核对缓存指纹：哪些预览是「图还在但配方/素材变了」。
   *  没有这条，改了配方就只能靠人工删图重渲，用户永远不知道旧图已经不代表当前配方。
   */
  function checkStale(callback) {
    state.stale = {};
    if (!state.extensionPath) {
      callback();
      return;
    }
    engine(
      "AEV_PreviewGen.staleList(" +
        JSON.stringify(state.extensionPath) + "," +
        JSON.stringify(state.effectBackground) +
        ")",
      function (result) {
        var data = parseEngineResult(result);
        if (data && data.stale) {
          for (var i = 0; i < data.stale.length; i++) {
            state.stale[data.stale[i]] = true;
          }
        }
        callback();
      }
    );
  }

  function zeroPad(value, width) {
    var text = String(value);
    while (text.length < width) text = "0" + text;
    return text;
  }

  /** 帧序列模板 "thumbs/batch_000_%04d.png" -> "data/thumbs/batch_000_0001.png" */
  function framePath(template, index) {
    return dataUrl(String(template).replace("%04d", zeroPad(index, 4)));
  }

  /** 外部预览的 base64 缓存：按总字符数做 FIFO 淘汰，避免无上限增长。 */
  function cachePreviewData(key, url) {
    if (!url) return url;
    // 单条就超过预算的文件不缓存：存进去也马上会被自己挤掉，徒增抖动。
    if (url.length + key.length > PREVIEW_DATA_CACHE_MAX_CHARS) return url;
    if (state.previewDataCache.hasOwnProperty(key)) {
      previewDataCacheChars -= state.previewDataCache[key].length + key.length;
    } else {
      previewDataCacheOrder.push(key);
    }
    state.previewDataCache[key] = url;
    previewDataCacheChars += url.length + key.length;
    while (previewDataCacheChars > PREVIEW_DATA_CACHE_MAX_CHARS && previewDataCacheOrder.length) {
      var oldest = previewDataCacheOrder.shift();
      if (!state.previewDataCache.hasOwnProperty(oldest)) continue;
      previewDataCacheChars -= state.previewDataCache[oldest].length + oldest.length;
      delete state.previewDataCache[oldest];
    }
    return url;
  }

  function externalPreviewUrl(root, relative) {
    var key = root + "/" + relative;
    if (state.previewDataCache[key]) return state.previewDataCache[key];
    if (window.cep && window.cep.fs && typeof window.cep.fs.readFile === "function") {
      var encoding = window.cep.encoding && window.cep.encoding.Base64;
      if (encoding !== undefined) {
        var nativePath = key.replace(/\//g, "\\");
        var result = window.cep.fs.readFile(nativePath, encoding);
        if (result && result.err === 0 && result.data) {
          var ext = String(relative).toLowerCase().split(".").pop();
          var mime = ext === "webp" ? "image/webp"
            : ext === "png" ? "image/png"
            : ext === "jpg" || ext === "jpeg" ? "image/jpeg"
            : ext === "gif" ? "image/gif"
            : "application/octet-stream";
          // CEP 的 readFile(Base64) 可能带换行；直接放进 CSS url() 会被
          // Chromium 判为无效，缩略图就是空的。先去掉所有空白。
          var base64 = String(result.data).replace(/\s/g, "");
          var url = "data:" + mime + ";base64," + base64;
          return cachePreviewData(key, url);
        }
      }
    }
    return "file:///" + encodeURI(key).replace(/#/g, "%23");
  }

  /** 文件系统中的中文目录和空格必须编码后再交给旧版 CEP。 */
  function dataUrl(relative) {
    var value = String(relative || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (value.indexOf("templates/") === 0 && state.templateRoot) {
      return externalPreviewUrl(state.templateRoot, value.slice(10));
    }
    if (value.indexOf("previews/") === 0) {
      var previewRelative = value.substring(9).split("/").map(encodeURIComponent).join("/");
      if (!state.previewRoot) return "data/previews/" + previewRelative;
      var root = String(state.previewRoot).replace(/\\/g, "/").replace(/\/+$/, "");
      var extensionRoot = String(state.extensionPath || "").replace(/\\/g, "/").replace(/\/+$/, "");
      var extensionLower = extensionRoot.toLowerCase();
      var rootLower = root.toLowerCase();
      if (extensionRoot && (rootLower === extensionLower + "/data" || rootLower.indexOf(extensionLower + "/data/") === 0)) {
        var dataSuffix = root.substring(extensionRoot.length + "/data".length).replace(/^\/+/, "");
        return "data/" + (dataSuffix ? dataSuffix + "/" : "") + previewRelative;
      }
      return externalPreviewUrl(root, value.substring(9));
    }
    if (value.indexOf("data/") === 0) value = value.substring(5);
    if (!value) return "data/";
    return "data/" + value.split("/").map(encodeURIComponent).join("/");
  }

  /* ---------- 帧预加载（消除首次悬停的闪烁） ---------- */

  /**
   * 预加载一串帧图，全部就绪后回调。
   *
   * 为什么必须预加载：切 background-image 到一个还没加载完的 URL 时，
   * 浏览器会先把旧背景撤掉、新的还没画上 —— 中间那一瞬只剩容器的底色，
   * 看上去就是「闪一下」。第一��悬停时 6 帧全都没缓存，于是连闪 6 下
   * （用户反馈：首次预览效果时会闪几下）。预加载后切换走的是已解码的
   * 缓存，不再有空档。
   *
   * 预加载用的 Image 与 CSS background-image 用同一个 URL，共享同一份
   * HTTP 缓存，所以两者不会各拉一份。
   */
  /* 预加载缓存必须设上限：面板会长时间开着，用户来回浏览几百个效果后，
     每个悬停过的预览都会留下 frames 个 Image 元素；不设上限时这些引用
     永远不会释放（实测 60 个 24 帧效果 = 1440 个 Image 常驻，丢 DOM 并
     强制 GC 后仍然全部存活）。保留最近几张卡片的帧即可覆盖「鼠标在卡片
     之间来回移动」的场景，更早的帧重新悬停时再解码一次。 */
  var FRAME_IMAGE_LIMIT = 120;
  var frameImages = {};
  var frameImageOrder = [];
  var previewSuppressUntil = 0;
  var previewResumeTimer = null;

  /* 外部预览根目录会把每一帧读成 base64 data URL。按字符串长度给缓存
     设预算，避免浏览一遍效果库就把几百 MB 的 base64 常驻在面板进程里
     （实测 60 个 24 帧效果 ≈ 78 MB，丢 DOM 并 GC 后仍在）。 */
  var PREVIEW_DATA_CACHE_MAX_CHARS = 32 * 1024 * 1024;
  var previewDataCacheChars = 0;
  var previewDataCacheOrder = [];

  function clearFrameImages() {
    frameImages = {};
    frameImageOrder = [];
  }

  function clearPreviewDataCache() {
    state.previewDataCache = {};
    previewDataCacheChars = 0;
    previewDataCacheOrder = [];
  }

  function clearPreviewCaches() {
    clearFrameImages();
    clearPreviewDataCache();
  }

  function stopAllPreviewPlayback() {
    if (activePreviewCard) activePreviewCard.__stopPreview();
  }

  function resumeHoveredPreviews() {
    var hovered = document.querySelectorAll(".effect-card:hover, .preset-card:hover");
    for (var i = 0; i < hovered.length; i++) {
      var event = null;
      try {
        event = document.createEvent("CustomEvent");
        event.initCustomEvent("aev:resume-preview", false, false, null);
        hovered[i].dispatchEvent(event);
      } catch (e) {}
    }
  }

  function suppressPreviewPlayback() {
    previewSuppressUntil = Date.now() + 260;
    stopAllPreviewPlayback();
    if (previewResumeTimer) clearTimeout(previewResumeTimer);
    // 等滚动事件安静下来再恢复，避免滚动过程中反复启动/停止动画。
    previewResumeTimer = setTimeout(function () {
      previewResumeTimer = null;
      // 面板已切走时不要再恢复播放：那会把刚释放的帧图重新拉回缓存。
      if (document.hidden) return;
      resumeHoveredPreviews();
    }, 280);
  }

  document.addEventListener("wheel", suppressPreviewPlayback, { passive: true });
  document.addEventListener("scroll", suppressPreviewPlayback, true);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      suppressPreviewPlayback();
      // 面板被切走时把帧图 / base64 缓存释放掉：用户回到 AE 时间线里
      // 工作时，面板没有必要继续占着几十 MB 的预览数据。
      clearPreviewCaches();
    }
  });

  function frameImage(url) {
    var img = frameImages[url];
    if (img) return img;
    img = new Image();
    img.src = url;
    frameImages[url] = img;
    frameImageOrder.push(url);
    while (frameImageOrder.length > FRAME_IMAGE_LIMIT) {
      var oldest = frameImageOrder.shift();
      if (!frameImages.hasOwnProperty(oldest)) continue;
      delete frameImages[oldest];
    }
    return img;
  }

  function preloadFrames(urls, callback) {
    // 内容相同的帧会复用同一个 Image。相同的 load 监听器只触发一次。
    urls = urls.filter(function (url, index) { return urls.indexOf(url) === index; });
    var pending = urls.length;
    if (pending === 0) {
      callback();
      return;
    }
    var done = false;
    function settle() {
      pending--;
      if (pending <= 0 && !done) {
        done = true;
        callback();
      }
    }
    for (var i = 0; i < urls.length; i++) {
      var img = frameImage(urls[i]);
      if (img.complete) {
        settle();
      } else {
        img.addEventListener("load", settle, { once: true });
        img.addEventListener("error", settle, { once: true });
      }
    }
  }

  /* ---------- 预设库（M3） ---------- */

  /* 预设预览的独立索引（不进 L1 的 manifest.json，由离线工具维护）。
     加载顺序就是覆盖优先级：旧离线索引 -> 完整 bundled 包 -> 面板现场索引。
     旧离线索引可能只保留部分 PNG 帧，不能让它在同名/同路径上盖掉完整包。 */
  function loadPresetIndex(done) {
    var byPath = Object.create(null);
    var shared = Object.create(null);
    function addPresetPreview(item) {
      if (!hasPresetPreview(item) || !item.path) return;
      var path = AEV_Prefs.pathKey(item.path);
      var prior = byPath[path];
      if (prior && !item.custom && (prior.previewKey ||
          (prior.background === "text" && item.background && item.background !== "text"))) return;
      byPath[path] = item;
      AEV_PresetIdentity.add(shared, item);
    }
    loadOptionalJson("data/preset_plugin_manifest.json", function (pluginData) {
      var pluginItems = (pluginData && pluginData.items) || [];
      for (var q = 0; q < pluginItems.length; q++) addPresetPreview(pluginItems[q]);
      loadOptionalJson("data/bundled_preset_manifest.json", function (bundledData) {
        var bundledItems = (bundledData && bundledData.items) || [];
        for (var b = 0; b < bundledItems.length; b++) addPresetPreview(bundledItems[b]);
        loadOptionalJson("data/preset_manifest.json", function (data) {
          var items = (data && data.items) || [];
          for (var i = 0; i < items.length; i++) addPresetPreview(items[i]);
          engine('AEV_Store.readText("preset_custom_previews.json")', function (raw) {
            var custom = parseEngineResult(raw);
            var rows = (custom && custom.items) || {};
            Object.keys(rows).forEach(function (key) {
              var row = rows[key];
              if (!row || !AEV_PresetIdentity.key(row)) return;
              row.custom = true;
              addPresetPreview(row);
            });
            state.presetPreviewsByPath = byPath;
            state.sharedPresetPreviews = shared;
            if (done) done();
          });
        });
      });
    });
  }

  function hasPresetPreview(preview) {
    return !!(preview && (preview.webpSrc || preview.frameSrc || preview.src || preview.stillSrc));
  }

  function previewForPreset(item) {
    if (!item) return null;
    var key = AEV_Prefs && AEV_Prefs.pathKey
      ? AEV_Prefs.pathKey(item && item.path)
      : "";
    var preview = AEV_PresetIdentity.lookup(state.sharedPresetPreviews, item, state.presetPreviewsByPath[key]);
    return hasPresetPreview(preview) ? preview : null;
  }

  function refreshPresetPreviews() {
    if (state.view !== "presets" || !state.extensionPath || state.presetIndexLoading) return;
    state.presetIndexLoading = true;
    // Hub 切换预览根目录后，面板可能仍开着；刷新索引时必须同时重读根目录，
    // 否则新渲染的 previews/presets/... 会被解析到旧根目录，卡片只剩「未生成」。
    var previousPreviewRoot = state.previewRoot;
    loadPreviewRoot(function () {
      loadPresetRoot(function () {
        loadPresetIndex(function () {
          state.presetIndexLoading = false;
          clearFrameImages();
          // 根目录变了，旧的 base64 缓存（key 里含旧根）全部作废。
          if (state.previewRoot !== previousPreviewRoot) clearPreviewDataCache();
          renderPresetList();
        });
      });
    });
  }

  function updatePresetOrganizer(data) {
    var doc = data && typeof data === "object" ? data : {};
    state.presetOrganizer = {
      categories: doc.categories || [],
      assignments: doc.assignments || {},
      favorites: doc.favorites || {}
    };
  }

  function presetCategories() {
    return state.presetOrganizer.categories || [];
  }

  function presetCategoryFor(path) {
    var key = AEV_Prefs.pathKey(path);
    return String((state.presetOrganizer.assignments || {})[key] || "");
  }

  function libraryFolderPaths() {
    var folders = {};
    function addFolder(folder) {
      if (!folder) return;
      var parts = String(folder).split("/");
      for (var p = 1; p <= parts.length; p++) {
        folders[parts.slice(0, p).join("/")] = true;
      }
    }
    for (var f = 0; f < state.presetFolders.length; f++) addFolder(state.presetFolders[f]);
    for (var i = 0; i < state.presets.length; i++) {
      if (state.presets[i].external) continue;
      addFolder(presetFolderPath(state.presets[i]));
    }
    var out = [];
    for (var key in folders) {
      if (folders.hasOwnProperty(key)) out.push(key);
    }
    out.sort(function (a, b) {
      return a.localeCompare(b, state.lang === "zh" ? "zh-Hans-CN" : "en");
    });
    return out;
  }

  function loadPresetOrganizer(done) {
    engine("AEV_PresetCategories.loadJson()", function (result) {
      var data = parseEngineResult(result);
      updatePresetOrganizer(data);
      if (!AEV_Prefs) {
        if (done) done();
        return;
      }

      var legacy = AEV_Prefs.presetOrganizerJson();
      var legacyDoc = parseEngineResult(legacy);
      var hasLegacyCategories =
        legacyDoc && legacyDoc.categories && legacyDoc.categories.length;
      var finish = function () {
        var legacyFavorites = AEV_Prefs.presetFavoritePathsJson();
        var rows = parseEngineResult(legacyFavorites);
        if (!rows || !rows.length) {
          if (done) done();
          return;
        }
        engine(
          "AEV_PresetCategories.importFavoritesJson(" + JSON.stringify(legacyFavorites) + ")",
          function (migrated) {
            var favoriteDoc = parseEngineResult(migrated);
            if (favoriteDoc && favoriteDoc.status !== "error") {
              updatePresetOrganizer(favoriteDoc);
              AEV_Prefs.clearPresetFavorites();
            }
            if (done) done();
          }
        );
      };

      if (!presetCategories().length && hasLegacyCategories) {
        engine("AEV_PresetCategories.importJson(" + JSON.stringify(legacy) + ")", function (migrated) {
          updatePresetOrganizer(parseEngineResult(migrated));
          finish();
        });
      } else {
        finish();
      }
    });
  }

  function prunePresetFavorites(done) {
    var paths = [];
    state.templates.forEach(function (item) { paths.push(item.path); });
    for (var i = 0; i < state.presets.length; i++) {
      if (state.presets[i] && state.presets[i].path) paths.push(state.presets[i].path);
    }
    engine("AEV_PresetCategories.pruneFavoritesJson(" + JSON.stringify(paths) + ")", function (result) {
      var data = parseEngineResult(result);
      if (data && data.status !== "error") updatePresetOrganizer(data);
      if (done) done();
    });
  }

  /** 载入用户自建的预设库（默认目录，或 Hub 设置的预设根目录） */
  function loadPresetLibrary() {
    if (!state.extensionPath) return;
    loadPresetRoot(function () {
      loadPresetOrganizer(function () {
        engine("AEV_Presets.libraryJson()", function (result) {
          var data = parseEngineResult(result);
          if (!data || data.status !== "ok") {
            setStatus(
              state.lang === "zh" ? "读取预设库失败" : "Failed to read preset library",
              true
            );
            return;
          }
          state.presets = data.items || [];
          state.presetFolders = data.folders || [];
          state.presetFolder = data.folder || "";
          function finish() { loadPresetIndex(renderPresetList); }
          if (templateUI) {
            templateUI.load(function (ok) {
              if (ok) prunePresetFavorites(finish);
              else finish();
            });
          } else prunePresetFavorites(finish);
        });
      });
    });
  }

  /** 用户预设（Hub 索引里 sourceKind=user）：按文件夹分层展示 */
  function isUserPreset(item) {
    return !!(item && item.external && item.sourceKind === "user");
  }

  function presetFolderPath(item) {
    return String((item && item.folderPath) || "");
  }

  /** 任一祖先目录被收起时，这一层就不显示 */
  function presetFolderHidden(folder) {
    var parts = String(folder || "").split("/");
    for (var i = 1; i < parts.length; i++) {
      if (state.presetFolderCollapsed[parts.slice(0, i).join("/")]) return true;
    }
    return false;
  }

  function searchPresetItems(items, query) {
    var text = String(query || "").trim();
    if (!text) return items;
    var Search = typeof window !== "undefined" ? window.DreamEngineSearch : null;
    if (Search && typeof Search.search === "function") {
      var records = [];
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        records.push({
          id: item.path || String(i),
          name: item.name,
          aliases: [
            item.category,
            item.source,
            item.folderPath,
            item.external ? "外部预设" : "我的预设"
          ].filter(Boolean),
          category: item.folderPath || item.category || "",
          source: item.source || (item.external ? "外部预设" : "我的预设"),
          _item: item
        });
      }
      return Search.search(text, records).map(function (entry) {
        return entry.record._item;
      });
    }
    var needle = text.toLowerCase();
    var fallback = [];
    for (var f = 0; f < items.length; f++) {
      var row = items[f];
      if (String(row.name + " " + row.category + " " + row.source).toLowerCase().indexOf(needle) !== -1) {
        fallback.push(row);
      }
    }
    return fallback;
  }
  // 最近一次渲染侧栏用的预设集合：展开/收起时只重绘侧栏，不重建卡片
  var lastPresetBase = [];

  function renderPresetList() {
    if (state.view !== "presets") return;
    stopAllPreviewPlayback();
    var list = byId("presetList");
    if (!list) return;
    var library = state.presets.concat(state.templates);
    state.recentPresetIds = recentIdsFor("presets", library, function (item) { return item.path; });
    var base = searchPresetItems(library, state.presetQuery);
    lastPresetBase = base;
    renderPresetSidebar(base);

    var visible = [];
    for (var v = 0; v < base.length; v++) {
      var presetItem = base[v];
      var folderPath = presetFolderPath(presetItem);
      if (state.presetCategory === "__templates__") {
        if (!presetItem.template) continue;
      } else if (state.presetCategory.indexOf("tpl:") === 0) {
        if (!presetItem.template || presetItem.category !== state.presetCategory.slice(4)) continue;
      } else if (state.presetCategory === "__uncategorized__") {
        if (presetItem.template || presetItem.external || folderPath) continue;
      } else if (state.presetCategory.indexOf("folder:") === 0) {
        if (presetItem.external) continue;
        var wantFolder = state.presetCategory.slice(7);
        if (folderPath !== wantFolder && folderPath.indexOf(wantFolder + "/") !== 0) continue;
      } else if (state.presetCategory.indexOf("ae:") === 0) {
        var aeKey = state.presetCategory.substring(3);
        if (aeKey === "用户预设" || aeKey.indexOf("用户预设:") === 0) {
          if (!isUserPreset(presetItem)) continue;
          if (aeKey !== "用户预设") {
            var wantFolder = aeKey.slice("用户预设:".length);
            var itemFolder = presetFolderPath(presetItem);
            if (itemFolder !== wantFolder && itemFolder.indexOf(wantFolder + "/") !== 0) continue;
          }
        } else if (!presetItem.external ||
            (presetItem.source || "AE 内置") !== aeKey) {
          continue;
        }
      } else if (state.presetCategory !== "all") {
        continue;
      }
      if (state.presetFavoritesOnly && !isFavorite("presets", presetItem.path)) continue;
      if (state.presetRecentOnly && !state.recentPresetIds[presetItem.path]) continue;
      visible.push(presetItem);
    }
    if (!state.presetQuery) {
      var locale = state.lang === "zh" ? "zh-Hans-CN" : "en";
      visible.sort(function (a, c) {
        return String(a.name).localeCompare(String(c.name), locale);
      });
    }

    function createPresetCard(item) {
      var card = document.createElement("div");
      card.className = "preset-card";
      card.setAttribute("role", "button");
      card.setAttribute("tabindex", "0");

      var thumb = document.createElement("div");
      thumb.className = "preset-thumb";
      var preview = item.template ? item.preview : previewForPreset(item);
      var animated = !!(
        preview && preview.animated !== false && (preview.frames || 1) > 1
      );
      if (preview) {
        // 静态预设就显示第 0 帧、不绑 hover；动态预设沿用效果卡的
        // 预加载 + 轮播逻辑（静止时停在最后一帧）。
        attachPreview(thumb, card, preview, animated, animated ? undefined : 0);
        if (item.template) thumb.style.backgroundSize = "contain";
        if (!animated) {
          var staticDot = document.createElement("span");
          staticDot.className = "preset-static-dot";
          staticDot.title = state.lang === "zh" ? "静止帧" : "Still frame";
          thumb.appendChild(staticDot);
        }
      } else {
        var placeholder = document.createElement("span");
        placeholder.className = "thumb-placeholder";
        placeholder.textContent = state.lang === "zh" ? "无预览" : "No preview";
        thumb.appendChild(placeholder);
      }
      thumb.appendChild(favoriteButton("presets", item.path, renderPresetList));

      var addButton = document.createElement("button");
      addButton.type = "button";
      addButton.className = "card-plus";
      addButton.textContent = "+";
      if (item.template) addButton.title = L(item.whole ? "tpl.insertComp" : "tpl.insertLayers");
      else addButton.title = L("preset.applyButton");
      addButton.setAttribute("aria-label", addButton.title);
      addButton.addEventListener("pointerdown", function (event) {
        if (event.button !== undefined && event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        applyPreset(item);
      });
      addButton.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
      });
      addButton.addEventListener("keydown", function (event) {
        if (
          event.key !== "Enter" &&
          event.key !== " " &&
          event.keyCode !== 13 &&
          event.keyCode !== 32
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        applyPreset(item);
      });
      addButton.addEventListener("dblclick", function (event) {
        event.stopPropagation();
      });
      thumb.appendChild(addButton);

      if (!item.external && !item.template) (function (preset) {
        var categoryButton = document.createElement("button");
        categoryButton.type = "button";
        categoryButton.className = "preset-category-toggle";
        categoryButton.title = L("preset.moveCategory");
        categoryButton.setAttribute("aria-label", L("preset.moveCategory"));
        var folderSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        folderSvg.setAttribute("viewBox", "0 0 24 24");
        folderSvg.setAttribute("aria-hidden", "true");
        var folderPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        folderPath.setAttribute("d", "M3 7h7l2 2h9v10H3z");
        folderSvg.appendChild(folderPath);
        categoryButton.appendChild(folderSvg);
        categoryButton.addEventListener("click", function (event) {
          event.stopPropagation();
          var rect = event.currentTarget.getBoundingClientRect();
          openPresetCategoryMenu(preset, rect.left, rect.bottom + 4);
        });
        categoryButton.addEventListener("dblclick", function (event) {
          event.stopPropagation();
        });
        card.appendChild(categoryButton);
      })(item);

      var badge = null;
      if (!preview) {
        badge = document.createElement("span");
        badge.className = "preset-badge static";
        badge.textContent = state.lang === "zh" ? "未生成" : "No preview";
      }

      var name = document.createElement("span");
      name.className = "preset-name";
      name.textContent = item.name;

      var category = document.createElement("span");
      category.className = "preset-category";
      category.textContent = item.template
        ? (item.whole ? L("tpl.precomp") : L("tpl.layers", [item.count])) + (item.category ? " · " + item.category : "")
        : item.external
        ? "AE · " + (item.source || "外部预设")
        : presetCategoryLabel(item) || item.category || L("preset.fallbackCategory");

      card.appendChild(thumb);
      if (badge) card.appendChild(badge);
      card.appendChild(name);
      card.appendChild(category);
      bindPresetItem(card, item);
      return card;
    }
    list.classList.toggle("template-grid", state.presetCategory === "__templates__" ||
      state.presetCategory.indexOf("tpl:") === 0);
    renderLazyCards(list, visible, "preset-slot", createPresetCard);
    if (state.presetCategory === "__templates__" && !state.templates.length) {
      list.appendChild(textSpan("template-empty", L("tpl.empty")));
    }
  }

  function bindPresetItem(button, item) {
    button.addEventListener("dblclick", function (event) {
      if (event.target && event.target.closest &&
          event.target.closest(".favorite-toggle,.preset-category-toggle,.card-plus")) {
        return;
      }
      event.preventDefault();
      applyPreset(item);
    });
    button.addEventListener("contextmenu", function (event) {
      if (item.external) return;
      event.preventDefault();
      openPresetCategoryMenu(item, event.clientX, event.clientY);
    });
    button.addEventListener("keydown", function (event) {
      if (event.target !== button) return;
      if (
        event.key === "Enter" ||
        event.key === " " ||
        event.keyCode === 13 ||
        event.keyCode === 32
      ) {
        event.preventDefault();
        applyPreset(item);
      }
    });
  }

  function openDeletePreset(item) {
    var dialog = byId("presetDeleteDialog");
    var text = byId("presetDeleteText");
    if (!dialog || !text) return;
    state.deletePresetPath = item.path;
    state.deletePresetName = item.name;
    text.textContent = L("preset.deleteQuestion", [item.name]);
    var confirm = byId("presetDeleteConfirm");
    if (confirm) confirm.disabled = false;
    dialog.hidden = false;
  }

  function closeDeletePreset() {
    state.deletePresetPath = "";
    state.deletePresetName = "";
    var dialog = byId("presetDeleteDialog");
    if (dialog) dialog.hidden = true;
  }

  function deletePreset() {
    var path = state.deletePresetPath;
    var name = state.deletePresetName;
    if (!path || !state.extensionPath) return;
    var confirm = byId("presetDeleteConfirm");
    if (confirm) confirm.disabled = true;
    engine("AEV_Presets.deleteJson(" + JSON.stringify(path) + ")", function (result) {
      var data = parseEngineResult(result);
      if (data && data.status === "ok") {
        closeDeletePreset();
        setStatus(L("preset.deleted", [name]), false);
        loadPresetLibrary();
        return;
      }
      if (confirm) confirm.disabled = false;
      setStatus(L("preset.deleteFailed", [data && data.reason ? data.reason : L("msg.unknown")]), true);
    });
  }

  function presetCategoryLabel(item) {
    if (item && !item.external) {
      var folder = presetFolderPath(item);
      if (!folder) return "";
      var parts = folder.split("/");
      return parts[parts.length - 1];
    }
    return "";
  }

  function renderPresetSidebar(items) {
    var list = byId("presetCategories");
    if (!list) return;
    list.textContent = "";
    var favoriteCount = 0;
    var recentCount = 0;
    var uncategorized = 0;
    var templateCount = 0;
    var groups = Object.create(null);
    var aeCounts = {};
    var userTotal = 0;
    var userLabel = "用户预设";
    var userFolders = {};
    var libraryFolders = {};
    var allLibraryFolders = libraryFolderPaths();
    for (var lf = 0; lf < allLibraryFolders.length; lf++) {
      libraryFolders[allLibraryFolders[lf]] = 0;
    }
    for (var i = 0; i < items.length; i++) {
      if (isFavorite("presets", items[i].path)) favoriteCount++;
      if (state.recentPresetIds[items[i].path]) recentCount++;
      if (items[i].template) {
        templateCount++;
        var group = items[i].category;
        if (group) groups[group] = (groups[group] || 0) + 1;
        continue;
      }
      if (items[i].external) {
        if (isUserPreset(items[i])) {
          userTotal++;
          if (items[i].source) userLabel = items[i].source;
          var folder = presetFolderPath(items[i]);
          if (folder) {
            var parts = folder.split("/");
            for (var pi = 1; pi <= parts.length; pi++) {
              var folderKey = parts.slice(0, pi).join("/");
              userFolders[folderKey] = (userFolders[folderKey] || 0) + 1;
            }
          }
          continue;
        }
        var source = items[i].source || "AE 内置";
        aeCounts[source] = (aeCounts[source] || 0) + 1;
        continue;
      }
      var localFolder = presetFolderPath(items[i]);
      if (!localFolder) {
        uncategorized++;
        continue;
      }
      var localParts = localFolder.split("/");
      for (var li = 1; li <= localParts.length; li++) {
        var localKey = localParts.slice(0, li).join("/");
        libraryFolders[localKey] = (libraryFolders[localKey] || 0) + 1;
      }
    }

    list.appendChild(presetSidebarRow(
      "__favorites__", L("favorites.filter"), favoriteCount, true
    ));
    list.appendChild(presetSidebarRow(
      "__recent__", L("recent.filter"), recentCount, false, null, true
    ));
    list.appendChild(presetSidebarRow("__templates__", L("tpl.mine"), templateCount, false));
    if (state.presetCategory === "__templates__" || state.presetCategory.indexOf("tpl:") === 0) {
      Object.keys(groups).sort().forEach(function (group) {
        var row = presetSidebarRow("tpl:" + group, group, groups[group], false);
        row.className = "template-group";
        list.appendChild(row);
      });
    }
    list.appendChild(presetSidebarRow(
      "all", L("preset.allCategories"), items.length, false
    ));
    list.appendChild(presetSidebarRow(
      "__uncategorized__", L("preset.uncategorized"), uncategorized, false
    ));

    var libraryKeys = [];
    for (var lk in libraryFolders) {
      if (libraryFolders.hasOwnProperty(lk)) libraryKeys.push(lk);
    }
    libraryKeys.sort(function (a, b) {
      return a.localeCompare(b, state.lang === "zh" ? "zh-Hans-CN" : "en");
    });
    if (libraryKeys.length) {
      var libraryTitle = document.createElement("li");
      libraryTitle.className = "sidebar-group-title";
      libraryTitle.textContent = state.lang === "zh" ? "我的分类" : "My categories";
      list.appendChild(libraryTitle);
      for (var lc = 0; lc < libraryKeys.length; lc++) {
        var localFolderKey = libraryKeys[lc];
        if (presetFolderHidden(localFolderKey)) continue;
        var localNameParts = localFolderKey.split("/");
        var localHasChildren = false;
        for (var lc2 = 0; lc2 < libraryKeys.length; lc2++) {
          if (libraryKeys[lc2].indexOf(localFolderKey + "/") === 0) {
            localHasChildren = true;
            break;
          }
        }
        var localCategory = {
          id: "folder:" + localFolderKey,
          name: localNameParts[localNameParts.length - 1],
          path: localFolderKey
        };
        list.appendChild(presetFolderRow(
          localCategory.id,
          localCategory.name,
          libraryFolders[localFolderKey],
          localNameParts.length,
          { path: localFolderKey, hasChildren: localHasChildren, collapsed: !!state.presetFolderCollapsed[localFolderKey] },
          localCategory
        ));
      }
    }

    var aeSources = [];
    for (var sourceName in aeCounts) {
      if (aeCounts.hasOwnProperty(sourceName)) aeSources.push(sourceName);
    }
    aeSources.sort(function (a, b) {
      if (aeCounts[a] !== aeCounts[b]) return aeCounts[b] - aeCounts[a];
      return a.localeCompare(b, state.lang === "zh" ? "zh-Hans-CN" : "en");
    });
    if (aeSources.length || userTotal) {
      var aeTitle = document.createElement("li");
      aeTitle.className = "sidebar-group-title";
      aeTitle.textContent = state.lang === "zh" ? "AE 预设分类" : "AE preset categories";
      list.appendChild(aeTitle);
      for (var ae = 0; ae < aeSources.length; ae++) {
        list.appendChild(presetSidebarRow(
          "ae:" + aeSources[ae],
          aeSources[ae],
          aeCounts[aeSources[ae]],
          false
        ));
      }
      if (userTotal) {
        var userRoot = "用户预设";
        var userRootCollapsed = !!state.presetFolderCollapsed[userRoot];
        var folderKeys = [];
        for (var fk in userFolders) {
          if (userFolders.hasOwnProperty(fk)) folderKeys.push(fk);
        }
        folderKeys.sort(function (a, b) {
          return a.localeCompare(b, state.lang === "zh" ? "zh-Hans-CN" : "en");
        });
        list.appendChild(presetFolderRow(
          "ae:" + userRoot,
          userLabel,
          userTotal,
          0,
          { path: userRoot, hasChildren: folderKeys.length > 0, collapsed: userRootCollapsed }
        ));
        if (!userRootCollapsed) {
          for (var uf = 0; uf < folderKeys.length; uf++) {
            var folderName = folderKeys[uf];
            if (presetFolderHidden(folderName)) continue;
            var hasChildren = false;
            for (var uc = 0; uc < folderKeys.length; uc++) {
              if (folderKeys[uc].indexOf(folderName + "/") === 0) {
                hasChildren = true;
                break;
              }
            }
            var nameParts = folderName.split("/");
            list.appendChild(presetFolderRow(
              "ae:" + userRoot + ":" + folderName,
              nameParts[nameParts.length - 1],
              userFolders[folderName],
              nameParts.length,
              { path: folderName, hasChildren: hasChildren, collapsed: !!state.presetFolderCollapsed[folderName] }
            ));
          }
        }
      }
    }
  }

  /** 用户预设的文件夹行：带展开/收起箭头，按层级缩进 */
  function presetFolderRow(id, label, count, depth, folder, category) {
    var li = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "category-item" + (state.presetCategory === id ? " active" : "");
    /* 每层只缩进 6px：面板侧栏本来就窄，缩进太大目录名会被截成两三个字 */
    if (depth) button.style.paddingLeft = 10 + depth * 6 + "px";
    var main = textSpan("category-main", "");
    if (folder && folder.hasChildren) {
      var arrow = textSpan("category-toggle", folder.collapsed ? "▸" : "▾");
      arrow.setAttribute("role", "button");
      arrow.setAttribute("aria-label", folder.collapsed ? L("preset.expand") : L("preset.collapse"));
      arrow.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        state.presetFolderCollapsed[folder.path] = !folder.collapsed;
        renderPresetSidebar(lastPresetBase);
      });
      main.appendChild(arrow);
    } else if (folder) {
      main.appendChild(textSpan("category-toggle-spacer", ""));
    }
    main.appendChild(textSpan("category-label", label));
    button.appendChild(main);
    button.appendChild(textSpan("category-count", String(count)));
    button.addEventListener("click", function () {
      state.presetCategory = id;
      state.presetRecentOnly = false;
      renderPresetList();
    });
    if (category) {
      button.title = label;
      button.addEventListener("contextmenu", function (event) {
        event.preventDefault();
        openPresetCategoryAdminMenu(category, event.clientX, event.clientY);
      });
    }
    li.appendChild(button);
    return li;
  }

  function presetSidebarRow(id, label, count, favoriteRow, category, recentRow) {
    var li = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "category-item" +
      (favoriteRow ? " favorite-category" : "") +
      (recentRow ? " recent-category" : "") +
      ((favoriteRow ? state.presetFavoritesOnly : recentRow ? state.presetRecentOnly : state.presetCategory === id && !state.presetRecentOnly) ? " active" : "");
    button.appendChild(textSpan("category-label", label));
    button.appendChild(textSpan("category-count", String(count)));
    button.addEventListener("click", function () {
      if (favoriteRow) {
        state.presetFavoritesOnly = !state.presetFavoritesOnly;
        state.presetCategory = "all";
      } else if (recentRow) {
        // 最近使用是一个独立分类：与其他分类单选互斥，再点一次保持选中。
        state.presetRecentOnly = true;
        state.presetCategory = "all";
      } else {
        state.presetCategory = id;
        state.presetRecentOnly = false;
      }
      renderPresetList();
    });
    if (category) {
      button.title = label;
      button.addEventListener("contextmenu", function (event) {
        event.preventDefault();
        openPresetCategoryAdminMenu(category, event.clientX, event.clientY);
      });
    }
    li.appendChild(button);
    return li;
  }

  function textSpan(className, text) {
    var node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    return node;
  }

  function hidePresetCategoryMenu() {
    var menu = byId("presetCategoryMenu");
    if (menu) menu.hidden = true;
  }

  function showPresetCategoryMenu(x, y) {
    var menu = byId("presetCategoryMenu");
    if (!menu) return;
    menu.hidden = false;
    var width = menu.offsetWidth || 190;
    var height = menu.offsetHeight || 0;
    var left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    var top = Math.max(8, Math.min(y, window.innerHeight - height - 8));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
  }

  function menuTitle(text) {
    var title = document.createElement("div");
    title.className = "preset-category-menu-title";
    title.textContent = text;
    return title;
  }

  function menuButton(label, active, danger, onClick) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = (active ? "active" : "") + (danger ? " danger" : "");
    button.appendChild(textSpan("", label));
    button.addEventListener("click", function () {
      hidePresetCategoryMenu();
      onClick();
    });
    return button;
  }

  function openPresetCategoryMenu(item, x, y) {
    var menu = byId("presetCategoryMenu");
    if (!menu) return;
    menu.textContent = "";
    menu.appendChild(menuTitle(item.name));
    if (item.template) {
      menu.appendChild(menuButton(L("tpl.insertLayers"), false, false, function () { templateUI.insert(item, false); }));
      menu.appendChild(menuButton(L("tpl.insertComp"), false, false, function () { templateUI.insert(item, true); }));
      menu.appendChild(menuButton(L("tpl.edit"), false, false, function () { templateUI.edit(item, false); }));
      menu.appendChild(menuButton(L("tpl.remove"), false, true, function () { templateUI.edit(item, true); }));
      showPresetCategoryMenu(x, y);
      return;
    }
    menu.appendChild(menuButton(L("preset.applyButton"), false, false, function () {
      applyPreset(item);
    }));
    menu.appendChild(menuTitle(L("preset.moveCategory")));
    var current = presetFolderPath(item);
    function moveTo(folder) {
      engine(
        "AEV_Presets.moveToCategoryJson(" + JSON.stringify(item.path) + "," + JSON.stringify(folder) + ")",
        function (result) {
          var data = parseEngineResult(result);
          if (!data || data.status === "error") {
            setStatus(L("preset.categoryMoveFailed", [data && data.reason ? data.reason : L("msg.unknown")]), true);
            return;
          }
          loadPresetLibrary();
        }
      );
    }
    menu.appendChild(menuButton(L("preset.uncategorized"), !current, false, function () {
      moveTo("");
    }));
    var folders = libraryFolderPaths();
    for (var i = 0; i < folders.length; i++) {
      (function (folder) {
        var parts = folder.split("/");
        menu.appendChild(menuButton(parts[parts.length - 1], current === folder, false, function () {
          moveTo(folder);
        }));
      })(folders[i]);
    }
    showPresetCategoryMenu(x, y);
  }

  function openPresetCategoryAdminMenu(category, x, y) {
    var menu = byId("presetCategoryMenu");
    if (!menu) return;
    menu.textContent = "";
    menu.appendChild(menuTitle(category.name));
    menu.appendChild(menuButton(L("preset.renameCategory"), false, false, function () {
      openPresetCategoryEditor("rename", category);
    }));
    menu.appendChild(menuButton(L("preset.deleteCategory"), false, true, function () {
      engine(
        "AEV_Presets.deleteCategoryJson(" + JSON.stringify(category.path || "") + ")",
        function (result) {
          var data = parseEngineResult(result);
          if (!data || data.status === "error") {
            setStatus(
              data && data.reason === "not_empty"
                ? L("preset.categoryNotEmpty")
                : L("preset.categoryDeleteFailed", [data && data.reason ? data.reason : L("msg.unknown")]),
              true
            );
            return;
          }
          if (state.presetCategory === category.id) state.presetCategory = "all";
          setStatus(L("preset.categoryDeleted"), false);
          loadPresetLibrary();
        }
      );
    }));
    showPresetCategoryMenu(x, y);
  }

  function openPresetCategoryEditor(mode, category) {
    var form = byId("presetCategoryEditor");
    var input = byId("presetCategoryName");
    if (!form || !input) return;
    state.presetEditorMode = mode;
    state.presetEditingId = category ? category.id : "";
    form.hidden = false;
    input.value = category ? category.name : "";
    try { input.focus(); } catch (e) {}
    try { input.select(); } catch (e2) {}
  }

  function closePresetCategoryEditor() {
    var form = byId("presetCategoryEditor");
    var input = byId("presetCategoryName");
    if (form) form.hidden = true;
    if (input) input.value = "";
    state.presetEditingId = "";
  }

  function savePresetCategory(event) {
    if (event) event.preventDefault();
    var input = byId("presetCategoryName");
    if (!input) return;
    var name = String(input.value || "").replace(/^\s+|\s+$/g, "");
    if (!name) return;
    var rename = state.presetEditorMode === "rename";
    var oldPath = rename ? String(state.presetEditingId || "").replace(/^folder:/, "") : "";
    var expr = rename
      ? "AEV_Presets.renameCategoryJson(" +
        JSON.stringify(oldPath) + "," + JSON.stringify(name) + ")"
      : "AEV_Presets.createCategoryJson(" + JSON.stringify(name) + ")";
    engine(expr, function (result) {
      var data = parseEngineResult(result);
      if (!data || data.status === "error") {
        var reason = data && data.reason;
        setStatus(reason === "already_exists" ? L("preset.categoryExists") : L("preset.categoryCreateFailed", [reason || L("msg.unknown")]), true);
        return;
      }
      closePresetCategoryEditor();
      setStatus(
        rename ? L("preset.categoryRenamed") : L("preset.categoryCreated", [name]),
        false
      );
      loadPresetLibrary();
    });
  }

  /**
   * 把预设应用到 AE 当前合成。
   * 走 engine 侧的安全包装：只选目标层、比对效果数、按类型顺序重试、
   * 自动新建的图层用 remove() 删掉（依据 T0.4 实测结论）。
   */
  function applyPreset(item) {
    if (item.template) { templateUI.insert(item, item.whole); return; }
    setStatus(state.lang === "zh" ? "正在检查 AE 应用目标…" : "Checking AE target…", false);
    ensureExtensionPath(function (pathError) {
      if (pathError) {
        setStatus(
          (state.lang === "zh" ? "无法应用预设：" : "Cannot apply preset: ") + pathError.message,
          true
        );
        return;
      }
      applyPresetWithPath(item);
    });
  }

  function presetFailure(data) {
    if (data && data.detail) return data.detail;
    var reason = data && data.reason;
    if (reason === "no_comp") return L("preset.noComp");
    if (reason === "no_layer") return L("preset.noLayer");
    if (reason === "layer_locked") return L("preset.locked");
    if (reason === "no_preset") return L("preset.noFile");
    if (reason && reason.indexOf("ERR:") === 0) return reason.slice(4);
    if (data && data.status === "no_effect") return L("preset.noChange");
    if (data && data.attempts && data.attempts.join) {
      var attempts = data.attempts.join(" | ");
      if (attempts) return attempts;
    }
    if (reason && reason !== "empty_result" && reason !== "bad_json") return reason;
    return L("preset.noResult");
  }

  function applyPresetWithPath(item) {
    engine("AEV_Presets.contextJson()", function (ctxResult) {
      var ctx = parseEngineResult(ctxResult);
      if (!ctx || !ctx.comp) {
        setStatus(ctx && ctx.reason ? presetFailure(ctx) : L("preset.noComp"), true);
        return;
      }
      setStatus(state.lang === "zh" ? "正在应用预设…" : "Applying preset…", false);
      engine(
        "AEV_Presets.applyJson(" +
          JSON.stringify(ctx.comp) + "," +
          JSON.stringify(item.path) + "," +
          (Number(ctx.layer) || 0) + ")",
        function (applyResult) {
          var data = parseEngineResult(applyResult);
          if (data && data.status === "ok" && data.best) {
            recordRecent("presets", item.path);
            renderPresetList();
            var message = data.best.effects > 0 ? "preset.applied" : "preset.appliedAnimation";
            setStatus(L(message, [item.name, data.best.kind, data.best.effects]), false);
            checkPresetDependencies(ctx.comp);
          } else {
            setStatus(L("preset.notApplied", [presetFailure(data)]), true);
          }
        }
      );
    });
  }

  /** 依赖检查：合成里用到但本机没装的效果（通常是缺插件） */
  function checkPresetDependencies(compName) {
    engine("AEV_Presets.dependenciesJson(" + JSON.stringify(compName) + ")", function (result) {
      var data = parseEngineResult(result);
      if (!data || data.status !== "ok") return;
      var missing = data.missing || [];
      if (missing.length) {
        setStatus(L("preset.missingPlugins", [
          missing.length,
          missing.slice(0, 3).join(state.lang === "zh" ? "、" : ", ")
        ]), true);
      }
    });
  }

  /**
   * 三个内容视图各有一个常驻搜索框：贴在内容区顶部（CSS 里 sticky），
   * 输入即筛选，各自记各自的关键词，互不影响。
   */
  function bindViewSearch() {
    function clearOnEscape(event) {
      if (event.key !== "Escape" && event.keyCode !== 27) return;
      event.stopPropagation();
      if (!this.value) return;
      this.value = "";
      this.dispatchEvent(new Event("input", { bubbles: true }));
    }

    var effectInput = byId("effectSearch");
    if (effectInput) {
      effectInput.addEventListener("input", function () {
        state.query = this.value;
        render();
      });
      effectInput.addEventListener("keydown", clearOnEscape);
    }

    var presetInput = byId("presetSearch");
    if (presetInput) {
      presetInput.addEventListener("input", function () {
        state.presetQuery = this.value;
        renderPresetList();
      });
      presetInput.addEventListener("keydown", clearOnEscape);
    }

    var materialInput = byId("materialSearch");
    if (materialInput) {
      materialInput.addEventListener("input", function () {
        if (window.AEV_MaterialsUI && window.AEV_MaterialsUI.setQuery) {
          window.AEV_MaterialsUI.setQuery(this.value);
        }
      });
      materialInput.addEventListener("keydown", clearOnEscape);
    }
  }

  /** "/" 快捷键：聚焦当前视图的搜索框（曲线页没有搜索，不处理） */
  function focusViewSearch() {
    var ids = { effects: "effectSearch", presets: "presetSearch", materials: "materialSearch" };
    var input = byId(ids[state.view]);
    if (!input) return false;
    input.focus();
    input.select();
    return true;
  }

  /**
   * 界面语言由 Hub 的设置页统一管理：读 <文档>/DreamEngine/ui_prefs.json。
   * 面板自己没有设置页，也没有本地语言开关。
   */
  function applyPanelTheme(theme) {
    var value = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", value);
  }

  function applyPanelCardStyle(cardStyle) {
    var value = cardStyle === "overlay" ? "overlay" : "below";
    document.documentElement.setAttribute("data-card-style", value);
  }

  var panelPrefsPath = "";

  function applyPanelPreferences(text) {
    var doc;
    try {
      doc = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (e) {
      return;
    }
    if (!doc) return;
    applyPanelTheme(doc.theme);
    applyPanelCardStyle(doc.cardStyle);
    if (window.AEV_Orbit) AEV_Orbit.setLayout(doc.panelNav);
    var lang = doc.panelLang;
    if ((lang === "zh" || lang === "en") && lang !== state.lang) setLanguage(lang);
  }

  function loadPanelPreferences() {
    // AE 2021 切回停靠面板时不一定触发 focus。记住路径后直接读本地小文件，
    // 避免每次鼠标进入都在 AE 主线程排队执行两段脚本。
    if (panelPrefsPath && window.cep && window.cep.fs && window.cep.fs.readFile) {
      var result = window.cep.fs.readFile(panelPrefsPath);
      if (!result.err) applyPanelPreferences(result.data);
      return;
    }
    if (!window.Bridge || typeof Bridge.readTextFile !== "function") return;
    Bridge.getDocsPath(function (docs) {
      if (!docs) return;
      panelPrefsPath = docs + "/DreamEngine/ui_prefs.json";
      Bridge.readTextFile(panelPrefsPath, function (res) {
        if (res && res.indexOf("OK:") === 0) applyPanelPreferences(res.slice(3));
      });
    });
  }

  /**
   * 主视图切换：效果预览 / 预设预览 / 曲线编辑 / 素材库。
   *
   * 四个视图同级，切换栏固定在面板最上方。用表驱动而不是逐个写 if：
   * 以后再加视图（比如批量导入）只改这两张表。
   */
  var VIEW_TABS = { effects: "tabEffects", presets: "tabPresets", curve: "tabCurve", materials: "tabMaterials" };
  var VIEW_PANELS = { effects: "viewEffects", presets: "viewPresets", curve: "viewCurve", materials: "viewMaterials" };

  function setView(view) {
    var previous = state.view;
    if (previous !== view) {
      stopAllPreviewPlayback();
      if (lazyCardObserver) {
        lazyCardObserver.disconnect();
        lazyCardObserver = null;
      }
      // 切到曲线 / 素材库时预览卡片整块卸载，缓存的帧图与 base64 也不会
      // 再被用到；释放掉，让面板回到非预览视图时内存真正降下来。
      if (view === "curve" || view === "materials") clearPreviewCaches();
    }
    state.view = view;
    var key;
    for (key in VIEW_PANELS) {
      if (!VIEW_PANELS.hasOwnProperty(key)) continue;
      var panel = byId(VIEW_PANELS[key]);
      if (panel) panel.hidden = key !== view;
      var tab = byId(VIEW_TABS[key]);
      if (tab) {
        tab.className = "view-tab" + (key === view ? " active" : "");
        tab.setAttribute("aria-selected", key === view ? "true" : "false");
      }
    }
    if (window.AEV_Orbit) AEV_Orbit.sync();
    syncThumbControl(view);

    if (view === "effects") {
      // 切回来时重建效果墙：离开时把 DOM 清空了
      render();
    } else {
      // 离开效果墙时把几百张卡片从 DOM 里摘掉 —— 留着虽然看不见，
      // 但每次切回来都要重建，白白浪费一次建 hundreds 个节点的开销。
      var grid = byId("previewGrid");
      if (grid) grid.textContent = "";
    }

    if (view === "presets") {
      // 只重读预览索引，不重扫整个预设库：Hub 可能在面板打开期间写入新预览。
      if (state.presets.length || state.presetFolder) {
        if (templateUI) templateUI.load(refreshPresetPreviews);
        else refreshPresetPreviews();
      }
      else loadPresetLibrary();
    }
    // 曲线视图是常驻的曲线模板：进入只重绘，不去读 AE（读只发生在按「应用」时）
    if (view === "curve" && window.AEV_CurveUI) AEV_CurveUI.enter();
    if (view === "materials" && window.AEV_MaterialsUI) AEV_MaterialsUI.enter();
    if (previous === "materials" && view !== "materials" && window.AEV_MaterialsUI) {
      AEV_MaterialsUI.leave();
    }
    if (previous === "presets" && view !== "presets") closeDeletePreset();
  }

  function boot() {
    if (window.AEV_TemplateUI && byId("btnSaveTemplate")) {
      templateUI = AEV_TemplateUI.init(state, engine, parseEngineResult, L, setStatus,
        function () { templateUI.load(renderPresetList); },
        function (kind, path) { recordRecent(kind, path); renderPresetList(); });
    }
    loadThumbPreferences();
    if (window.AEV_Prefs) state.effectBackground = AEV_Prefs.effectBackground();
    // 首屏：把 data-i18n 的静态文案对齐到当前语言（默认中文，等价于无操作）
    if (typeof AEV_applyI18n === "function") AEV_applyI18n(state.lang);
    // 语言在 Hub 设置页里改，面板启动时读一次共享配置
    loadPanelPreferences();

    byId("tabEffects").addEventListener("click", function () { setView("effects"); });
    byId("tabPresets").addEventListener("click", function () { setView("presets"); });
    byId("tabCurve").addEventListener("click", function () { setView("curve"); });
    byId("tabMaterials").addEventListener("click", function () { setView("materials"); });
    bindViewSearch();
    document.documentElement.addEventListener("mouseenter", loadPanelPreferences);
    window.addEventListener("focus", function () {
      refreshPresetPreviews();
      loadPanelPreferences();
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) {
        refreshPresetPreviews();
        loadPanelPreferences();
      }
    });
    // Esc 关右键菜单与删除确认
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" || event.keyCode === 27) {
        hidePresetCategoryMenu();
        closeDeletePreset();
      }
    });
    // "/" 聚焦当前视图的搜索框；输入框里不拦截。
    document.addEventListener("keydown", function (event) {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      var target = event.target;
      var tag = target && target.tagName ? target.tagName.toLowerCase() : "";
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        (target && target.isContentEditable)
      ) {
        return;
      }
      if (!focusViewSearch()) return;
      event.preventDefault();
    });
    byId("btnPresetCategoryAdd").addEventListener("click", function () {
      openPresetCategoryEditor("create", null);
    });
    byId("btnOpenHub").addEventListener("click", function () {
      var button = this;
      if (!window.Bridge || typeof Bridge.openHub !== "function") {
        setStatus(L("msg.hubMissing"), true);
        return;
      }
      button.disabled = true;
      setStatus(L("msg.hubOpening"), false);
      Bridge.openHub(function (result) {
        button.disabled = false;
        if (String(result || "").indexOf("OK:") === 0) {
          setStatus(L("msg.hubOpened"), false);
        } else {
          setStatus(L("msg.hubMissing"), true);
        }
      });
    });
    byId("presetCategoryEditor").addEventListener("submit", savePresetCategory);
    byId("presetCategoryCancel").addEventListener("click", closePresetCategoryEditor);
    byId("presetCategoryName").addEventListener("keydown", function (event) {
      if (event.key === "Escape" || event.keyCode === 27) {
        event.preventDefault();
        closePresetCategoryEditor();
      }
    });
    byId("presetDeleteCancel").addEventListener("click", closeDeletePreset);
    byId("presetDeleteConfirm").addEventListener("click", deletePreset);
    document.addEventListener("mousedown", function (event) {
      var menu = byId("presetCategoryMenu");
      if (!menu || menu.hidden) return;
      if (menu.contains && menu.contains(event.target)) return;
      hidePresetCategoryMenu();
    });
    byId("thumbSizeUp").addEventListener("click", function () {
      changeThumbColumns(1);
    });
    byId("thumbSizeDown").addEventListener("click", function () {
      changeThumbColumns(-1);
    });
    syncThumbControl(state.view);

    // 曲线编辑器：面板把自己的引擎通道与状态栏注入进去，
    // curve.js 不直接依赖 Bridge / 本文件的私有状态（否则又是一处耦合）。
    if (window.AEV_CurveUI) {
      AEV_CurveUI.init({
        engine: engine,
        parse: parseEngineResult,
        status: setStatus,
        lang: function () { return state.lang; }
      });
    }

    // 拖动分类栏和滚动条出现时，窗口尺寸不变，网格的可用宽度仍会改变。
    if (window.ResizeObserver) {
      var widths = {};
      var gridObserver = new ResizeObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var grid = entries[i].target;
          var width = Math.round(entries[i].contentRect.width);
          if (widths[grid.id] === width) continue;
          widths[grid.id] = width;
          if (width && grid.id === thumbGridId(state.view)) {
            window.requestAnimationFrame(syncThumbLayout);
          }
        }
      });
      gridObserver.observe(byId("previewGrid"));
      gridObserver.observe(byId("presetList"));
      gridObserver.observe(byId("materialGrid"));
    } else {
      window.addEventListener("resize", syncThumbLayout);
    }

    loadPreviewRoot(function () {
      refresh(function (error) {
        // 启动时清理上一轮异常中断留下的 DE_* 临时对象。
        if (!error && state.extensionPath) {
          engine("AEV_PreviewGen.cleanupArtifacts()", loadPresetLibrary);
        } else {
          loadPresetLibrary();
        }
      });
    });
  }

  document.addEventListener("DOMContentLoaded", boot);

  return {
    refresh: refresh,
    setLanguage: setLanguage
  };
})();
