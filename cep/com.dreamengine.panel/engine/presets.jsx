// ============================================================
// presets.jsx —— 预设库（M3）：扫描 .ffx、安全应用、依赖检查
//
// 依据 T0.4 / T0.6 的实机结论：
//   · 目录扫描必须递归（单层 getFiles("*.ffx") 返回 0），
//     AE 自带 Presets 目录 622 个 .ffx，递归约 742ms
//   · applyPreset 对图层类型不匹配时**静默无效**（不报错、也没效果）
//   · 没有选中层时 applyPreset 会自己新建图层
//   → 所以应用预设必须：清空选区、只选目标层；调用后比较
//     「效果数 / 含关键帧属性数 / 图层数」；按 solid→text→footage→adjustment
//     重试；把自动新建的图层用 remove() 删掉（不依赖撤销）。
//
// 语法：ES3 only。
// ============================================================

var AEV_Presets = (function () {
    var MAX_FILES = 1200;
    var MAX_DEPTH = 5;
    /* 试用的图层类型顺序：先纯色层（大多数效果预设都能落上去） */
    var LAYER_ORDER = ["solid", "text", "footage", "adjustment"];

    function jsonText(value) {
        var out = String(value === undefined || value === null ? "" : value);
        out = out.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        out = out.replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
        out = out.replace(/[\x00-\x1f]/g, function (c) {
            return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
        });
        return '"' + out + '"';
    }

    function result(status, fields) {
        var parts = ['"status":' + jsonText(status)];
        for (var i = 0; i < fields.length; i++) {
            parts.push('"' + fields[i][0] + '":' + jsonText(fields[i][1]));
        }
        return "{" + parts.join(",") + "}";
    }

    function isPresetFile(name) {
        var lower = String(name || "").toLowerCase();
        return lower.length > 4 && lower.lastIndexOf(".ffx") === lower.length - 4;
    }

    /** 递归收集 .ffx（单层扫描拿不到，必须递归——T0.6 实测） */
    function collect(folder, depth, out, external) {
        if (depth > (external ? 8 : MAX_DEPTH)) return;
        var entries = [];
        try {
            entries = folder.getFiles();
        } catch (e) {
            return;
        }
        for (var i = 0; i < entries.length; i++) {
            if (!external && out.length >= MAX_FILES) return;
            var entry = entries[i];
            if (entry instanceof Folder) {
                collect(entry, depth + 1, out, external);
                continue;
            }
            if (!isPresetFile(entry.name)) continue;
            out.push({
                path: entry.fsName,
                name: String(entry.name).replace(/\.ffx$/i, ""),
                size: 0,
                folder: folder.fsName
            });
        }
    }

    /** 递归收集真实文件夹；空文件夹也要作为分类返回。 */
    function collectFolders(folder, depth, out) {
        if (depth >= MAX_DEPTH) return;
        var entries = [];
        try {
            entries = folder.getFiles();
        } catch (e) {
            return;
        }
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            if (!(entry instanceof Folder)) continue;
            out.push(entry.fsName);
            collectFolders(entry, depth + 1, out);
        }
    }

    /**
     * 预设的分类：取所在目录名（AE 自带预设按目录分门别类）。
     * 传文件路径或目录路径都支持。
     */
    function categoryOf(pathText) {
        var text = String(pathText || "");
        // 传的是文件路径时，先去掉文件名
        if (isPresetFile(text)) {
            var cut = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
            if (cut < 0) return "";
            text = text.substring(0, cut);
        }
        var cut2 = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
        if (cut2 < 0) return "";
        return text.substring(cut2 + 1);
    }

    /**
     * 扫描目录下的 .ffx。
     * 返回 {status, count, items:[{path,name,category,size}]}
     */
    function scanJson(rootPath, limit) {
        var folder = new Folder(String(rootPath || ""));
        if (!folder.exists) {
            return result("error", [["reason", "no_folder"], ["path", String(rootPath || "")]]);
        }
        var found = [];
        collect(folder, 0, found);
        var max = limit > 0 ? limit : found.length;
        var items = [];
        var counts = {};
        for (var i = 0; i < found.length && items.length < max; i++) {
            var item = found[i];
            var category = categoryOf(item.folder);
            counts[category] = (counts[category] || 0) + 1;
            items.push(
                '{"path":' + jsonText(item.path) +
                ',"name":' + jsonText(item.name) +
                ',"category":' + jsonText(category) + "}"
            );
        }
        var cats = [];
        for (var key in counts) {
            if (counts.hasOwnProperty(key)) {
                cats.push('{"name":' + jsonText(key) + ',"count":' + counts[key] + "}");
            }
        }
        return '{"status":"ok","count":' + items.length +
               ',"total":' + found.length +
               ',"categories":[' + cats.join(",") + '],"items":[' +
               items.join(",") + "]}";
    }

    /* 追踪文件：applyPreset 有可能把 AE 搞崩，崩了进程就没了，
       只能靠「崩之前写下的最后一步」定位。所以每步都追加写文件。 */
    var TRACE_FILE = "";

    function trace(text) {
        if (!TRACE_FILE) return;
        try {
            var f = new File(TRACE_FILE);
            f.encoding = "UTF-8";
            if (f.open("a")) {
                f.write(String(text) + "\r\n");
                f.close();
            }
        } catch (e) {}
    }

    function setTrace(path) {
        TRACE_FILE = String(path || "");
        return TRACE_FILE;
    }

    /**
     * 判断 item 是不是合成。
     *
     * 踩过的坑：AE 2021 的 `item.typeName` 是**本地化的**（中文 AE 返回「合成」，
     * 不是 "Composition"），所以不能拿它做字符串比较。改成看有没有 numLayers。
     */
    function isComp(item) {
        if (!item) return false;
        try {
            if (typeof CompItem !== "undefined" && item instanceof CompItem) return true;
        } catch (e) {}
        try {
            return typeof item.numLayers === "number";
        } catch (e2) {
            return false;
        }
    }

    /**
     * 按名字找合成。
     *
     * 不能用「按名字取 item」的 API —— 实测 AE 2021 上它会抛异常，
     * 甚至直接把 AE 进程带崩。改成遍历 items 自己找。
     * 另外 item.name 可能是 URL 编码形式（中文预设名实测是 %E4%B8%8B 这种），
     * 所以比较时两种都试。
     */
    function findComp(name) {
        // 项目可以有同名合成，面板刚读取的活动合成优先。
        try {
            var active = app.project.activeItem;
            if (isComp(active) && active.name === name) return active;
        } catch (eActive) {}
        var items = null;
        try {
            items = app.project.items;
        } catch (e) {
            return null;
        }
        for (var i = 1; i <= items.length; i++) {
            var item = null;
            try {
                item = items[i];
            } catch (e2) {
                continue;
            }
            if (!item) continue;
            var itemName = "";
            try {
                itemName = String(item.name || "");
            } catch (e3) {}
            var decoded = itemName;
            try {
                decoded = decodeURI(itemName);
            } catch (e4) {}
            if (name && (itemName === name || decoded === name) && isComp(item)) {
                return item;
            }
        }
        return null;
    }

    /** 合成当前状态快照：图层数 / 效果数 / 含关键帧的属性数 */
    function snapshot(comp) {
        var layers = 0, effects = 0, keyProps = 0;
        var original = [];
        try {
            layers = comp.numLayers;
        } catch (e) {
            return { layers: 0, effects: 0, keyProps: 0 };
        }
        for (var i = 1; i <= layers; i++) {
            var layer = null;
            try {
                layer = comp.layer(i);
            } catch (e2) {
                continue;
            }
            if (!layer) continue;
            original.push(layer);
            var parade = null;
            try {
                parade = layer.property("ADBE Effect Parade");
            } catch (e3) {
                continue;
            }
            if (!parade) continue;
            var count = 0;
            try {
                count = parade.numProperties;
            } catch (e4) {
                continue;
            }
            for (var e = 1; e <= count; e++) {
                effects++;
                var group = null;
                try {
                    group = parade.property(e);
                } catch (e5) {
                    continue;
                }
                if (!group) continue;
                var sub = 0;
                try {
                    sub = group.numProperties;
                } catch (e6) {
                    sub = 0;
                }
                for (var p = 1; p <= sub; p++) {
                    try {
                        var prop = group.property(p);
                        if (prop.numKeys && prop.numKeys > 0) keyProps++;
                    } catch (e7) {}
                }
            }
        }
        return { layers: layers, effects: effects, keyProps: keyProps, original: original };
    }

    /** 找到指定类型的图层；layerIndex >= 0 时优先用指定层 */
    function findLayer(comp, kind, layerIndex) {
        var total = 0;
        try {
            total = comp.numLayers;
        } catch (e) {
            return null;
        }
        if (layerIndex >= 1 && layerIndex <= total) {
            try {
                return comp.layer(layerIndex);
            } catch (e2) {}
        }
        for (var i = 1; i <= total; i++) {
            var layer = null;
            try {
                layer = comp.layer(i);
            } catch (e3) {
                continue;
            }
            if (!layer) continue;
            if (matchesKind(layer, kind)) return layer;
        }
        return null;
    }

    function sourceTypeOf(layer) {
        try {
            var source = layer.source;
            if (!source) return null;
            var main = source.mainSource;
            if (!main) return null;
            return main.sourceType;
        } catch (e) {
            return null;
        }
    }

    /* AE 2021 的 sourceType 数值（Scripting Guide）：
       FOOTAGE=1、SOLID=2、PLACEHOLDER=3、TEXT=4。
       枚举 SourceType 在部分版本里不可用，所以数值兜底、枚举优先。 */
    var TYPE_FOOTAGE = 1;
    var TYPE_SOLID = 2;

    function typeIs(type, enumName, fallback) {
        try {
            if (typeof SourceType !== "undefined" && SourceType && SourceType[enumName] !== undefined) {
                if (type === SourceType[enumName]) return true;
            }
        } catch (e) {}
        return type === fallback;
    }

    function matchesKind(layer, kind) {
        if (kind === "adjustment") {
            try {
                return !!layer.adjustmentLayer;
            } catch (e) {
                return false;
            }
        }
        // 文本层靠「有没有文本属性」判断，比 sourceType 可靠
        if (kind === "text") {
            try {
                return !!layer.property("ADBE Text Properties");
            } catch (e2) {
                return false;
            }
        }
        var type = sourceTypeOf(layer);
        if (type === null) return false;
        if (kind === "solid") return typeIs(type, "SOLID", TYPE_SOLID);
        if (kind === "footage") return typeIs(type, "FOOTAGE", TYPE_FOOTAGE);
        return false;
    }

    /** 候选顺序：普通图层优先，文本层其次，调整层最后（稳定排序） */
    function orderCandidates(layers) {
        var scored = [];
        for (var i = 0; i < layers.length; i++) {
            var score = 0;
            try {
                if (layers[i].adjustmentLayer) score = 2;
            } catch (e) {}
            if (score === 0) {
                try {
                    if (layers[i].property("ADBE Text Properties")) score = 1;
                } catch (e2) {}
            }
            scored.push({ layer: layers[i], score: score, index: i });
        }
        scored.sort(function (a, b) {
            if (a.score !== b.score) return a.score - b.score;
            return a.index - b.index;
        });
        var out = [];
        for (var j = 0; j < scored.length; j++) out.push(scored[j].layer);
        return out;
    }

    function layerName(layer) {
        try {
            return String(layer.name || "图层");
        } catch (e) {
            return "图层";
        }
    }

    /** 单层效果组里的效果数。回滚必须按这一层的增量算，不能用整份合成的总数。 */
    function paradeCount(layer) {
        var count = 0;
        try {
            var parade = layer.property("ADBE Effect Parade");
            if (parade) count = parade.numProperties;
        } catch (e) {}
        return count;
    }

    // 文字动画器、蒙版、形状内容、变换关键帧都不属于效果组。
    // 不遍历矢量组内部属性，部分 AE 版本读取它们的 numKeys 会报错。
    function animationState(layer) {
        var groups = 0, keys = 0;
        var names = ["ADBE Text Properties", "ADBE Mask Parade", "ADBE Root Vectors Group"];
        for (var i = 0; i < names.length; i++) {
            try {
                var group = layer.property(names[i]);
                if (group && i === 0) group = group.property("ADBE Text Animators");
                if (group) groups += Number(group.numProperties) || 0;
            } catch (eGroup) {}
        }
        try {
            var transform = layer.property("ADBE Transform Group");
            if (transform) {
                for (var t = 1; t <= transform.numProperties; t++) {
                    try { keys += Number(transform.property(t).numKeys) || 0; } catch (eKey) {}
                }
            }
        } catch (eTransform) {}
        return { groups: groups, keys: keys };
    }

    function applied(label, effects, keys, attempts) {
        return '{"status":"ok","best":{"kind":' + jsonText(label) +
            ',"effects":' + effects + ',"keys":' + keys +
            '},"attempts":[' + jsonText(attempts.join(" ;; ")) + "]}";
    }

    /**
     * 撤销一次「试探性」应用：把期间新增的效果与图层都清掉。
     *
     * 试探的目的只是找出「哪个图层吃下了预设」，真正的应用只做一次，
     * 否则每个候选层都会留一份预设（实测会污染整条图层链）。
     */
    function rollback(comp, target, before, after) {
        try {
            var parade = target.property("ADBE Effect Parade");
            if (parade) {
                /* before/after.layerEffects 是目标层自己的效果数（多图层时与
                   before/after.effects 的全局总数不同）；旧调用没有这两个字段时
                   才退回全局值——那只在单图层合成上成立。 */
                var from = (after && typeof after.layerEffects === "number")
                    ? after.layerEffects
                    : after.effects;
                var to = (before && typeof before.layerEffects === "number")
                    ? before.layerEffects
                    : before.effects;
                for (var i = from; i > to; i--) {
                    try {
                        parade.property(i).remove();
                    } catch (e) {}
                }
            }
        } catch (e2) {}
    }

    // AE 会把新图层插在顶部。按原图层现在的索引保留它们，不能直接删末尾。
    function cleanupLayers(comp, before) {
        if (!before.original || before.original.length !== before.layers ||
            comp.numLayers <= before.layers) return;
        var keep = {};
        for (var j = 0; j < before.original.length; j++) {
            var index = before.original[j].index;
            if (!index || keep[index]) return;
            keep[index] = true;
        }
        for (var i = comp.numLayers; i >= 1; i--) {
            if (!keep[i]) comp.layer(i).remove();
        }
    }

    /**
     * 安全应用预设。
     * compName   目标合成名
     * presetPath .ffx 路径
     * layerIndex 指定图层序号（>=1 时优先用它），否则按类型顺序试
     * 返回 {status, best:{kind,effects,keys}, attempts:[...]}
     */
    function applyJson(compName, presetPath, layerIndex) {
        var comp = findComp(String(compName || ""));
        if (!comp) {
            // 兜底：当前活动合成（面板的应用目标本来就是它）
            try {
                var active = app.project.activeItem;
                if (isComp(active)) comp = active;
            } catch (eActive) {}
        }
        if (!comp) {
            return result("error", [
                ["reason", "no_comp"],
                ["comp", String(compName || "")]
            ]);
        }
        var file = new File(String(presetPath || ""));
        if (!file.exists) {
            return result("error", [["reason", "no_preset"], ["path", String(presetPath || "")]]);
        }

        var attempts = [];
        var best = null;
        var lastError = "";

        /**
         * 候选图层：指定序号优先，否则遍历全部图层。
         *
         * 原来按「图层类型」筛（solid→text→footage→adjustment），实测在 AE 2021
         * 上一个都找不到——纯色层的 sourceType 取不到（undefined），
         * 枚举 SourceType 也不可用。改成逐层试，用「效果数 / 关键帧数有没有
         * 增加」判断哪个层真的吃下了预设，这比猜类型可靠。
         */
        var candidates = [];
        var total = 0;
        try {
            total = comp.numLayers;
        } catch (eT) {
            total = 0;
        }
        if (layerIndex >= 1 && layerIndex <= total) {
            try {
                candidates.push(comp.layer(layerIndex));
            } catch (eL) {}
        } else {
            for (var ci = 1; ci <= total; ci++) {
                try {
                    candidates.push(comp.layer(ci));
                } catch (eC) {}
            }
        }
        candidates = orderCandidates(candidates);
        if (!candidates.length) return result("error", [["reason", "no_layer"]]);

        for (var i = 0; i < candidates.length; i++) {
            var target = candidates[i];
            var label = layerName(target);
            if (target.locked) {
                if (candidates.length === 1) return result("error", [["reason", "layer_locked"]]);
                continue;
            }
            trace("apply:try:" + label);
            var before = snapshot(comp);
            before.layerEffects = paradeCount(target);
            var animBefore = animationState(target);
            trace("apply:before:" + before.effects + "/" + before.keyProps + "/" + before.layers);
            try {
                // 用 layer.selected = true 选层，**不要**给合成写 selectedLayers 数组：
                // 实测 AE 2021 上那样做会直接把 AE 弄崩
                // （追踪日志停在 before 之后、selected 之前）。
                for (var sl = 1; sl <= comp.numLayers; sl++) {
                    try {
                        comp.layer(sl).selected = false;
                    } catch (eUn) {}
                }
                target.selected = true;
                trace("apply:selected");
                // 用 **图层** 的 applyPreset，不是 应用级 applyPreset：
                // 实测 AE 2021 上 应用级的 applyPreset 调用 会直接把 AE 弄崩
                // （追踪日志停在 selected 之后），而 T0.4 验证过的写法是
                // layer.applyPreset(preset)。
                target.applyPreset(file);
                trace("apply:called");
            } catch (e) {
                // AE 2021 对字符串 + Error 做运算符重载，会再次抛错并吞掉原始异常。
                lastError = String(e);
                trace("apply:error:" + lastError);
                attempts.push(label + "|error|" + lastError);
                cleanupLayers(comp, before);
                continue;
            }
            cleanupLayers(comp, before);
            var after = snapshot(comp);
            after.layerEffects = paradeCount(target);
            var animAfter = animationState(target);
            trace("apply:after:" + after.effects + "/" + after.keyProps + "/" + after.layers);
            var addedEffects = after.effects - before.effects;
            var transformKeys = animAfter.keys - animBefore.keys;
            var addedKeys = after.keyProps - before.keyProps + transformKeys;
            var addedGroups = animAfter.groups - animBefore.groups;
            var addedLayers = after.layers - before.layers;
            attempts.push(
                label + "|effects+" + addedEffects + "|keys+" + addedKeys + "|layers+" + addedLayers
            );
            // 已有确定目标时保留这一次应用。直接写入的动画器和关键帧无法
            // 通过删除效果回滚，多候选时也不能再给它重复套一次。
            if (addedGroups > 0 || transformKeys > 0 ||
                (candidates.length === 1 && (addedEffects > 0 || addedKeys > 0))) {
                return applied(label, addedEffects, addedKeys, attempts);
            }
            if (addedEffects > 0 || addedKeys > 0) {
                var score = addedEffects * 10 + addedKeys * 3;
                if (!best || score > best.score) {
                    best = {
                        kind: label,
                        score: score,
                        effects: addedEffects,
                        keys: addedKeys,
                        layer: target
                    };
                }
            }
            // 试探完就还原，等选出最佳层再正式应用一次
            rollback(comp, target, before, after);
        }

        if (!best) {
            if (!attempts.length) return result("error", [["reason", "layer_locked"]]);
            if (lastError) return result("error", [["reason", "apply_failed"], ["detail", lastError]]);
            return '{"status":"no_effect","attempts":[' +
                jsonText(attempts.join(" ;; ")) + "]}";
        }

        // 正式应用：只在最佳的那一层上做一次。
        // 必须重新选中它 —— applyPreset 在没有选中层时会自己新建图层
        // （实测正式应用时多出一个「纯色 2」图层，效果还落在它上面）。
        var finalBefore = snapshot(comp);
        try {
            for (var fl = 1; fl <= comp.numLayers; fl++) {
                try {
                    comp.layer(fl).selected = false;
                } catch (eUn2) {}
            }
            best.layer.selected = true;
            best.layer.applyPreset(file);
        } catch (eFinal) {
            cleanupLayers(comp, finalBefore);
            return '{"status":"error","reason":"apply_failed","detail":' +
                jsonText(String(eFinal)) + ',"attempts":[' +
                jsonText(attempts.join(" ;; ")) + "]}";
        }
        cleanupLayers(comp, finalBefore);
        var finalAfter = snapshot(comp);
        return applied(best.kind, finalAfter.effects - finalBefore.effects,
            finalAfter.keyProps - finalBefore.keyProps, attempts);
    }

    /**
     * 依赖检查：列出合成各图层用到的效果 matchName，
     * 并标出本机没装的效果（插件缺失）。
     */
    function dependenciesJson(compName) {
        var comp = findComp(String(compName || ""));
        if (!comp) {
            try {
                var active = app.project.activeItem;
                if (isComp(active)) comp = active;
            } catch (eActive) {}
        }
        if (!comp) {
            return result("error", [["reason", "no_comp"]]);
        }
        var hasEffect = null;
        if (typeof AEV_Catalog !== "undefined") {
            try {
                hasEffect = AEV_Catalog.hasEffect;
            } catch (e0) {
                hasEffect = null;
            }
        }
        var layers = [];
        var missing = {};
        var total = 0;
        try {
            total = comp.numLayers;
        } catch (e3) {
            total = 0;
        }
        for (var l = 1; l <= total; l++) {
            var layer = null;
            try {
                layer = comp.layer(l);
            } catch (e4) {
                continue;
            }
            if (!layer) continue;
            var names = [];
            var parade = null;
            try {
                parade = layer.property("ADBE Effect Parade");
            } catch (e5) {
                parade = null;
            }
            if (parade) {
                var count = 0;
                try {
                    count = parade.numProperties;
                } catch (e6) {
                    count = 0;
                }
                for (var e = 1; e <= count; e++) {
                    var matchName = "";
                    try {
                        matchName = String(parade.property(e).matchName || "");
                    } catch (e7) {}
                    if (!matchName) continue;
                    names.push(jsonText(matchName));
                    if (hasEffect && !hasEffect(matchName)) missing[matchName] = true;
                }
            }
            layers.push(
                '{"index":' + l + ',"name":' + jsonText(layer.name) +
                ',"effects":[' + names.join(",") + "]}"
            );
        }
        var missingList = [];
        for (var key in missing) {
            if (missing.hasOwnProperty(key)) missingList.push(jsonText(key));
        }
        return '{"status":"ok","layers":[' + layers.join(",") +
               '],"missing":[' + missingList.join(",") + "]}";
    }

    /**
     * AE 内置预设目录的候选路径。
     *
     * 实测 AE 2021 里 **app.path 是 undefined**（网上常见的写法在这版不成立），
     * 所以改为「扫 Program Files\Adobe 下的 Adobe After Effects * 目录」，
     * 取其中的 Support Files\Presets；app.path 作为兜底也一并列出。
     */
    function discoverRoots() {
        var found = [];
        var bases = ["C:/Program Files/Adobe", "D:/Program Files/Adobe", "C:/Program Files (x86)/Adobe"];
        for (var b = 0; b < bases.length; b++) {
            var base = new Folder(bases[b]);
            if (!base.exists) continue;
            var entries = [];
            try {
                entries = base.getFiles();
            } catch (e) {
                continue;
            }
            for (var i = 0; i < entries.length; i++) {
                var entry = entries[i];
                if (!(entry instanceof Folder)) continue;
                // 目录名在 ExtendScript 里可能是 URL 编码形式
                // （实测 "Adobe After Effects 2021" 返回 "Adobe%20After%20Effects%202021"），
                // 所以不按名字挑，直接看有没有 Support Files/Presets —— 命中就是 AE 安装目录。
                var paths = [entry.fsName];
                try {
                    paths.push(decodeURI(entry.fsName));
                } catch (e2) {}
                for (var p = 0; p < paths.length; p++) {
                    var presets = new Folder(paths[p] + "/Support Files/Presets");
                    if (presets.exists) {
                        found.push(presets.fsName);
                        break;
                    }
                }
            }
        }
        try {
            if (app.path) {
                var byApp = new Folder(app.path + "/Presets");
                if (byApp.exists) found.push(byApp.fsName);
            }
        } catch (e2) {}
        return found;
    }

    function defaultRootJson() {
        var candidates = discoverRoots();
        var items = [];
        for (var i = 0; i < candidates.length; i++) {
            items.push('{"path":' + jsonText(candidates[i]) + ',"exists":true}');
        }
        return '{"status":"ok","candidates":[' + items.join(",") + "]}";
    }

    /**
     * 当前上下文：活动合成名 + 选中图层序号。
     * 应用预设必须知道往哪个合成的哪一层上加（T0.4：没有选中层时
     * applyPreset 会自己新建图层，把工程弄脏）。
     */
    function contextJson() {
        var compName = "";
        var layerIndex = 0;
        try {
            var comp = app.project.activeItem;
            // AE 2021 的 typeName 是本地化的（「合成」），不能做字符串比较
            if (isComp(comp)) {
                compName = String(comp.name);
                var selected = null;
                try {
                    selected = comp.selectedLayers;
                } catch (e) {
                    selected = null;
                }
                if (selected && selected.length > 0) {
                    try {
                        layerIndex = selected[0].index;
                    } catch (e2) {
                        layerIndex = 0;
                    }
                } else {
                    // 兜底：遍历找 selected === true 的图层
                    try {
                        for (var li = 1; li <= comp.numLayers; li++) {
                            if (comp.layer(li).selected) {
                                layerIndex = li;
                                break;
                            }
                        }
                    } catch (e3) {}
                }
            }
        } catch (e3) {}
        return result("ok", [["comp", compName], ["layer", String(layerIndex)]]);
    }

    /* ---------- 用户自建预设库 ---------- */

    /** 预设库目录：默认我的文档/DreamEngine/presets，可由 Hub 设置覆盖。 */
    function libraryDir() {
        if (typeof AEV_Store !== "undefined") {
            try {
                var dir = AEV_Store.presetRootFolder
                    ? AEV_Store.presetRootFolder()
                    : AEV_Store.folderAt("presets");
                if (dir) {
                    if (!dir.exists) dir.create();
                    return dir;
                }
            } catch (e) {}
        }
        var fallback = new Folder(Folder.myDocuments.fsName + "/DreamEngine/presets");
        if (!fallback.exists) fallback.create();
        return fallback;
    }

    /** 预设的显示名：AE 返回的文件名是 URL 编码的（"%E5%A4%9C%E8%A7%86"），
     *  不解码的话面板上就是一串百分号。 */
    /** 预设根目录内的相对文件夹路径。 */
    function relativeFolder(root, folderPath) {
        var rootText = String(root && root.fsName || "").replace(/\\/g, "/").replace(/\/+$/, "");
        var folderText = String(folderPath || "").replace(/\\/g, "/").replace(/\/+$/, "");
        if (!rootText || folderText === rootText) return "";
        if (folderText.indexOf(rootText + "/") !== 0) return "";
        return folderText.substring(rootText.length + 1);
    }

    function normalizeCategoryPath(value) {
        var parts = String(value || "").replace(/\\/g, "/").split("/");
        var out = [];
        for (var i = 0; i < parts.length; i++) {
            var part = String(parts[i] || "").replace(/^\s+|\s+$/g, "");
            if (!part) continue;
            if (part === "." || part === "..") return null;
            if (/[<>:"|?*\u0000-\u001f]/.test(part)) return null;
            if (/[ .]$/.test(part)) return null;
            out.push(part);
        }
        return out.join("/");
    }

    function ensureCategoryFolder(root, categoryPath) {
        var rel = normalizeCategoryPath(categoryPath);
        if (rel === null) return null;
        var current = root;
        var parts = rel ? rel.split("/") : [];
        for (var i = 0; i < parts.length; i++) {
            var next = new Folder(current.fsName + "/" + parts[i]);
            if (!next.exists && !next.create()) return null;
            current = next;
        }
        return current;
    }

    function displayName(name) {
        var text = String(name || "");
        try {
            text = decodeURI(text);
        } catch (e) {}
        return text.replace(/\.ffx$/i, "");
    }

    function pathKey(pathText) {
        return String(pathText || "").replace(/\\/g, "/").toLowerCase();
    }

    /* ---------- 严格 JSON 解析（ES3） ----------
     * ExtendScript 没有 JSON.parse，而 preset_catalog.json 位于用户目录、
     * 可能被其它软件改坏；eval 会连里面的脚本一起执行。这里只接受
     * RFC 8259 的 JSON 结构，其它一律抛错，由调用方按「索引损坏」处理。
     * 与 preset_categories.jsx 里的实现保持一致（模块要能单独加载，
     * 所以不跨文件共享）。
     */
    function parseJson(text) {
        var source = String(text === undefined || text === null ? "" : text);
        if (source.charCodeAt(0) === 0xFEFF) source = source.substring(1);
        var index = 0;
        var length = source.length;

        function fail(message) {
            throw new Error("bad_json:" + message);
        }

        function isDigit(ch) {
            return ch >= "0" && ch <= "9";
        }

        function skipSpace() {
            while (index < length) {
                var ch = source.charAt(index);
                if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") index++;
                else break;
            }
        }

        function parseValue() {
            skipSpace();
            if (index >= length) fail("unexpected_end");
            var ch = source.charAt(index);
            if (ch === "{") return parseObject();
            if (ch === "[") return parseArray();
            if (ch === "\"") return parseString();
            if (ch === "-" || isDigit(ch)) return parseNumber();
            if (source.substring(index, index + 4) === "true") { index += 4; return true; }
            if (source.substring(index, index + 5) === "false") { index += 5; return false; }
            if (source.substring(index, index + 4) === "null") { index += 4; return null; }
            fail("unexpected_token");
        }

        function parseObject() {
            var out = {};
            index++;
            skipSpace();
            if (source.charAt(index) === "}") { index++; return out; }
            while (true) {
                skipSpace();
                if (source.charAt(index) !== "\"") fail("expect_key");
                var key = parseString();
                skipSpace();
                if (source.charAt(index) !== ":") fail("expect_colon");
                index++;
                out[key] = parseValue();
                skipSpace();
                var ch = source.charAt(index);
                if (ch === ",") { index++; continue; }
                if (ch === "}") { index++; return out; }
                fail("expect_object_end");
            }
        }

        function parseArray() {
            var out = [];
            index++;
            skipSpace();
            if (source.charAt(index) === "]") { index++; return out; }
            while (true) {
                out.push(parseValue());
                skipSpace();
                var ch = source.charAt(index);
                if (ch === ",") { index++; continue; }
                if (ch === "]") { index++; return out; }
                fail("expect_array_end");
            }
        }

        function parseString() {
            var out = "";
            index++;
            while (index < length) {
                var ch = source.charAt(index);
                if (ch === "\"") { index++; return out; }
                if (ch === "\\") {
                    index++;
                    var esc = source.charAt(index);
                    if (esc === "\"") out += "\"";
                    else if (esc === "\\") out += "\\";
                    else if (esc === "/") out += "/";
                    else if (esc === "b") out += "\b";
                    else if (esc === "f") out += "\f";
                    else if (esc === "n") out += "\n";
                    else if (esc === "r") out += "\r";
                    else if (esc === "t") out += "\t";
                    else if (esc === "u") {
                        var hex = source.substring(index + 1, index + 5);
                        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("bad_unicode");
                        out += String.fromCharCode(parseInt(hex, 16));
                        index += 4;
                    } else {
                        fail("bad_escape");
                    }
                    index++;
                    continue;
                }
                if (ch.charCodeAt(0) < 0x20) fail("control_char");
                out += ch;
                index++;
            }
            fail("unterminated_string");
        }

        function parseNumber() {
            var start = index;
            if (source.charAt(index) === "-") index++;
            if (source.charAt(index) === "0") {
                index++;
            } else if (isDigit(source.charAt(index))) {
                while (index < length && isDigit(source.charAt(index))) index++;
            } else {
                fail("bad_number");
            }
            if (source.charAt(index) === ".") {
                index++;
                if (!isDigit(source.charAt(index))) fail("bad_number");
                while (index < length && isDigit(source.charAt(index))) index++;
            }
            var exp = source.charAt(index);
            if (exp === "e" || exp === "E") {
                index++;
                var sign = source.charAt(index);
                if (sign === "+" || sign === "-") index++;
                if (!isDigit(source.charAt(index))) fail("bad_number");
                while (index < length && isDigit(source.charAt(index))) index++;
            }
            return Number(source.substring(start, index));
        }

        var value = parseValue();
        skipSpace();
        if (index !== length) fail("trailing_data");
        return value;
    }

    /** 读取 Hub 生成的 AE 外部预设索引；文件不存在或损坏时按空索引处理。 */
    function readExternalCatalog(home) {
        var relative = "preset_catalog.json";
        if (home) {
            var key = pathKey(home);
            var hash = 5381;
            for (var i = 0; i < key.length; i++) hash = (hash * 33 + key.charCodeAt(i)) >>> 0;
            relative = "preset_catalogs/" + hash.toString(16) + ".json";
        }
        var file = new File(Folder.myDocuments.fsName + "/DreamEngineProbe/" + relative);
        if (!file.exists) return null;
        var text = "";
        try {
            file.encoding = "UTF-8";
            if (!file.open("r")) return null;
            text = String(file.read() || "").replace(/^\uFEFF/, "");
            file.close();
            var doc = parseJson(text);
            if (!doc || !(doc.items instanceof Array)) return null;
            if (!home) return doc;
            var age = new Date().getTime() - Number(doc.scannedMs);
            if (doc.version === 1 && age >= 0 && age < 600000 &&
                pathKey(doc.aeExe) === pathKey(home + "/AfterFX.exe")) return doc;
        } catch (e) {}
        return null;
    }

    function presetJson(filePath, name, category, source, sourceKind, external, folderPath, previewKey) {
        return '{"path":' + jsonText(filePath) +
            ',"name":' + jsonText(name) +
            ',"category":' + jsonText(category) +
            ',"source":' + jsonText(source) +
            ',"sourceKind":' + jsonText(sourceKind) +
            (previewKey ? ',"previewKey":' + jsonText(previewKey) : "") +
            ',"folderPath":' + jsonText(folderPath || "") +
            ',"external":' + (external ? "true" : "false") + "}";
    }

    // 自定义安装可不带年份。18.x 是 2021，之后 Adobe 跳到了 22.x。
    function hostYear(home) {
        var major = typeof app !== "undefined" ? parseInt(app.version, 10) : 0;
        if (major >= 22 && major < 100) return 2000 + major;
        if (major >= 14 && major <= 18) return 2003 + major;
        var year = pathKey(home).replace(/\/support files$/, "").match(/[^/]*(20\d{2})[^/]*$/);
        return year ? Number(year[1]) : 0;
    }

    function identicalFiles(first, second) {
        var a = new File(first);
        var b = new File(second);
        if (!a.exists || !b.exists || !a.length || a.length !== b.length) return false;
        try {
            a.encoding = b.encoding = "BINARY";
            if (!a.open("r") || !b.open("r")) return false;
            for (var left = a.length; left > 0; left -= 65536) {
                var block = a.read(Math.min(left, 65536));
                if (!block || block !== b.read(Math.min(left, 65536))) return false;
            }
            return true;
        } catch (e) {
            return false;
        } finally {
            a.close();
            b.close();
        }
    }

    /** 列出库内的预设：用户库 + Hub 索引的 AE 外部预设，路径去重。 */
    function libraryJson() {
        var dir = libraryDir();
        var found = [];
        collect(dir, 0, found);
        var items = [];
        var seen = {};
        var externalCount = 0;
        var folderPaths = [];
        var folders = [];
        collectFolders(dir, 0, folderPaths);
        for (var fi = 0; fi < folderPaths.length; fi++) {
            var relativePath = relativeFolder(dir, folderPaths[fi]);
            if (relativePath) folders.push(jsonText(relativePath));
        }
        folders.sort();

        function add(pathText, name, category, source, sourceKind, external, folderPath, previewKey) {
            var key = pathKey(pathText);
            if (!key || seen[key]) return;
            var file = new File(pathText);
            if (!file.exists || !isPresetFile(file.name)) return;
            seen[key] = true;
            if (external) externalCount++;
            items.push(presetJson(file.fsName, displayName(name || file.name),
                category || "", source || "", sourceKind || "library", external, folderPath || "", previewKey));
        }

        for (var i = 0; i < found.length; i++) {
            var item = found[i];
            add(item.path, item.name, categoryOf(item.folder), "", "library", false,
                relativeFolder(dir, item.folder));
        }

        function scanExternal(root, kind) {
            if (!root.exists) return;
            var files = [];
            collect(root, 0, files, true);
            var relativeFiles = {};
            var k;
            if (kind === "install") {
                for (k = 0; k < files.length; k++) relativeFiles[pathKey(files[k].path)] = files[k].path;
            }
            for (k = 0; k < files.length; k++) {
                var entry = files[k];
                var rel = relativeFolder(root, entry.folder);
                var source = kind === "user" ? "用户预设" : (rel.split("/")[0] || "AE 内置");
                var copyKey = "";
                if (kind === "install") {
                    var parts = relativeFolder(root, entry.path).split("/");
                    for (var start = parts.length - 2; start > 0; start--) {
                        var suffix = parts.slice(start).join("/");
                        var original = relativeFiles[pathKey(root.fsName + "/" + suffix)];
                        if (original && identicalFiles(entry.path, original)) {
                            copyKey = suffix;
                            break;
                        }
                    }
                }
                add(entry.path, entry.name, source, source, kind, true, rel, copyKey);
            }
        }

        var home = Folder.appPackage && Folder.appPackage.fsName;
        var catalog = readExternalCatalog(home);
        if (home) {
            var hostRoot = new Folder(home + "/Presets");
            var prefix = pathKey(hostRoot.fsName) + "/";
            if (catalog && hostRoot.exists) {
                for (var bi = 0; bi < catalog.items.length; bi++) {
                    var builtin = catalog.items[bi];
                    if (!builtin || builtin.sourceKind !== "install" || pathKey(builtin.path).indexOf(prefix) !== 0) continue;
                    add(builtin.path, builtin.name, builtin.source, builtin.source, "install", true,
                        builtin.folderPath, builtin.previewKey);
                }
            } else {
                scanExternal(hostRoot, "install");
            }
            // 用户可能刚在 AE 中保存了预设，直接读取本版本的 User Presets。
            var year = hostYear(home);
            if (year) scanExternal(new Folder(Folder.myDocuments.fsName + "/Adobe/After Effects " +
                year + "/User Presets"), "user");
        } else if (catalog) {
            // 旧宿主无法提供安装路径时兼容早期 Hub 快照。
            for (var j = 0; j < catalog.items.length; j++) {
                var external = catalog.items[j];
                if (!external || !external.path) continue;
                // 用户预设的文件夹层级：新索引直接给 folderPath，旧索引按 relative 反推
                var folderPath = "";
                if (external.folderPath !== undefined && external.folderPath !== null) {
                    folderPath = String(external.folderPath);
                } else if (external.relative) {
                    var relParts = String(external.relative).replace(/\\/g, "/").split("/");
                    relParts.pop();
                    folderPath = relParts.join("/");
                }
                add(external.path, external.name, external.source || categoryOf(external.path),
                    external.source || "", external.sourceKind || "install", true, folderPath);
            }
        }

        return '{"status":"ok","count":' + items.length +
               ',"externalCount":' + externalCount +
               ',"folder":' + jsonText(dir.fsName) +
               ',"folders":[' + folders.join(",") + ']' +
               ',"items":[' + items.join(",") + "]}";
    }

    /**
     * 删除用户预设库内的一个 .ffx。
     * 只允许操作 libraryDir() 下的文件，避免面板误删任意磁盘路径。
     */
    function deleteJson(pathText) {
        var file = new File(String(pathText || ""));
        if (!file.exists) return result("error", [["reason", "file_missing"]]);
        if (!isPresetFile(file.name)) return result("error", [["reason", "not_ffx"]]);

        var root = String(libraryDir().fsName || "").replace(/\\/g, "/").toLowerCase();
        var target = String(file.fsName || "").replace(/\\/g, "/").toLowerCase();
        if (!root || target.indexOf(root + "/") !== 0) {
            return result("error", [["reason", "outside_library"]]);
        }

        try {
            if (!file.remove()) return result("error", [["reason", "remove_failed"]]);
            return result("ok", [["path", String(pathText || "")]]);
        } catch (e) {
            return result("error", [["reason", String(e.toString())]]);
        }
    }

    return {
        scanJson: scanJson,
        applyJson: applyJson,
        dependenciesJson: dependenciesJson,
        defaultRootJson: defaultRootJson,
        contextJson: contextJson,
        libraryJson: libraryJson,
        deleteJson: deleteJson,
        createCategoryJson: function(categoryPath) {
            var root = libraryDir();
            var folder = ensureCategoryFolder(root, categoryPath);
            if (!folder) return result("error", [["reason", "invalid_category"]]);
            return result("ok", [["path", String(folder.fsName)]]);
        },
        moveToCategoryJson: function(pathText, categoryPath) {
            var file = new File(String(pathText || ""));
            if (!file.exists || !isPresetFile(file.name)) return result("error", [["reason", "not_preset"]]);
            var root = libraryDir();
            var rootText = String(root.fsName || "").replace(/\\/g, "/").toLowerCase();
            var fileText = String(file.fsName || "").replace(/\\/g, "/").toLowerCase();
            if (fileText.indexOf(rootText + "/") !== 0) return result("error", [["reason", "outside_library"]]);
            var folder = ensureCategoryFolder(root, categoryPath);
            if (!folder) return result("error", [["reason", "invalid_category"]]);
            if (String(file.parent.fsName || "").toLowerCase() === String(folder.fsName || "").toLowerCase()) {
                return result("ok", [["path", String(file.fsName)], ["unchanged", "1"]]);
            }
            var target = new File(folder.fsName + "/" + file.name);
            var targetPath = target.fsName;
            if (target.exists) {
                var base = String(file.name).replace(/\.ffx$/i, "");
                var n = 1;
                do {
                    targetPath = folder.fsName + "/" + base + "_" + n + ".ffx";
                    target = new File(targetPath);
                    n++;
                } while (target.exists);
            }
            var moved = false;
            try { moved = file.rename(targetPath); } catch (eMove) { moved = false; }
            if (!moved) {
                try {
                    moved = file.copy(targetPath);
                    if (moved) file.remove();
                } catch (eCopy) { moved = false; }
            }
            if (!moved || !target.exists) return result("error", [["reason", "move_failed"]]);
            return result("ok", [["path", String(target.fsName)], ["previousPath", String(file.fsName)]]);
        },
        renameCategoryJson: function(oldPath, newPath) {
            var root = libraryDir();
            var oldFolder = ensureCategoryFolder(root, oldPath);
            var newFolder = ensureCategoryFolder(root, newPath);
            if (!oldFolder || !newFolder || !oldPath || !newPath) return result("error", [["reason", "invalid_category"]]);
            if (String(oldFolder.fsName).toLowerCase() === String(newFolder.fsName).toLowerCase()) {
                return result("ok", [["path", String(newFolder.fsName)], ["unchanged", "1"]]);
            }
            if (newFolder.exists) return result("error", [["reason", "already_exists"]]);
            var renamed = false;
            try { renamed = oldFolder.rename(newFolder.fsName); } catch (eRename) { renamed = false; }
            if (!renamed || !newFolder.exists) return result("error", [["reason", "rename_failed"]]);
            return result("ok", [["path", String(newFolder.fsName)]]);
        },
        deleteCategoryJson: function(categoryPath) {
            var root = libraryDir();
            var folder = ensureCategoryFolder(root, categoryPath);
            if (!folder || !categoryPath) return result("error", [["reason", "invalid_category"]]);
            var entries = [];
            try { entries = folder.getFiles(); } catch (eEntries) {}
            if (entries.length) return result("error", [["reason", "not_empty"]]);
            var removed = false;
            try { removed = folder.remove(); } catch (eRemove) { removed = false; }
            return removed ? result("ok", [["path", String(folder.fsName)]]) : result("error", [["reason", "remove_failed"]]);
        },
        libraryDir: libraryDir,
        isPresetFile: isPresetFile,
        categoryOf: categoryOf,
        setTrace: setTrace,
        MAX_FILES: MAX_FILES,
        LAYER_ORDER: LAYER_ORDER
    };
})();
