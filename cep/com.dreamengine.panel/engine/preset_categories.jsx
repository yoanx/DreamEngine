// ============================================================
// preset_categories.jsx —— AE / Hub 共享的预设分类存储
//
// 文件：<我的文档>/DreamEngine/preset_categories.json
// 结构：{ version, categories, assignments, favorites }
// 语法：ES3 only。
// ============================================================

var AEV_PresetCategories = (function () {
    var RELATIVE = "preset_categories.json";
    var seq = 0;

    function jsonText(value) {
        var out = String(value === undefined || value === null ? "" : value);
        out = out.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        out = out.replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
        return '"' + out + '"';
    }

    function trim(value) {
        return String(value === undefined || value === null ? "" : value)
            .replace(/^\s+|\s+$/g, "")
            .replace(/\s+/g, " ");
    }

    function pathKey(path) {
        return String(path || "").replace(/\\/g, "/").toLowerCase();
    }

    function emptyDoc() {
        return { version: 1, categories: [], assignments: {}, favorites: {} };
    }

    /* ---------- 严格 JSON 解析（ES3） ----------
     * ExtendScript 没有 JSON.parse，但 eval 会把用户可编辑文件里的任意脚本
     * 一起执行。这里只接受 RFC 8259 的 JSON 结构：对象 / 数组 / 字符串 /
     * 数字 / true / false / null。注释、单引号、函数调用、赋值、尾逗号、
     * 字符串后面的多余内容一律拒绝。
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

    function normalize(doc) {
        if (!doc || typeof doc !== "object" || doc instanceof Array) return emptyDoc();
        var categories = [];
        if (doc.categories instanceof Array) {
            for (var i = 0; i < doc.categories.length; i++) {
                var row = doc.categories[i];
                if (!row || typeof row !== "object") continue;
                var id = String(row.id === undefined || row.id === null ? "" : row.id);
                if (!id) continue;
                categories.push({ id: id, name: trim(row.name) });
            }
        }
        doc.categories = categories;
        if (!doc.assignments || typeof doc.assignments !== "object" ||
            doc.assignments instanceof Array) doc.assignments = {};
        if (!doc.favorites || typeof doc.favorites !== "object" ||
            doc.favorites instanceof Array) doc.favorites = {};
        doc.version = 1;
        return doc;
    }

    /** 最近一次 readDoc 失败的原因；只有 readDoc 返回 null 时有意义 */
    var readError = "";

    /** 读取并解析文档。
     *  返回 null 表示「文件存在但读不出来 / 解析失败」——调用方必须放弃写入，
     *  否则会把用户数据覆盖成空文档。文件不存在才返回合法的空文档。
     */
    function readDoc() {
        readError = "";
        var state = AEV_Store.readTextState(RELATIVE);
        if (!state || !state.ok) {
            if (state && state.missing) return emptyDoc();
            readError = "read_failed";
            return null;
        }
        var text = String(state.text || "");
        if (text.charCodeAt(0) === 0xFEFF) text = text.substring(1);
        if (!/\S/.test(text)) return emptyDoc();
        try {
            var parsed = parseJson(text);
            // 语法合法但不是文档结构（null / 数组 / 数字）同样按损坏处理，
            // 避免下一次写入把原文件换成空文档。
            if (!parsed || typeof parsed !== "object" || parsed instanceof Array) {
                readError = "bad_json";
                return null;
            }
            return normalize(parsed);
        } catch (e) {
            readError = "bad_json";
            return null;
        }
    }

    function readFailedJson() {
        return '{"status":"error","reason":"' + (readError || "read_failed") + '"}';
    }

    function docJson(doc) {
        var categories = [];
        var assignments = [];
        var favorites = [];
        var i;
        for (i = 0; i < doc.categories.length; i++) {
            categories.push(
                '{"id":' + jsonText(doc.categories[i].id) +
                ',"name":' + jsonText(doc.categories[i].name) + "}"
            );
        }
        for (var key in doc.assignments) {
            if (!doc.assignments.hasOwnProperty(key)) continue;
            assignments.push(jsonText(key) + ":" + jsonText(doc.assignments[key]));
        }
        for (var favorite in doc.favorites) {
            if (!doc.favorites.hasOwnProperty(favorite) || !doc.favorites[favorite]) continue;
            favorites.push(jsonText(favorite) + ":true");
        }
        return '{"version":1,"categories":[' + categories.join(",") +
            '],"assignments":{' + assignments.join(",") +
            '},"favorites":{' + favorites.join(",") + "}}";
    }

    function writeDoc(doc) {
        var outcome = AEV_Store.writeText(RELATIVE, docJson(doc));
        if (String(outcome).indexOf("OK:") !== 0) throw new Error(outcome);
        return doc;
    }

    function nameExists(doc, name, exceptId) {
        var needle = trim(name).toLowerCase();
        for (var i = 0; i < doc.categories.length; i++) {
            if (exceptId && doc.categories[i].id === exceptId) continue;
            if (String(doc.categories[i].name || "").toLowerCase() === needle) return true;
        }
        return false;
    }

    /** 只读接口：绝不能写盘。
     *  以前这里每次都 writeDoc(readDoc())，读失败时就把空文档写回，
     *  会和 Hub 的并发写一起把用户的分类/收藏清空。
     */
    function loadJson() {
        var doc = readDoc();
        return docJson(doc || emptyDoc());
    }

    function importJson(text) {
        var incoming;
        try {
            incoming = parseJson(String(text || "{}"));
        } catch (e) {
            return '{"status":"error","reason":"bad_json"}';
        }
        // 只接受对象；null / 数组 / 数字会让 normalize 退化成空文档，
        // 若继续写入就会清空用户分类。
        if (!incoming || typeof incoming !== "object" || incoming instanceof Array) {
            return '{"status":"error","reason":"bad_json"}';
        }
        return docJson(writeDoc(normalize(incoming)));
    }

    function createJson(name) {
        var clean = trim(name);
        if (!clean) return '{"status":"error","reason":"empty_name"}';
        var doc = readDoc();
        if (!doc) return readFailedJson();
        if (nameExists(doc, clean, "")) return '{"status":"error","reason":"duplicate"}';
        seq++;
        doc.categories.push({
            id: "category-" + new Date().getTime().toString(36) + "-" + seq,
            name: clean
        });
        return docJson(writeDoc(doc));
    }

    function renameJson(id, name) {
        var clean = trim(name);
        if (!clean) return '{"status":"error","reason":"empty_name"}';
        var doc = readDoc();
        if (!doc) return readFailedJson();
        if (nameExists(doc, clean, id)) return '{"status":"error","reason":"duplicate"}';
        for (var i = 0; i < doc.categories.length; i++) {
            if (doc.categories[i].id === id) {
                doc.categories[i].name = clean;
                return docJson(writeDoc(doc));
            }
        }
        return '{"status":"error","reason":"not_found"}';
    }

    function deleteJson(id) {
        var doc = readDoc();
        if (!doc) return readFailedJson();
        var next = [];
        var found = false;
        for (var i = 0; i < doc.categories.length; i++) {
            if (doc.categories[i].id === id) found = true;
            else next.push(doc.categories[i]);
        }
        if (!found) return '{"status":"error","reason":"not_found"}';
        doc.categories = next;
        for (var key in doc.assignments) {
            if (doc.assignments.hasOwnProperty(key) && doc.assignments[key] === id) {
                delete doc.assignments[key];
            }
        }
        return docJson(writeDoc(doc));
    }

    function assignJson(path, categoryId) {
        var doc = readDoc();
        if (!doc) return readFailedJson();
        var key = pathKey(path);
        if (!key) return '{"status":"error","reason":"empty_path"}';
        if (!categoryId) {
            delete doc.assignments[key];
        } else {
            var exists = false;
            for (var i = 0; i < doc.categories.length; i++) {
                if (doc.categories[i].id === categoryId) {
                    exists = true;
                    break;
                }
            }
            if (!exists) return '{"status":"error","reason":"category_missing"}';
            doc.assignments[key] = String(categoryId);
        }
        return docJson(writeDoc(doc));
    }

    function toggleFavoriteJson(path) {
        var doc = readDoc();
        if (!doc) return readFailedJson();
        var key = pathKey(path);
        if (!key) return '{"status":"error","reason":"empty_path"}';
        if (doc.favorites[key]) delete doc.favorites[key];
        else doc.favorites[key] = true;
        return docJson(writeDoc(doc));
    }

    function importFavoritesJson(text) {
        var doc = readDoc();
        if (!doc) return readFailedJson();
        var incoming;
        try {
            incoming = parseJson(String(text || "[]"));
        } catch (e) {
            return '{"status":"error","reason":"bad_json"}';
        }
        if (incoming instanceof Array) {
            for (var i = 0; i < incoming.length; i++) {
                var key = pathKey(incoming[i]);
                if (key) doc.favorites[key] = true;
            }
        } else if (incoming && typeof incoming === "object" && !(incoming instanceof Array)) {
            for (var favorite in incoming) {
                if (incoming.hasOwnProperty(favorite) && incoming[favorite]) {
                    doc.favorites[pathKey(favorite)] = true;
                }
            }
        } else {
            return '{"status":"error","reason":"bad_json"}';
        }
        return docJson(writeDoc(doc));
    }

    function pruneFavoritesJson(pathsJson) {
        var doc = readDoc();
        if (!doc) return readFailedJson();
        var valid = {};
        var incoming;
        try {
            incoming = parseJson(String(pathsJson || "[]"));
        } catch (e) {
            return '{"status":"error","reason":"bad_json"}';
        }
        if (incoming instanceof Array) {
            for (var i = 0; i < incoming.length; i++) {
                var key = pathKey(incoming[i]);
                if (key) valid[key] = true;
            }
        } else {
            // 不是数组就不知道哪些路径有效；此时继续 prune 会删光收藏。
            return '{"status":"error","reason":"bad_json"}';
        }
        for (var favorite in doc.favorites) {
            if (doc.favorites.hasOwnProperty(favorite) && !valid[favorite]) {
                // 共享收藏里还会有其他 AE 版本的内置预设，当前宿主的列表不包含它们。
                if (favorite.indexOf("/support files/presets/") >= 0 && new File(favorite).exists) continue;
                delete doc.favorites[favorite];
            }
        }
        return docJson(writeDoc(doc));
    }

    return {
        loadJson: loadJson,
        importJson: importJson,
        createJson: createJson,
        renameJson: renameJson,
        deleteJson: deleteJson,
        assignJson: assignJson,
        toggleFavoriteJson: toggleFavoriteJson,
        importFavoritesJson: importFavoritesJson,
        pruneFavoritesJson: pruneFavoritesJson,
        pathKey: pathKey
    };
})();
