const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const backgrounds = require("../core/backgrounds");

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "de-backgrounds-"));
  return { root, dir: path.join(root, "backgrounds") };
}

function writeGif(file, marker) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 只写 GIF 头和一段可辨认的数据：这里验证的是「原样复制」，
  // 不解码动画，所以不需要构造合法帧数据。
  fs.writeFileSync(
    file,
    Buffer.concat([Buffer.from("GIF89a", "ascii"), Buffer.from(marker || "animation")]),
  );
}

/** 记录调用次数的 nativeImage：GIF 路径上必须一次都不被调用 */
function fakeNativeImage(calls) {
  return {
    createFromPath(source) {
      calls.push(source);
      return {
        isEmpty: () => false,
        toPNG: () => Buffer.from("PNG-CONVERTED", "utf8"),
      };
    },
  };
}

test("IMAGE_RE 认 GIF，和静态图一样属于可导入背景", () => {
  assert.equal(backgrounds.IMAGE_RE.test("a.gif"), true);
  assert.equal(backgrounds.IMAGE_RE.test("a.GIF"), true);
  assert.equal(backgrounds.IMAGE_RE.test("a.png"), true);
  assert.equal(backgrounds.IMAGE_RE.test("a.mp4"), false);
});

test("GIF 背景原样复制，不经过 nativeImage 转成静态 PNG", () => {
  const { root, dir } = workspace();
  const source = path.join(root, "anim.gif");
  writeGif(source, "frames");
  const calls = [];

  const result = backgrounds.importBackgroundFile({
    source,
    targetDir: dir,
    nativeImage: fakeNativeImage(calls),
  });

  assert.equal(result.ok, true);
  assert.equal(result.kind, "gif");
  assert.equal(calls.length, 0, "GIF 不应调用 nativeImage");
  assert.match(result.path, /anim\.gif$/);
  assert.deepEqual(fs.readFileSync(result.path), fs.readFileSync(source));
});

test("同名 GIF 自动加序号，不覆盖已有背景", () => {
  const { root, dir } = workspace();
  const source = path.join(root, "anim.gif");
  writeGif(source, "one");
  const nativeImage = fakeNativeImage([]);

  const first = backgrounds.importBackgroundFile({ source, targetDir: dir, nativeImage });
  const second = backgrounds.importBackgroundFile({ source, targetDir: dir, nativeImage });

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.match(first.path, /anim\.gif$/);
  assert.match(second.path, /anim_1\.gif$/);
  assert.deepEqual(fs.readFileSync(first.path), fs.readFileSync(source));
  assert.deepEqual(fs.readFileSync(second.path), fs.readFileSync(source));
});

test("PNG/JPG 仍按原逻辑转成 PNG，静态背景行为不变", () => {
  const { root, dir } = workspace();
  const source = path.join(root, "photo.jpg");
  fs.writeFileSync(source, "jpeg-bytes");
  const calls = [];

  const result = backgrounds.importBackgroundFile({
    source,
    targetDir: dir,
    nativeImage: fakeNativeImage(calls),
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1, "静态图仍要经过 nativeImage");
  assert.match(result.path, /photo\.png$/);
  assert.equal(fs.readFileSync(result.path, "utf8"), "PNG-CONVERTED");
});

test("normalizeBackgroundDirectory 跳过 GIF，其它图片照旧转换", () => {
  const { dir } = workspace();
  const gif = path.join(dir, "keep.gif");
  writeGif(gif, "animated");
  const jpg = path.join(dir, "photo.jpg");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(jpg, "jpeg-bytes");

  const result = backgrounds.normalizeBackgroundDirectory({
    dir,
    nativeImage: fakeNativeImage([]),
  });

  assert.equal(fs.existsSync(gif), true, "GIF 不能被转换或删除");
  assert.deepEqual(
    fs.readFileSync(gif),
    Buffer.concat([Buffer.from("GIF89a", "ascii"), Buffer.from("animated")]),
  );
  assert.equal(fs.existsSync(jpg), false, "JPG 仍应被转换成 PNG");
  assert.equal(fs.existsSync(path.join(dir, "photo.png")), true);
  assert.deepEqual(result.invalid, []);
  assert.deepEqual(result.converted, [path.join(dir, "photo.png")]);
});

test("扩展名是 .gif 但内容不是真 GIF 时也不删除、不转换", () => {
  const { dir } = workspace();
  fs.mkdirSync(dir, { recursive: true });
  const broken = path.join(dir, "broken.gif");
  fs.writeFileSync(broken, "not-a-gif");

  const result = backgrounds.normalizeBackgroundDirectory({
    dir,
    nativeImage: fakeNativeImage([]),
  });

  assert.equal(fs.existsSync(broken), true);
  assert.equal(fs.readFileSync(broken, "utf8"), "not-a-gif");
  assert.deepEqual(result.invalid, []);
  assert.deepEqual(result.converted, []);
});
