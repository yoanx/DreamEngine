(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AEV_Recent = factory().create(window.localStorage);
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MAX = 20;
  var KEYS = {
    effects: "dreamengine.recent.effects.v1",
    presets: "dreamengine.recent.presets.v1",
  };

  function keyFor(kind) {
    return KEYS[kind] || KEYS.effects;
  }

  function normalizeRows(value) {
    var rows = Array.isArray(value) ? value : [];
    var seen = {};
    var output = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i] || {};
      var id = String(row.id || "");
      if (!id || seen[id]) continue;
      seen[id] = true;
      output.push({
        id: id,
        usedAt: String(row.usedAt || ""),
      });
    }
    output.sort(function (a, b) {
      return String(b.usedAt).localeCompare(String(a.usedAt));
    });
    return output.slice(0, MAX);
  }

  function create(storage) {
    function read(kind) {
      try {
        var raw = storage && storage.getItem(keyFor(kind));
        return normalizeRows(raw ? JSON.parse(raw) : []);
      } catch (_error) {
        return [];
      }
    }

    function write(kind, rows) {
      var normalized = normalizeRows(rows);
      try {
        if (storage) storage.setItem(keyFor(kind), JSON.stringify(normalized));
      } catch (_error) {
        /* localStorage may be unavailable in restricted CEP contexts */
      }
      return normalized;
    }

    function record(kind, id) {
      var value = String(id || "");
      if (!value) return read(kind);
      var rows = read(kind);
      var next = rows.filter(function (row) { return row.id !== value; });
      var previous = next.length ? Date.parse(next[0].usedAt) : 0;
      var now = Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0);
      next.unshift({ id: value, usedAt: new Date(now).toISOString() });
      return write(kind, next);
    }

    function list(kind, validIds) {
      var rows = read(kind);
      if (!validIds) return rows.map(function (row) { return row.id; });
      var valid = validIds;
      if (!(validIds instanceof Set)) {
        valid = new Set(validIds);
      }
      var kept = rows.filter(function (row) { return valid.has(row.id); });
      write(kind, kept);
      return kept.map(function (row) { return row.id; });
    }

    function clearInvalid(kind, validIds) {
      return list(kind, validIds);
    }

    return {
      MAX: MAX,
      keyFor: keyFor,
      read: read,
      record: record,
      list: list,
      clearInvalid: clearInvalid,
    };
  }

  return {
    MAX: MAX,
    create: create,
    createRecentStore: create,
  };
});