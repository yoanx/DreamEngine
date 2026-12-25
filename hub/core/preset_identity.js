// 使用随 Hub 发布的只读面板代码，不依赖用户是否安装过 CEP 扩展。
const path = require("node:path");
module.exports = process.versions.electron && !process.defaultApp
  ? require(path.join(process.resourcesPath, "panel/extension/js/preset_identity.js"))
  : require("../../cep/com.dreamengine.panel/js/preset_identity.js");
