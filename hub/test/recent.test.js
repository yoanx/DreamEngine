const assert = require("node:assert/strict");
const test = require("node:test");
const { createRecentStore } = require("../../cep/com.dreamengine.panel/js/recent");

function storage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
    dump() { return Object.fromEntries(data); },
  };
}

test("最近使用按时间倒序且重复项只保留一条", () => {
  const store = createRecentStore(storage());
  store.record("effects", "A");
  store.record("effects", "B");
  store.record("effects", "A");
  assert.deepEqual(store.read("effects").map((row) => row.id), ["A", "B"]);
});

test("最近使用最多保留 20 条", () => {
  const store = createRecentStore(storage());
  for (let i = 0; i < 25; i++) store.record("presets", "p" + i);
  const rows = store.read("presets");
  assert.equal(rows.length, 20);
  assert.equal(rows[0].id, "p24");
  assert.equal(rows[19].id, "p5");
});

test("清理不存在或重复的最近项", () => {
  const store = createRecentStore(storage());
  store.record("effects", "A");
  store.record("effects", "B");
  assert.deepEqual(store.list("effects", new Set(["B", "C"])), ["B"]);
  assert.deepEqual(store.read("effects").map((row) => row.id), ["B"]);
});

test("不同类别互不影响", () => {
  const store = createRecentStore(storage());
  store.record("effects", "A");
  store.record("presets", "P");
  assert.deepEqual(store.read("effects").map((row) => row.id), ["A"]);
  assert.deepEqual(store.read("presets").map((row) => row.id), ["P"]);
});