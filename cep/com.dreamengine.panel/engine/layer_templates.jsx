// 图层模板是独立的 AE 工程。前台只负责快照、管理和导入，裁剪和渲染由 template_worker 执行。
var AEV_LayerTemplates = (function () {
    var root = "templates/";
    var validId = /^t[0-9a-z]+_[0-9a-z]+$/;

    // ExtendScript 没有内置 JSON。这里仅序列化普通记录、数组和标量。
    function encode(value) {
        if (value === null || value === undefined) return "null";
        if (typeof value === "string") {
            return '"' + value.replace(/[\x00-\x1f"\\\u2028\u2029]/g, function (c) {
                return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
            }) + '"';
        }
        if (typeof value !== "object") return String(value);
        var parts = [], i;
        if (value instanceof Array) {
            for (i = 0; i < value.length; i++) parts.push(encode(value[i]));
            return "[" + parts.join(",") + "]";
        }
        for (i in value) {
            if (value.hasOwnProperty(i)) parts.push(encode(i) + ":" + encode(value[i]));
        }
        return "{" + parts.join(",") + "}";
    }

    function path(id, file) {
        if (!validId.test(id)) throw new Error("invalid_template");
        return root + id + "/" + file;
    }

    function read(id, file) {
        var text = AEV_Store.readText(path(id, file));
        return text ? AEV_Store.parseJson(text) : null;
    }

    function write(id, file, data) {
        var result = AEV_Store.writeText(path(id, file), encode(data));
        if (result.indexOf("OK:") !== 0) throw new Error(result);
    }

    function activeComp() {
        var comp = app.project && app.project.activeItem;
        if (!(comp instanceof CompItem)) throw new Error("no_comp");
        return comp;
    }

    function context() {
        var comp = activeComp(), layers = comp.selectedLayers, indices = [];
        if (!comp.numLayers) throw new Error("empty_comp");
        for (var i = 0; i < layers.length; i++) indices.push(layers[i].index);
        return {
            id: comp.id, name: comp.name, total: comp.numLayers, selected: indices,
            first: layers.length ? layers[0].name : "",
            project: app.project.file ? app.project.file.fsName : "",
            dirty: !app.project.file || app.project.dirty !== false
        };
    }

    function clean(value) {
        return String(value || "").replace(/^\s+|\s+$/g, "").slice(0, 96);
    }

    function details(args) {
        var name = clean(args.name);
        if (!name) throw new Error("empty_name");
        return { name: name, category: clean(args.category) };
    }

    function info(id) {
        var item = read(id, "info.json");
        if (!item || item.removed || item.id !== id) throw new Error("missing");
        return item;
    }

    function list() {
        var dir = AEV_Store.folderAt("templates"), items = [];
        var dirs = dir && dir.exists ? dir.getFiles("t*") : [];
        for (var i = 0; i < dirs.length; i++) {
            var id = dirs[i].name;
            if (!(dirs[i] instanceof Folder) || !validId.test(id)) continue;
            try {
                var item = info(id);
                item.path = AEV_Store.fileAt(path(id, "template.aep")).fsName;
                items.push(item);
            } catch (ignored) {} // 未完成、移除或损坏的单个模板不影响其余预设
        }
        return { items: items, root: dir ? dir.fsName : "" };
    }

    function edit(args) {
        var item = info(args.id);
        if (args.remove) {
            // 已插入过的合成可能仍引用此目录中的素材，保留原路径。
            item.removed = true;
        } else {
            var fields = details(args);
            item.name = fields.name;
            item.category = fields.category;
        }
        write(args.id, "info.json", item);
        return {};
    }

    function progress(args) {
        var data = read(args.id, "info.json");
        if (data) return { done: true, count: data.count, added: data.added };
        return read(args.id, "progress.json") || { phase: "starting" };
    }

    function prepare(args) {
        var job = details(args), current = context(), comp = activeComp();
        var exe = new File(Folder.appPackage.fsName + "/AfterFX.exe");
        if (!exe.exists) throw new Error("unsupported");
        if (current.id !== args.context.id || current.total !== args.context.total ||
                current.project !== args.context.project || current.name !== args.context.name ||
                (current.dirty && !args.context.dirty) ||
                (!args.whole && current.selected.join(",") !== args.context.selected.join(","))) {
            throw new Error("changed");
        }
        if (!args.whole && !current.selected.length) throw new Error("no_layer");
        if (AEV_Store.writePermission() === 0) throw new Error("permission");
        job.id = "t" + new Date().getTime().toString(36) + "_" + Math.floor(Math.random() * 1e9).toString(36);
        job.compId = comp.id;
        job.compName = comp.name;
        job.time = comp.time;
        job.selected = current.selected;
        job.whole = !!args.whole;
        job.collect = !!args.collect;
        if (!app.project.file) {
            if (!app.project.saveWithDialog()) return { cancelled: true };
        } else if (current.dirty) {
            app.project.save();
        }
        var source = app.project.file;
        if (!source || !source.exists || app.project.dirty === true) throw new Error("not_saved");
        job.source = /\.aepx$/i.test(source.name) ? "source.aepx" : "source.aep";
        write(job.id, "job.json", job);
        var copy = AEV_Store.fileAt(path(job.id, job.source));
        if (!source.copy(copy) || copy.length !== source.length) {
            if (copy.exists) copy.remove();
            throw new Error("copy_failed");
        }
        return { id: job.id, exe: exe.fsName };
    }

    function abortLaunch(args) {
        var job = read(args.id, "job.json");
        if (job && !read(args.id, "progress.json")) {
            AEV_Store.removeFile(path(args.id, "source.aep"));
            AEV_Store.removeFile(path(args.id, "source.aepx"));
            AEV_Store.removeFile(path(args.id, "job.json"));
        }
        return {};
    }

    function matte(layer) {
        if (!layer.hasTrackMatte) return null;
        return layer.trackMatteLayer || layer.containingComp.layer(layer.index - 1);
    }

    // 图层控制等属性在复制单层时会失去跨层引用。记录属性路径，在所有新层到位后还原。
    function layerLinks(layer) {
        var links = [];
        function visit(group, indices) {
            for (var i = 1; i <= group.numProperties; i++) {
                var p = group.property(i);
                if (!p) continue;
                if (p.propertyType !== PropertyType.PROPERTY) {
                    visit(p, indices.concat([i]));
                } else if (p.propertyValueType === PropertyValueType.LAYER_INDEX && p.value > 0) {
                    links.push({ indices: indices.concat([i]), layer: p.value });
                }
            }
        }
        visit(layer, []);
        return links;
    }

    function copyLayers(from, to, shift) {
        var i, donor, layer, refs = [], links, link, p, k;
        for (i = from.numLayers; i >= 1; i--) {
            donor = from.layer(i);
            var track = matte(donor);
            refs[i] = { parent: donor.parent ? donor.parent.index : 0,
                matte: track ? track.index : 0, type: track ? donor.trackMatteType : null,
                links: layerLinks(donor), locked: donor.locked };
            donor.copyToComp(to);
            layer = to.layer(1);
            layer.locked = false;
            layer.startTime = donor.startTime + shift;
        }
        for (i = 1; i <= from.numLayers; i++) {
            layer = to.layer(i);
            if (refs[i].parent) layer.setParentWithJump(to.layer(refs[i].parent));
            if (refs[i].matte) {
                if (layer.setTrackMatte) layer.setTrackMatte(to.layer(refs[i].matte), refs[i].type);
                else layer.trackMatteType = refs[i].type;
            }
            links = refs[i].links;
            for (var j = 0; j < links.length; j++) {
                link = links[j];
                p = layer;
                for (k = 0; k < link.indices.length; k++) p = p.property(link.indices[k]);
                if (p.value !== link.layer) p.setValue(link.layer);
            }
        }
        for (i = 1; i <= from.numLayers; i++) {
            to.layer(i).selected = true;
            to.layer(i).locked = refs[i].locked;
        }
    }

    function findComp(folder, id) {
        for (var i = 1; i <= folder.numItems; i++) {
            var item = folder.item(i);
            if (item instanceof CompItem && item.comment === "DreamEngine/" + id) return item;
            if (item instanceof FolderItem) {
                var nested = findComp(item, id);
                if (nested) return nested;
            }
        }
        return null;
    }

    function insert(args) {
        var target = activeComp(), item = info(args.id);
        var file = AEV_Store.fileAt(path(args.id, "template.aep"));
        if (!file.exists) throw new Error("missing");
        if (parseInt(item.version, 10) > parseInt(app.version, 10)) throw new Error("newer_version");
        var time = target.time, before = target.numLayers, selected = target.selectedLayers;
        var folder, i;
        app.beginUndoGroup("DreamEngine · " + item.name);
        try {
            folder = app.project.importFile(new ImportOptions(file));
            var donor = folder && findComp(folder, args.id);
            if (!donor || donor.numLayers !== item.count) throw new Error("missing");
            folder.name = item.name;
            var shift = time - item.anchor;
            for (i = 0; i < selected.length; i++) selected[i].selected = false;
            if (args.precomp) {
                var layer = target.layers.add(donor);
                layer.name = item.name;
                layer.startTime = shift;
                layer.inPoint = time;
                layer.selected = true;
            } else {
                copyLayers(donor, target, shift);
            }
            return { count: target.numLayers - before };
        } catch (error) {
            // copyToComp 与 layers.add 都向顶部插入。回滚范围只包含本次导入。
            while (target.numLayers > before) {
                target.layer(1).locked = false;
                target.layer(1).remove();
            }
            if (folder) folder.remove();
            for (i = 0; i < selected.length; i++) selected[i].selected = true;
            throw error;
        } finally {
            app.endUndoGroup();
        }
    }

    var actions = { context: context, prepare: prepare, progress: progress, list: list,
        edit: edit, insert: insert, abortLaunch: abortLaunch };

    function request(action, text) {
        try {
            var data = actions[action](AEV_Store.parseJson(text || "{}"));
            if (!data.status) data.status = "ok";
            return encode(data);
        } catch (err) {
            return encode({ status: "error", reason: String(err.message || err) });
        }
    }

    return { request: request, path: path, read: read, write: write, matte: matte, layerLinks: layerLinks };
})();
