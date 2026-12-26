/* 预设页专用。工程文件、渲染与图层操作由 ExtendScript 负责。 */
var AEV_TemplateUI = (function () {
  function init(state, engine, parse, L, setStatus, reload, recordRecent) {
    function el(id) { return document.getElementById(id); }
    var button = el("btnSaveTemplate");
    var dialog = el("templateDialog");
    var name = el("templateName");
    var category = el("templateCategory");
    var submit = el("templateConfirm");
    var scope = el("templateSelected");
    var whole = el("templateWhole");
    var progress = el("templateProgress");
    var context, editing, removing, useWhole, lastName;

    function request(action, args, done) {
      engine("AEV_LayerTemplates.request(" + JSON.stringify(action) + "," +
        JSON.stringify(JSON.stringify(args)) + ")", function (result) {
        done(parse(result));
      });
    }

    function message(reason) {
      if (reason === "no_comp") return L("preset.noComp");
      if (reason === "no_layer") return L("preset.noLayer");
      var key = "tpl." + reason;
      return L(key) === key ? L("tpl.failed", [reason]) : L(key);
    }

    function load(done) {
      request("list", {}, function (data) {
        if (data.status !== "ok") { done(false); return; }
        state.templateRoot = data.root.replace(/\\/g, "/");
        state.templates = data.items.map(function (item) {
          var base = "templates/" + item.id + "/";
          item.template = true;
          item.source = L("tpl.layer");
          item.preview = {
            stillSrc: base + "cover.png",
            frameSrc: item.frames > 1 ? base + "frame%04d.png" : "",
            frames: item.frames, duration: item.duration
          };
          return item;
        });
        done(true);
      });
    }

    function choose(all) {
      useWhole = all;
      scope.setAttribute("aria-pressed", String(!all));
      whole.setAttribute("aria-pressed", String(all));
      var next = !all && context.selected.length === 1 ? context.first : context.name;
      if (!name.value || name.value === lastName) name.value = next.slice(0, 96);
      lastName = next.slice(0, 96);
    }

    function open(item, remove) {
      editing = item;
      removing = remove;
      el("templateTitle").textContent = L(remove ? "tpl.remove" : item ? "tpl.edit" : "tpl.save");
      el("templateScope").hidden = !!item;
      el("templateFields").hidden = remove;
      el("templateCollectRow").hidden = !!item;
      el("templateCollect").checked = true;
      name.disabled = remove;
      name.value = item ? item.name : "";
      category.value = item ? item.category : state.presetCategory.indexOf("tpl:") === 0
        ? state.presetCategory.slice(4) : "";
      var choices = el("templateCategories");
      choices.textContent = "";
      var seen = Object.create(null);
      state.templates.forEach(function (row) {
        if (!row.category || seen[row.category]) return;
        seen[row.category] = true;
        var option = document.createElement("option");
        option.value = row.category;
        choices.appendChild(option);
      });
      if (!item) {
        scope.disabled = !context.selected.length;
        scope.textContent = L("tpl.selected", [context.selected.length]);
        choose(scope.disabled);
      }
      el("templateHint").textContent = remove ? L("tpl.question", [item.name]) :
        item ? "" : (context.dirty ? L("tpl.dirty") + " " : "") + L("tpl.hint");
      el("templateError").hidden = true;
      submit.className = "action-button " + (remove ? "curve-dialog-danger" : "curve-dialog-primary");
      submit.textContent = L(remove ? "tpl.remove" : !item && context.dirty ? "tpl.saveProject" : "tpl.confirm");
      submit.disabled = false;
      dialog.showModal();
      if (!remove) { name.focus(); name.select(); }
      else el("templateCancel").focus();
    }

    function refresh(created) {
      if (created && state.view === "presets") {
        state.presetCategory = "__templates__";
        state.presetFavoritesOnly = state.presetRecentOnly = false;
        state.presetQuery = el("presetSearch").value = "";
        el("presetList").parentNode.scrollTop = 0;
      }
      reload();
    }

    function fail(reason) {
      button.disabled = false;
      progress.hidden = false;
      progress.classList.add("failed");
      progress.textContent = message(reason);
    }

    function monitor(job, pid, label) {
      var started = Date.now();
      progress.hidden = false;
      progress.classList.remove("failed");
      progress.textContent = L("tpl.starting");
      function check() {
        request("progress", { id: job.id }, function (data) {
          if (data.status !== "ok") { fail(data.reason); return; }
          if (data.done) {
            button.disabled = false;
            progress.hidden = true;
            refresh(true);
            if (state.view === "presets") {
              setStatus(L("tpl.saved", [label]) + (data.added ? L("tpl.added", [data.added]) : ""), false);
            }
            return;
          }
          progress.textContent = L("tpl." + data.phase);
          var elapsed = Date.now() - started;
          if (elapsed > 600000) { fail("timeout"); return; }
          if (data.phase === "starting" && elapsed > 5000 && window.cep.process.isRunning) {
            var running = window.cep.process.isRunning(pid);
            if (running.err === 0 && running.data === false) {
              request("abortLaunch", { id: job.id }, function () { fail("launch_failed"); });
              return;
            }
          }
          setTimeout(check, 1000);
        });
      }
      setTimeout(check, 1000);
    }

    function launch(job, label) {
      // 不经命令行解释器。-s 的脚本参数不包含空格，兼容带空格和中文的扩展路径。
      var worker = encodeURIComponent(state.extensionPath + "/engine/template_worker.jsx").replace(/'/g, "%27");
      var script = "$.global.DE_TemplateJob='" + job.id +
        "';$.evalFile(File(decodeURIComponent('" + worker + "')))";
      var result;
      try {
        result = window.cep.process.createProcess(job.exe, "-m", "-noui", "-s", script);
      } catch (err) {}
      if (!result || result.err !== 0) {
        request("abortLaunch", { id: job.id }, function () { fail("launch_failed"); });
        return;
      }
      monitor(job, result.data, label);
    }

    function submitForm(event) {
      event.preventDefault();
      if (submit.disabled) return;
      var args = { name: name.value.trim(), category: category.value.trim() };
      if (editing) {
        args.id = editing.id;
        args.remove = removing;
      } else {
        args.context = context;
        args.whole = useWhole;
        args.collect = el("templateCollect").checked;
      }
      submit.disabled = true;
      request(editing ? "edit" : "prepare", args, function (data) {
        submit.disabled = false;
        if (data.cancelled) return;
        if (data.status !== "ok") {
          el("templateError").textContent = message(data.reason);
          el("templateError").hidden = false;
          return;
        }
        dialog.close();
        if (args.id) {
          if (state.presetCategory.indexOf("tpl:") === 0) state.presetCategory = "__templates__";
          refresh(false);
        } else {
          button.disabled = true;
          launch(data, args.name);
        }
      });
    }

    function insert(item, precomp) {
      request("insert", { id: item.id, precomp: !!precomp }, function (data) {
        if (data.status !== "ok") { setStatus(message(data.reason), true); return; }
        recordRecent("presets", item.path);
        setStatus(L("tpl.inserted", [item.name]), false);
      });
    }

    button.addEventListener("click", function () {
      if (!window.cep || !window.cep.process || !window.cep.process.createProcess) {
        fail("unsupported");
        return;
      }
      progress.hidden = true;
      button.disabled = true;
      request("context", {}, function (data) {
        button.disabled = false;
        if (data.status !== "ok") { fail(data.reason); return; }
        if (state.view !== "presets") return;
        context = data;
        open(null, false);
      });
    });
    scope.addEventListener("click", function () { choose(false); });
    whole.addEventListener("click", function () { choose(true); });
    el("templateForm").addEventListener("submit", submitForm);
    el("templateCancel").addEventListener("click", function () { dialog.close(); });
    return { load: load, edit: open, insert: insert };
  }
  return { init: init };
})();
