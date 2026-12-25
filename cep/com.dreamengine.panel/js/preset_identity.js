// Hub 和 CEP 共用。键只用于引用预览，应用预设始终用宿主的原始 .ffx 路径。
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined") root.AEV_PresetIdentity = api;
})(this, function () {
  "use strict";

  var aliases = Object.create(null);
  function normalize(value) {
    return String(value || "").replace(/\\/g, "/").toLowerCase();
  }

  // 仅登记已知的目录迁移和译名变化。不能用裸文件名匹配不同分类。
  function moved(folder, names) {
    names.forEach(function (name) {
      aliases[normalize("Legacy/" + name + ".ffx")] = normalize(folder + "/" + name + ".ffx");
    });
  }
  function renamed(folder, pairs) {
    pairs.forEach(function (pair) {
      aliases[normalize(folder + "/" + pair[0] + ".ffx")] = normalize(folder + "/" + pair[1] + ".ffx");
    });
  }

  moved("text/3d text", ["3D 线性放大", "3D 绕圆旋转"]);
  moved("image - creative", ["下方三分之一 - 汲取蒙版 NTSC", "下方三分之一 - 汲取蒙版 PAL", "下方三分之一保持 - 变暗", "下方三分之一保持 - 饱和", "左侧三分之一 - 汲取蒙版 NTSC", "左侧三分之一 - 汲取蒙版 PAL", "插入视频 - 加框", "插入视频 - 撕边"]);
  moved("transform", ["分离 XYZ 位置"]);
  moved("text/multi-line", ["前 - 后", "前面 - 后面", "多行翻转", "引入", "引出 - 引入", "缩短 - 展开"]);
  moved("text/lights and optical", ["剪影", "声纳", "文字闪烁", "旋转闪烁", "波动", "浮现", "脉冲曝光", "蓝色闪光", "阴影"]);
  moved("text/fill and stroke", ["发光"]);
  moved("text/curves and spins", ["呼吸运动记录器", "风车"]);
  moved("text/miscellaneous", ["扭曲丝带 2", "扭曲丝带"]);
  moved("sound effects", ["拨号音 - 美国"]);
  moved("synthetics", ["数字化", "闪电 - 垂直", "闪电 - 水平", "飘渺"]);
  moved("transitions - dissolves", ["方框 - 同轴 NTSC", "方框 - 同轴 PAL", "方框 - 描边 NTSC", "方框 - 描边 PAL", "方框 - 随机 1 NTSC", "方框 - 随机 1 PAL", "方框 - 随机 2 NTSC", "方框 - 随机 2 PAL", "方框 - 随机 3 NTSC", "方框 - 随机 3 PAL", "椭圆 - 随机 1 NTSC", "椭圆 - 随机 1 PAL", "椭圆 - 随机 2 NTSC", "椭圆 - 随机 2 PAL", "椭圆形 - 同轴 NTSC", "椭圆形 - 同轴 PAL"]);
  moved("text/paths", ["星形漫步", "有机物", "欢欣", "狂乱", "纸夹", "蜈蚣"]);
  // 此 Legacy 文件与旧版文字「曝光度」字节相同，并非同名的图像特效。
  aliases["legacy/浮雕状多次曝光.ffx"] = "text/lights and optical/曝光度.ffx";
  moved("text/graphical", ["白色装饰", "绿点", "闪烁条"]);
  moved("image - utilities", ["降低 DV 色块阻塞量"]);
  moved("text/organic", ["随机缩小入屏"]);
  moved("transitions - movement", ["飞动嵌入"]);

  renamed("Text/3D Text", [
    ["3D 从相机后面飞入", "3D 从摄像机后下飞"],
    ["3D 分解位置进入", "3D 位置解析"],
    ["3D 回落推挤并模糊进入", "3D 回落混杂和模糊"],
    ["3D 回落缩放并歪曲进入", "3D 回落缩放和倾斜"],
    ["3D 基本位置从 Z 轴方向落入", "3D 基本位置 Z 层叠"],
    ["3D 基本位置从 Z 轴方向输入", "3D 基本位置 Z 打字"],
    ["3D 基本沿 X 轴旋转落入", "3D 基础旋转 X 层叠"],
    ["3D 基本沿 Y 轴旋转落入", "3D 基础旋转 Y 层叠"],
    ["3D 扭曲和彩色字符", "3D 字符扭曲和着色"],
    ["3D 按路径摆动进入", "3D 在路径上回摆"],
    ["3D 螺旋下降并展开", "3D 向下盘旋和展开"],
    ["3D 逐词翻滚进入", "3D 下雨词和颜色"],
    ["3D 逐词随机滚入", "3D 词前滚"],
    ["3D 随机带尖刺翻滚进入", "3D 随机固定翻滚"],
    ["3D 随机飞入并沿 Y 轴旋转", "3D 随机下飞和旋转 Y"],
    ["3D 飞入并展开", "3D 下飞和展开"]
  ]);
  renamed("Text/Animate In", [
    ["中心螺旋进入", "中央螺旋"],
    ["随机淡入", "随机淡化上升"]
  ]);
  renamed("Text/Blurs", [
    ["子弹头列车式进入", "子弹头列车"],
    ["消散退出", "蒸发"],
    ["运输机式进入", "运输车"],
    ["逐词模糊进入", "按单词模糊"],
    ["雾式进入", "多雾"]
  ]);
  renamed("Text/Curves and Spins", [
    ["俯冲进入", "俯冲入"],
    ["套索式滚入", "套索翻滚"],
    ["套索式进入", "套索"],
    ["尘卷风式退出", "尘暴"],
    ["径向闪耀进入", "径向闪光"],
    ["快速旋转进入", "高速旋转"],
    ["翻滚进入", "翻筋斗"],
    ["花朵绽放式进入", "花开"],
    ["茶叶式漂入", "茶叶"],
    ["螺旋退出", "螺旋出"],
    ["轮辋式进入", "轮圈"]
  ]);
  renamed("Text/Expressions", [
    ["词表循环显示", "无意义文字"],
    ["词表突出显示", "字典"]
  ]);
  renamed("Text/Fill and Stroke", [
    ["冷色调转变", "蓝色脉冲"],
    ["循环填充色调", "旋转色相"]
  ]);
  renamed("Text/Mechanical", [
    ["插入文本式进入", "插入文字"],
    ["机械式进入", "机械"],
    ["电磁铁式进入", "电磁铁"],
    ["直升机式进入", "直升机"],
    ["算法进入", "算法"],
    ["运动学进入", "运动学"],
    ["随下划线进入", "底线"],
    ["齿条和小齿轮", "机架和齿轮"]
  ]);
  renamed("Text/Miscellaneous", [
    ["从消失点进入", "消失点"],
    ["吹走式退出", "吹走"],
    ["手枪射击式进入", "六发式左轮枪射击"],
    ["摆锤式进入", "钟摆"],
    ["无序进入", "混乱"],
    ["溜入", "滑入滑出"],
    ["滑跳进入", "滑动回弹"],
    ["滚动弹跳进入", "滚动回弹"],
    ["爆炸式退出", "爆炸"],
    ["行波动进入", "蠕动线"],
    ["超级英雄式进入", "超级英雄"],
    ["飞碟靶发射式退出", "陶土飞靶"]
  ]);
  renamed("Text/Multi-Line", [
    ["交替堆叠进入", "左右堆积"],
    ["加密式进入", "加密"],
    ["发牌式进入", "经销商"],
    ["喷射气流式进入", "喷气流"],
    ["数据流式进入", "数据流"],
    ["文词处理器式进入", "文字处理器"],
    ["气动式进入", "气压"],
    ["流式进入", "电流"]
  ]);
  renamed("Text/Organic", [
    ["发芽式进入", "秧苗"],
    ["口香糖式进入", "口香糖"],
    ["大刀阔斧式进入", "切片与骰子"],
    ["拉布拉多犬式闯入", "拉布拉多"],
    ["摆动进入", "摇摆"],
    ["攀爬式进入", "攀登者"],
    ["昆虫式跳入", "昆虫"],
    ["沿对角线弹入", "对角线回弹"],
    ["波纹式进入", "波纹"],
    ["蜂鸟式飞入", "蜂鸟"],
    ["马蝇式飞入", "牛虻"]
  ]);
  renamed("Text/Paths", [
    ["循环进入和退出", "循环开与关"],
    ["电路板式退出", "电路板"],
    ["长螺旋式退出", "长螺旋"]
  ]);
  renamed("Text/Rotation", [
    ["每个字符都旋转", "字符旋转"]
  ]);
  renamed("Text/Scale", [
    ["放大进入", "放大"],
    ["缩小退出", "缩小"],
    ["逐词放大进入", "逐字放大"],
    ["逐词缩小退出", "逐字缩小"],
    ["随机放大进入", "大比例缩放"]
  ]);
  renamed("Image - Utilities", [
    ["色阶 - 视频至电脑", "色阶 - 视频到计算机"]
  ]);
  renamed("Transitions - Movement", [
    ["拉伸和滑动", "伸缩和滑动"],
    ["拉伸和模糊", "伸缩和模糊"]
  ]);
  renamed("Shapes/Elements", [
    ["二维文本框（形状）", "二维文本框"]
  ]);

  function key(item) {
    if (!item || (item.sourceKind && item.sourceKind !== "install")) return "";
    var file = normalize(item.path);
    var match = file.match(/\/support files\/presets\/(.+\.ffx)$/);
    var relative = normalize(item.previewKey) || (match ? match[1] : "");
    if (!relative && item.sourceKind === "install") {
      var folder = normalize(item.folderPath);
      relative = (folder ? folder + "/" : "") + file.split("/").pop();
    }
    if (!relative || !/\.ffx$/.test(relative) || /(^\/|:|(^|\/)\.\.?\/)/.test(relative)) return "";
    return aliases[relative] || relative;
  }

  function add(index, item) {
    var id = key(item);
    if (!id) return;
    var prior = index[id];
    // 本地重新生成的共享预览优先于随包快照，文字预览保留已修正的舞台。
    if (prior && prior.previewKey && !item.previewKey && !item.custom) return;
    if (prior && prior.background === "text" && item.background && item.background !== "text") return;
    index[id] = item;
  }

  function lookup(index, item, exact) {
    // 升级前可能已存在多个旧路径。所有宿主都选择合并后的同一条记录。
    return index[key(item)] || exact;
  }

  return { key: key, add: add, lookup: lookup };
});
