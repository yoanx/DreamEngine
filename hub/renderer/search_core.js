(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root);
  else root.DreamEngineSearch = factory(root);
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  var fieldCache = typeof Map === "function" ? new Map() : null;
  var recordCache = typeof WeakMap === "function" ? new WeakMap() : null;

  function normalize(value) {
    var text = String(value == null ? "" : value);
    if (typeof text.normalize === "function") text = text.normalize("NFKC");
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\u3400-\u9fff]+/g, " ")
      .replace(/^\s+|\s+$/g, "")
      .replace(/\s+/g, " ");
  }

  function compact(value) {
    return normalize(value).replace(/\s+/g, "");
  }

  function pinyinApi() {
    if (root && root.pinyinPro && typeof root.pinyinPro.pinyin === "function") {
      return root.pinyinPro;
    }
    if (typeof pinyinPro !== "undefined" && pinyinPro && typeof pinyinPro.pinyin === "function") {
      return pinyinPro;
    }
    return null;
  }

  function pinyinText(value, initials) {
    var api = pinyinApi();
    if (!api) return "";
    try {
      var text = api.pinyin(String(value || ""), {
        toneType: "none",
        type: "string",
        pattern: initials ? "first" : undefined,
        nonZh: "consecutive",
      });
      return normalize(text);
    } catch (_error) {
      return "";
    }
  }

  function makeField(value) {
    var raw = normalize(value);
    if (!raw) return null;
    var key = raw;
    if (fieldCache && fieldCache.has(key)) return fieldCache.get(key);
    var fullPinyin = pinyinText(raw, false);
    var initials = pinyinText(raw, true);
    var field = {
      raw: raw,
      compact: raw.replace(/\s+/g, ""),
      words: raw.split(" "),
      pinyin: fullPinyin,
      pinyinCompact: fullPinyin.replace(/\s+/g, ""),
      pinyinWords: fullPinyin ? fullPinyin.split(" ") : [],
      initials: initials,
      initialsCompact: initials.replace(/\s+/g, ""),
    };
    if (fieldCache) fieldCache.set(key, field);
    return field;
  }

  function addField(output, value) {
    var field = makeField(value);
    if (!field) return;
    for (var i = 0; i < output.length; i++) {
      if (output[i].compact === field.compact) return;
    }
    output.push(field);
  }

  function recordFields(record) {
    if (!record) return [];
    if (recordCache && recordCache.has(record)) return recordCache.get(record);
    var fields = [];
    addField(fields, record.name);
    var aliases = record.aliases;
    if (typeof aliases === "string") addField(fields, aliases);
    else if (aliases && aliases.length) {
      for (var i = 0; i < aliases.length; i++) addField(fields, aliases[i]);
    }
    addField(fields, record.category);
    addField(fields, record.source);
    if (recordCache) recordCache.set(record, fields);
    return fields;
  }

  function damerau(a, b) {
    var alen = a.length;
    var blen = b.length;
    if (Math.abs(alen - blen) > 1) return 2;
    var prev2 = null;
    var prev = [];
    var current = [];
    var i;
    var j;
    for (j = 0; j <= blen; j++) prev[j] = j;
    for (i = 1; i <= alen; i++) {
      current = [i];
      for (j = 1; j <= blen; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        var value = Math.min(prev[j] + 1, current[j - 1] + 1, prev[j - 1] + cost);
        if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) {
          value = Math.min(value, prev2[j - 2] + 1);
        }
        current[j] = value;
      }
      prev2 = prev;
      prev = current;
    }
    return prev[blen];
  }

  function typoScore(token, field) {
    if (token.length < 3) return 0;
    var candidates = field.words.concat(field.pinyinWords);
    if (field.compact) candidates.push(field.compact);
    if (field.pinyinCompact) candidates.push(field.pinyinCompact);
    var best = 0;
    for (var i = 0; i < candidates.length; i++) {
      var candidate = candidates[i];
      if (!candidate) continue;
      var minLen = Math.max(1, token.length - 1);
      var maxLen = Math.min(candidate.length, token.length + 1);
      for (var len = minLen; len <= maxLen; len++) {
        for (var start = 0; start + len <= candidate.length; start++) {
          var part = candidate.substring(start, start + len);
          var distance = damerau(token, part);
          if (distance > 1) continue;
          var similarity = 1 - distance / Math.max(token.length, part.length);
          best = Math.max(best, 120 + Math.round(similarity * 80) - distance * 20);
        }
      }
    }
    return best;
  }

  function subsequenceScore(token, text) {
    if (token.length < 2 || !text) return 0;
    var at = 0;
    var gaps = 0;
    for (var i = 0; i < text.length && at < token.length; i++) {
      if (text.charAt(i) === token.charAt(at)) {
        at++;
      } else if (at > 0) {
        gaps++;
      }
    }
    if (at !== token.length) return 0;
    return Math.max(80, 250 - gaps * 6);
  }

  function scoreField(token, field) {
    var best = 0;
    if (token === field.raw || token === field.compact) best = Math.max(best, 1000);
    if (field.compact.indexOf(token) === 0) best = Math.max(best, 850);
    if (field.compact.indexOf(token) >= 0) best = Math.max(best, 700);
    if (field.pinyinCompact && field.pinyinCompact === token) best = Math.max(best, 650);
    if (field.pinyinCompact && field.pinyinCompact.indexOf(token) === 0) best = Math.max(best, 600);
    if (field.pinyinCompact && field.pinyinCompact.indexOf(token) >= 0) best = Math.max(best, 500);
    if (field.initialsCompact && field.initialsCompact === token) best = Math.max(best, 550);
    if (field.initialsCompact && field.initialsCompact.indexOf(token) === 0) best = Math.max(best, 450);
    if (field.initialsCompact && field.initialsCompact.indexOf(token) >= 0) best = Math.max(best, 350);
    best = Math.max(best, subsequenceScore(token, field.compact));
    best = Math.max(best, typoScore(token, field));
    return best;
  }

  function scoreRecord(tokens, fields) {
    if (!fields.length) return 0;
    var total = 0;
    for (var t = 0; t < tokens.length; t++) {
      var best = 0;
      for (var f = 0; f < fields.length; f++) {
        best = Math.max(best, scoreField(tokens[t], fields[f]));
      }
      if (!best) return 0;
      total += best;
    }
    return total;
  }

  function search(query, records, options) {
    var normalizedQuery = normalize(query);
    var list = Array.isArray(records) ? records : [];
    if (!normalizedQuery) {
      return list.map(function (record) { return { record: record, score: 0 }; });
    }
    var tokens = normalizedQuery.split(" ").filter(Boolean);
    var ranked = [];
    for (var i = 0; i < list.length; i++) {
      var score = scoreRecord(tokens, recordFields(list[i]));
      if (score > 0) ranked.push({ record: list[i], score: score, index: i });
    }
    ranked.sort(function (a, b) {
      return b.score - a.score || a.index - b.index;
    });
    return ranked.map(function (entry) {
      return { record: entry.record, score: entry.score };
    });
  }

  return {
    normalize: normalize,
    compact: compact,
    search: search,
  };
});