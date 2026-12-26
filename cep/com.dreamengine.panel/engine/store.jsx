// ============================================================
// store.jsx —— 用户数据层
//
// 职责边界：
//   · 只管"文件在哪、能不能写、读回来是什么文本"
//   · 不解析 JSON（ExtendScript 无内置 JSON），结构化数据由调用方约定
//   · 不碰任何 AE 合成 / 渲染对象
//
// 目录约定（设计文档 §3）：
//   <我的文档>/DreamEngine/
//     cache/thumbs/    L2 现场生成结果
//     presets/         用户导入的预设（可由 preset_settings.json 覆盖）
//     logs/            日志
//
// 语法：ES3 only，不依赖 JSON、Array.prototype 扩展。
// ============================================================

var AEV_Store = (function () {
    var ROOT_NAME = "DreamEngine";
    var PREF_SECTIONS = ["Main Pref Section", "Main Pref Section v2", "Scripting"];
    var PREF_SCRIPTING = "Pref_SCRIPTING_FILE_NETWORK_SECURITY";
    var tempSeq = 0;

    function userRootFolder() {
        return new Folder(Folder.myDocuments.fsName + "/" + ROOT_NAME);
    }

    /* ---------- 严格 JSON 解析（ES3） ----------
     * ExtendScript 没有 JSON.parse，而 preset_settings.json 位于用户目录、
     * 可能被其它软件改坏；eval 会连里面的脚本一起执行。这里只接受 RFC 8259
     * 的 JSON 结构，其它一律抛错，由调用方回退默认目录。
     * 与 preset_categories.jsx / presets.jsx 里的实现保持一致（模块要能单独
     * 加载，所以不跨文件共享）。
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

    /** 读取 Hub 写入的预设根目录设置；缺失或损坏时回退默认目录。 */
    function presetRootFolder() {
        ensureUserRoot();
        var fallback = new Folder(userRootFolder().fsName + "/presets");
        var settings = new File(userRootFolder().fsName + "/preset_settings.json");
        if (!settings.exists) return fallback;
        try {
            settings.encoding = "UTF-8";
            if (!settings.open("r")) return fallback;
            var text = String(settings.read() || "").replace(/^\uFEFF/, "");
            settings.close();
            var doc = parseJson(text);
            var root = String((doc && doc.root) || "");
            if (root) return new Folder(root);
        } catch (e) {}
        return fallback;
    }

    function ensureFolder(folder) {
        if (!folder) return null;
        if (folder.exists) return folder;
        // create() 在有嵌套层级时会一次性创建完整路径
        return folder.create() ? folder : null;
    }

    function ensureUserRoot() {
        return ensureFolder(userRootFolder());
    }

    /** 用户目录下的绝对路径；根目录创建失败时返回 null */
    function resolve(relative) {
        var rel = String(relative === undefined || relative === null ? "" : relative);
        if (rel === "presets" || rel.indexOf("presets/") === 0) {
            var presetRoot = presetRootFolder();
            if (!presetRoot) return null;
            return rel === "presets"
                ? presetRoot.fsName
                : presetRoot.fsName + "/" + rel.substring("presets/".length);
        }
        var root = ensureUserRoot();
        if (!root) return null;
        if (rel.length === 0) return root.fsName;
        return root.fsName + "/" + rel;
    }

    function fileAt(relative) {
        var abs = resolve(relative);
        return abs ? new File(abs) : null;
    }

    function folderAt(relative) {
        var abs = resolve(relative);
        return abs ? new Folder(abs) : null;
    }

    /** 确保某文件所在目录存在（写文件前调用） */
    function ensureParentOf(file) {
        if (!file) return false;
        var parent = file.parent;
        return parent ? !!ensureFolder(parent) : false;
    }

    /** 用临时文件替换目标文件。
     *  先直接 rename（同目录，部分平台/版本支持覆盖），失败再删目标后重试；
     *  最后用 copy 兜底，确保目标被删后内容不会彻底丢失。
     *  返回 true 表示目标文件已经带着新内容存在。
     */
    function replaceWithTemp(temp, target) {
        var done = false;
        try { done = temp.rename(target.fsName); } catch (e1) { done = false; }
        if (done) return true;

        // Windows 的 rename 通常不覆盖已有文件：先删目标再改名。
        // 删不掉（例如被 Hub 打开）说明原文件仍在，直接按失败处理，绝不截断。
        if (target.exists) {
            var removed = false;
            try { removed = target.remove(); } catch (e2) { removed = false; }
            if (!removed) return false;
        }
        try { done = temp.rename(target.fsName); } catch (e3) { done = false; }
        if (!done && temp.exists) {
            try { done = temp.copy(target.fsName); } catch (e4) { done = false; }
        }
        return done && new File(target.fsName).exists;
    }

    /** 写文本：先写同目录临时文件，再 rename 替换目标。
     *  直接 open("w") 会先截断目标，写到一半崩溃/断电就会留下半截文件；
     *  preset_categories.json 由 Hub 与面板共用，截断写还可能让另一方读到空文档。
     */
    function writeText(relative, text) {
        var file = fileAt(relative);
        if (!file) return "ERR:用户目录不可创建";
        if (!ensureParentOf(file)) return "ERR:父目录不可创建 " + file.parent.fsName;

        var data = String(text === undefined || text === null ? "" : text);
        var parent = file.parent;
        tempSeq++;
        var temp = new File(parent.fsName + "/" + file.name + ".tmp-" +
            new Date().getTime().toString(36) + "-" + tempSeq);
        temp.encoding = "UTF-8";

        var opened = false;
        try { opened = temp.open("w"); } catch (eOpen) { opened = false; }
        if (!opened) return "ERR:打开失败 " + temp.fsName;

        var wrote = true;
        try {
            temp.write(data);
        } catch (eWrite) {
            wrote = false;
        }
        try { temp.close(); } catch (eClose) {}
        if (!wrote) {
            try { if (temp.exists) temp.remove(); } catch (eClean) {}
            return "ERR:写入失败 " + temp.fsName;
        }

        if (!replaceWithTemp(temp, file)) {
            try { if (temp.exists) temp.remove(); } catch (eClean2) {}
            return "ERR:替换失败 " + file.fsName;
        }
        // AE 的 File.rename 成功后，temp 对象本身会指向目标文件。
        // 只有 copy 回退或仍指向旧路径时才需要清理临时文件。
        try { if (temp.fsName !== file.fsName && temp.exists) temp.remove(); } catch (eClean3) {}
        return "OK:" + file.fsName;
    }

    function readText(relative) {
        var file = fileAt(relative);
        if (!file || !file.exists) return "";
        file.encoding = "UTF-8";
        if (!file.open("r")) return "";
        var text = file.read();
        file.close();
        return text;
    }

    /** 读取文本，并区分「文件不存在」与「读取失败」。
     *  readText() 对两种情况都返回空串；需要「读失败时绝不回写空文档」的
     *  调用方（如 preset_categories）必须用这个版本。
     *  返回 { ok:true, text:"..." } / { ok:false, missing:true } / { ok:false, missing:false }
     */
    function readTextState(relative) {
        var file = fileAt(relative);
        if (!file) return { ok: false, missing: false };
        if (!file.exists) return { ok: false, missing: true };
        file.encoding = "UTF-8";
        var opened = false;
        try { opened = file.open("r"); } catch (eOpen) { opened = false; }
        if (!opened) return { ok: false, missing: false };
        var text;
        try {
            text = file.read();
        } catch (eRead) {
            try { file.close(); } catch (eClose) {}
            return { ok: false, missing: false };
        }
        file.close();
        return { ok: true, text: String(text === undefined || text === null ? "" : text) };
    }

    function appendLine(relative, line) {
        var file = fileAt(relative);
        if (!file) return "ERR:用户目录不可创建";
        if (!ensureParentOf(file)) return "ERR:父目录不可创建";
        file.encoding = "UTF-8";
        if (!file.open("a")) return "ERR:打开失败 " + file.fsName;
        file.write(String(line) + "\r\n");
        file.close();
        return "OK:" + file.fsName;
    }

    function exists(relative) {
        var file = fileAt(relative);
        return !!(file && file.exists);
    }

    function removeFile(relative) {
        var file = fileAt(relative);
        if (!file || !file.exists) return "OK:不存在";
        return file.remove() ? "OK:已删除" : "ERR:删除失败 " + file.fsName;
    }

    /** 列目录下的文件名（不含子目录），失败返回空数组 */
    function listNames(relative, pattern) {
        var folder = folderAt(relative);
        var out = [];
        if (!folder || !folder.exists) return out;
        var entries = folder.getFiles(pattern || "*");
        for (var i = 0; i < entries.length; i++) {
            if (entries[i] instanceof File) out.push(entries[i].name);
        }
        return out;
    }

    /** 删除目录下的文件（不递归删子目录），用于清理临时渲染产物 */
    function clearFiles(relative, pattern) {
        var folder = folderAt(relative);
        if (!folder || !folder.exists) return 0;
        var entries = folder.getFiles(pattern || "*");
        var removed = 0;
        for (var i = 0; i < entries.length; i++) {
            if (entries[i] instanceof File) {
                try {
                    if (entries[i].remove()) removed++;
                } catch (e) {}
            }
        }
        return removed;
    }

    /** 写权限自检。
     *  app.settings 在 AE 中并不存在（旧代码的误用），正确入口是 app.preferences。
     *  但首选项键名在不同版本之间会漂移（Main Pref Section / ... v2），
     *  所以这里做两层判定：
     *    1) 读首选项，明确读到 0 就直接判关闭
     *    2) 实际写一个探测文件——这才是"能不能写"的唯一可靠证据
     *  返回 1 = 可写，0 = 不可写，null = 两层都无法判定。
     */
    function prefValue() {
        try {
            if (!(app && app.preferences && app.preferences.getPrefAsLong)) return null;
            for (var i = 0; i < PREF_SECTIONS.length; i++) {
                var value = app.preferences.getPrefAsLong(PREF_SECTIONS[i], PREF_SCRIPTING, -1);
                if (value === 1 || value === 0) return value;
            }
        } catch (e) {}
        return null;
    }

    /** 写一个探测文件再删掉；比读首选项更接近真相 */
    function writeProbe() {
        var root = ensureUserRoot();
        if (!root) return 0;
        var logs = new Folder(root.fsName + "/logs");
        if (!logs.exists && !logs.create()) return 0;
        var probe = new File(logs.fsName + "/.write_probe");
        var ok = false;
        try {
            if (probe.open("w")) {
                probe.write("1");
                probe.close();
                ok = true;
            }
        } catch (e) {
            ok = false;
        }
        try {
            if (probe.exists) probe.remove();
        } catch (e2) {}
        return ok ? 1 : 0;
    }

    function writePermission() {
        var pref = prefValue();
        if (pref === 0) return 0;
        var probe = writeProbe();
        if (probe === 1) return 1;
        // 写不进去：首选项说开着或读不到，都按不可写处理
        return pref === null ? null : 0;
    }

    /** 给面板自检用的可读状态字符串 */
    function statusText() {
        var perm = writePermission();
        var permText = perm === 1 ? "on" : (perm === 0 ? "off" : "unknown");
        var root = userRootFolder();
        return "permission=" + permText + "|root=" + (root.exists ? root.fsName : "absent");
    }

    return {
        ROOT_NAME: ROOT_NAME,
        parseJson: parseJson,
        userRootFolder: userRootFolder,
        presetRootFolder: presetRootFolder,
        ensureUserRoot: ensureUserRoot,
        resolve: resolve,
        fileAt: fileAt,
        folderAt: folderAt,
        writeText: writeText,
        readText: readText,
        readTextState: readTextState,
        appendLine: appendLine,
        exists: exists,
        removeFile: removeFile,
        listNames: listNames,
        clearFiles: clearFiles,
        writePermission: writePermission,
        statusText: statusText
    };
})();
