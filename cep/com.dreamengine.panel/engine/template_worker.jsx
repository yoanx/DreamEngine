// 由 CEP 在独立的 -m -noui 实例中调用。当前面板所在的 AE 不执行本文件。
(function (id) {
    if (!/^t[0-9a-z]+_[0-9a-z]+$/.test(id) || typeof AEV_LayerTemplates !== "undefined" ||
            !app.project || app.project.file || app.project.numItems) return;

    var engine = new File($.fileName).parent;
    var api, source, job, outputs = [];
    function file(name) {
        return AEV_Store.fileAt(api.path(id, name));
    }
    function phase(name) {
        api.write(id, "progress.json", { phase: name });
    }

    function trim(comp) {
        var keep = {}, queue = job.selected.slice(0);
        var first = comp.duration, end = 0;
        // 关联的父级或控制层可能覆盖整段时间，不能让它改变所选动画的插入点。
        var count = job.whole ? comp.numLayers : queue.length;
        for (var n = 0; n < count; n++) {
            var selected = comp.layer(job.whole ? n + 1 : queue[n]);
            first = Math.min(first, selected.inPoint, selected.outPoint);
            end = Math.max(end, selected.inPoint, selected.outPoint);
        }
        var span = { first: first, end: end };
        if (job.whole) return span;
        while (queue.length) {
            var index = queue.pop();
            if (keep[index]) continue;
            keep[index] = true;
            var layer = comp.layer(index), matte = api.matte(layer);
            if (layer.parent) queue.push(layer.parent.index);
            if (matte) queue.push(matte.index);
            var links = api.layerLinks(layer);
            for (var i = 0; i < links.length; i++) queue.push(links[i].layer);
        }
        for (n = comp.numLayers; n >= 1; n--) {
            if (keep[n]) continue;
            comp.layer(n).locked = false;
            comp.layer(n).remove();
        }
        return span;
    }

    // 素材按模板隔离，同一个源文件在该模板内只复制一次。序列/代理无法按单个文件收集。
    function collect() {
        var copies = {}, dir = AEV_Store.folderAt(api.path(id, "assets"));
        for (var i = 1; i <= app.project.numItems; i++) {
            var item = app.project.item(i);
            if (job.collect && item.proxySource) throw new Error("proxy");
            if (!(item instanceof FootageItem)) continue;
            if (item.footageMissing) throw new Error("missing_media");
            var original = item.file;
            if (!original) continue;
            if (!original.exists) throw new Error("missing_media");
            if (!job.collect) continue;
            if (!item.mainSource.isStill && /\.(png|jpe?g|tiff?|tga|exr|bmp|dpx|psd|ai|cin|hdr|iff|sgi|rla|rpf|webp)$/i.test(original.name)) {
                throw new Error("sequence");
            }
            if (/\.(psd|psb|ai)$/i.test(original.name)) throw new Error("layered_file");
            var key = original.fsName;
            if (!copies[key]) {
                if (!dir.exists && !dir.create()) throw new Error("copy_failed");
                var dest = new File(dir.fullName + "/" + i + "_" + original.name);
                outputs.push(dest);
                if (!original.copy(dest) || dest.length !== original.length) throw new Error("copy_failed");
                copies[key] = dest;
            }
            item.replace(copies[key]);
        }
    }

    function render(comp, start, end) {
        var scale = Math.min(1, 360 / (comp.width * comp.pixelAspect), 240 / comp.height);
        var w = Math.max(4, Math.round(comp.width * comp.pixelAspect * scale));
        var h = Math.max(4, Math.round(comp.height * scale));
        var thumb = app.project.items.addComp("DE Preview", w, h, 1, comp.duration, comp.frameRate);
        var layer = thumb.layers.add(comp);
        layer.startTime = 0;
        layer.property("ADBE Transform Group").property("ADBE Scale").setValue([scale * 100, scale * 100]);
        var last = Math.max(0, comp.duration - comp.frameDuration);
        var first = Math.max(0, Math.min(start, last));
        var duration = Math.max(comp.frameDuration, Math.min(end, comp.duration) - first);
        var cover = Math.max(first, Math.min(job.time, last, first + duration - comp.frameDuration));
        var seconds = Math.min(duration, 2);
        var origin = Math.max(first, Math.min(cover - seconds / 2, first + duration - seconds));
        var count = Math.max(1, Math.min(12, Math.round(seconds * comp.frameRate)));
        var frames = [file("cover.png")];
        for (var i = 0; count > 1 && i < count; i++) {
            frames.push(file("frame" + ("000" + i).slice(-4) + ".png"));
        }
        outputs = outputs.concat(frames);
        // AE 2021 会改变传给 saveFrameToPng 的 File，保留独立的路径用于检查。
        thumb.saveFrameToPng(cover, new File(frames[0].fsName));
        if (count > 1) {
            for (i = 0; i < count; i++) {
                thumb.saveFrameToPng(Math.min(last, origin + seconds * i / count), new File(frames[i + 1].fsName));
            }
        }
        // saveFrameToPng 可能在返回后才把最后一帧写完。
        for (var wait = 0; wait < 100; wait++) {
            var ready = 0;
            for (var j = 0; j < frames.length; j++) {
                var png = new File(frames[j].fsName);
                if (png.exists && png.length > 0) ready++;
            }
            if (ready === frames.length) return { frames: count, duration: seconds };
            $.sleep(50);
        }
        throw new Error("preview_failed");
    }

    function build() {
        phase("opening");
        app.open(source);
        if (!app.project.file || app.project.file.fsName !== source.fsName) throw new Error("open_failed");
        var comp, i;
        for (i = 1; i <= app.project.numItems; i++) {
            var candidate = app.project.item(i);
            if (candidate instanceof CompItem && candidate.id === job.compId) comp = candidate;
        }
        if (!comp || comp.name !== job.compName) throw new Error("changed");
        var span = trim(comp);
        if (!comp.numLayers) throw new Error("empty_comp");
        while (app.project.renderQueue.numItems) app.project.renderQueue.item(1).remove();
        app.project.reduceProject([comp]);
        comp.comment = "DreamEngine/" + id;
        phase("collecting");
        collect();
        var out = file("template.aep");
        outputs.push(out);
        app.project.save(out);
        if (!out.exists || !out.length) throw new Error("not_saved");
        phase("rendering");
        var preview = render(comp, span.first, span.end);
        return {
            id: id, name: job.name, category: job.category, count: comp.numLayers,
            whole: job.whole, collect: job.collect, version: app.version,
            added: job.whole ? 0 : comp.numLayers - job.selected.length,
            anchor: job.whole ? 0 : Math.max(0, span.first),
            frames: preview.frames, duration: preview.duration
        };
    }

    try {
        app.beginSuppressDialogs();
        if (app.setSavePreferencesOnQuit) app.setSavePreferencesOnQuit(false);
        $.evalFile(new File(engine.fsName + "/store.jsx"));
        $.evalFile(new File(engine.fsName + "/layer_templates.jsx"));
        api = AEV_LayerTemplates;
        job = api.read(id, "job.json");
        if (!job || job.id !== id || api.read(id, "progress.json")) return;
        source = file(job.source === "source.aepx" ? "source.aepx" : "source.aep");
        if (!source.exists) throw new Error("missing");
        var info = build();
        // info 是发布标记，封面、动画和工程都完成后才写入。
        api.write(id, "info.json", info);
        outputs = [];
    } catch (err) {
        if (api) api.write(id, "progress.json", { status: "error", reason: String(err.message || err) });
    } finally {
        try { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); } catch (closeError) {}
        for (var i = 0; i < outputs.length; i++) {
            if (outputs[i].exists) outputs[i].remove();
        }
        if (source) {
            if (source.exists) source.remove();
            file("job.json").remove();
        }
        app.quit();
    }
})($.global.DE_TemplateJob);
