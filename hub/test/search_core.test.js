const assert = require("node:assert/strict");
const test = require("node:test");

global.pinyinPro = require("pinyin-pro");
const Search = require("../../shared/search_core");

function records() {
  return [
    {
      id: "glow",
      name: "Glow 发光",
      aliases: ["ADBE Glo2"],
      category: "风格化",
      source: "AE 内置",
    },
    {
      id: "background",
      name: "背景模糊",
      aliases: ["背景 虚化"],
      category: "模糊与锐化",
      source: "AE 内置",
    },
    {
      id: "transition",
      name: "故障转场",
      aliases: ["Glitch Transition"],
      category: "转场/故障",
      source: "Sapphire",
    },
  ];
}

test("中文子串匹配", () => {
  const result = Search.search("背景", records());
  assert.equal(result[0].record.id, "background");
});

test("全拼匹配", () => {
  const result = Search.search("beijing", records());
  assert.equal(result[0].record.id, "background");
});

test("拼音首字母匹配", () => {
  const result = Search.search("bj", records());
  assert.equal(result[0].record.id, "background");
});

test("拼音逐词匹配", () => {
  const result = Search.search("beijing mohu", records());
  assert.equal(result[0].record.id, "background");
});

test("子序列匹配", () => {
  const result = Search.search("glw", records());
  assert.equal(result[0].record.id, "glow");
});

test("相邻字符交换的错别字容错", () => {
  const result = Search.search("glwo", records());
  assert.equal(result[0].record.id, "glow");
});

test("拼音错别字容错", () => {
  const result = Search.search("beijng", records());
  assert.equal(result[0].record.id, "background");
});

test("中文错别字容错", () => {
  const result = Search.search("背景摸糊", records());
  assert.equal(result[0].record.id, "background");
});

test("短查询不启用错别字容错", () => {
  const result = Search.search("ax", [{ id: "abc", name: "abc" }]);
  assert.equal(result.length, 0);
});

test("精确结果优先于容错结果", () => {
  const result = Search.search("glow", [
    { id: "typo", name: "glwo" },
    { id: "exact", name: "Glow" },
  ]);
  assert.equal(result[0].record.id, "exact");
});