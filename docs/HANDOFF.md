# DreamEngine 交接文档

> 更新时间：2026-12-11  
> 当前版本：`0.3.5`  
> 当前提交：`637000ab`  
> 当前分支：`main`  
> 远端：`https://github.com/yoanx/DreamEngine.git`

## 1. 项目定位

DreamEngine 是面向 Windows / After Effects 的一体化工作面板，包含两个主要部分：

- **AE CEP 面板**：效果、预设、曲线、素材四个工作区。
- **DreamEngine Hub**：不依赖 AE 主进程的独立管理程序，负责预设管理、预览渲染、效果库、安装状态和设置。

当前主要验证环境：

- Windows 10 / 11
- After Effects 2021 / CEP 11
- Chromium 88 兼容性需要持续关注

更新版本 AE 尚未完成完整实机验收，不能把“理论兼容”写成“已验证兼容”。

## 2. 新对话首先必须知道的规则

1. **当前开发工作区**：`D:/workqwen/DreamEngine-public`。
2. `D:/workqwen/DreamEngine-1` 是历史来源，除非用户明确要求，否则不要修改。
3. 涉及代码、测试、提交、打包时优先在当前工作区完成。
4. 用户问“为什么 / 有没有方案”时，先回答和给方案，等用户确认后再改代码。
5. 用户明确说“开始改 / 采用方案 / 确认 / 提交 / 打包”时才执行对应动作。
6. 用户明确要求**不计算哈希**。除非再次明确要求，不要运行会计算 SHA-256 的验证脚本，也不要在报告里写哈希。
7. 不把本机用户名、用户目录、密钥、私有日志写进仓库。
8. Windows 下命令统一用 PowerShell，不要用 bash 语法执行 PowerShell 变量和管道。

## 3. 仓库结构

```text
cep/com.dreamengine.panel/     AE CEP 面板源码
  engine/                      ExtendScript，必须兼容 ES3
  js/                          面板渲染进程 JS
  css/                         面板样式
  CSXS/manifest.xml            面板版本和宿主声明

hub/                           Electron Hub
  main.js                      主进程、IPC、窗口
  preload.js                   IPC 白名单
  core/                        Hub 纯逻辑：预设、效果、路径、安装、预览包
  renderer/                    Hub UI
  test/                        Node 测试
  installer/                   安装相关 PowerShell
  build/                       构建暂存目录，生成物不入库
  dist/                        安装器输出目录，生成物不入库

tools/                         测试、构建、同步、渲染和探针工具
dist/                          随包预览、预设和 L1 资源
probes/                        原始探针脚本
probe-results/                 探针测试夹具
docs/releases/                 各版本发布说明
```

## 4. 当前用户数据与关键路径

用户数据主要位于：

```text
文档/DreamEngine/presets/                 用户 .ffx 预设库
文档/DreamEngine/backgrounds/             自定义预览背景
文档/DreamEngine/preset_categories.json   预设收藏和旧分类状态
文档/DreamEngineProbe/                    渲染状态、日志、索引
%APPDATA%/Adobe/CEP/extensions/com.dreamengine.panel/
```

Hub 的预览产物默认在扩展数据目录的 `data/previews`，也可以在 Hub 设置中切换统一预览根目录。效果和预设共用同一个预览根目录。

安装和升级必须保留用户预设、分类、收藏和已生成预览。卸载器才会清理这些用户数据。

## 5. 预设库当前模型

### 5.1 文件夹就是分类

预设根目录下的真实文件夹是分类来源：

- `转场/故障` 表示“转场”下的“故障”子分类。
- 分类显示名取最后一级文件夹名。
- 支持多层文件夹。
- **空文件夹也显示为分类**，数量为 0，并可作为移动目标。
- 根目录下的 `.ffx` 属于“未分类”。
- 同名预设放在不同文件夹中合法。
- 同一文件夹内重名文件自动变为 `name_1.ffx`、`name_2.ffx`。

### 5.2 外部 AE 预设

Hub 会索引当前所选 AE 的安装 Presets 和 User Presets，但不复制文件。

外部预设：

- 可以预览、收藏、勾选渲染、单独渲染。
- 不能从 DreamEngine 预设库删除。
- 不能移动到 DreamEngine 的用户分类。
- 在 Hub 和面板中按 AE 来源文件夹分组显示。

### 5.3 扫描与收藏清理

预设扫描发生在：

- Hub 启动
- AE 面板启动
- Hub 刷新按钮
- Hub 添加 / 导入预设后

扫描时会清理指向已不存在文件的失效收藏。

## 6. 预设包导入导出

核心文件：`hub/core/preset_package.js`

- 导出只包含已选中的本地预设。
- 保留预设所在的分类文件夹路径。
- 同时导出对应的预设渲染预览。
- 支持 WebP、静帧、帧序列和单图回退。
- 导入时同名文件自动加序号，不覆盖已有文件。
- 导入恢复分类文件夹和预览引用。
- 不处理外部 AE 预设的物理文件。

Hub 预设页的导入 / 导出按钮位于效果预览包按钮相同的位置。

## 7. Hub 预设多选与批量操作

Hub 预设页支持：

- 单击卡片切换选中状态。
- 复选框仍可用。
- 右键已选中的卡片打开批量菜单。
- 批量收藏 / 取消收藏。
- 批量预览渲染。
- 批量删除本地预设。
- 批量移动到分类 / 未分类。
- 右键未选中卡片会先清空旧选择，只选中当前项。

批量删除和分类只处理本地预设；外部 AE 预设会跳过或提示不可操作。

## 8. AE 面板预设交互

当前实现要点：

- 预设卡片双击应用。
- 右下角 `+` 按钮应用。
- 加号使用左键 `pointerdown` 触发，不依赖 `click`，避免鼠标松开时 click 被取消。
- 卡片公共规则已移除 `transform-style: preserve-3d`，保留倾斜视觉，但避免 3D 子元素命中测试不稳定。
- 加号、收藏、分类按钮上不再继续更新卡片倾斜。
- 右键本地预设菜单提供：
  - 应用预设
  - 移动到分类
  - 未分类
  - 各分类

不要重新引入以下组合而不做实测：

- 3D 子上下文 + 小尺寸点击按钮
- 依赖 `click` 完成加号应用
- 在按钮上继续更新卡片 transform

## 9. Hub / 面板架构要点

### Hub 主进程

`hub/main.js` 负责：

- Electron 窗口
- IPC 注册
- 预设 / 效果 / 分类 / 预览包接口
- 选择 AE 路径
- 安装状态
- 更新检查

`hub/preload.js` 是渲染进程访问主进程能力的白名单。新增 IPC 时必须同时改：

1. `hub/main.js`
2. `hub/preload.js`
3. `hub/renderer/app.js`
4. 对应测试

### Hub 纯逻辑

主要模块：

- `core/presets.js`：预设扫描、分类文件夹、移动、删除、重命名
- `core/preset_categories.js`：收藏和旧分类状态
- `core/preset_package.js`：预设包导入导出
- `core/effects.js`：效果库合并与查询
- `core/effect_preview_builder.js`：效果预览构建
- `core/preview_package.js`：效果预览包
- `core/preview_paths.js`：预览根目录与迁移
- `core/install.js`：面板安装状态
- `core/ui_prefs.js`：共享语言 / AE 路径偏好

### AE 面板

`cep/com.dreamengine.panel/js/library.js` 是面板主 UI 和交互入口，体量较大。修改预设、效果、素材交互前先读完整相关事件链。

`cep/com.dreamengine.panel/engine/*.jsx` 是 ExtendScript，必须遵守 ES3：

- 不用箭头函数
- 不用 `let/const`
- 不用 ES5 数组方法而不确认接收者类型
- 不依赖浏览器 DOM API

修改 ExtendScript 后必须运行 `node tools/es3check.mjs`。

## 10. 开发与验证命令

### Hub 单元测试

```powershell
npm test --prefix hub
```

### Hub 项目级检查

```powershell
node tools/test-hub.mjs
```

### 预设检查

```powershell
node tools/test-presets.mjs
```

### ExtendScript ES3 检查

```powershell
node tools/es3check.mjs
```

当前已知基线：0 个 ERROR，约 114 个历史 WARN。WARN 不能直接当成新错误，但新增 WARN 要人工确认。

### 同步本机 CEP 面板

```powershell
node tools/sync_panel.mjs
```

同步只覆盖面板代码，不动 `data/` 用户预览和索引。同步后需要关闭并重新打开 AE 面板。

## 11. 安装包构建

在 Hub 目录执行：

```powershell
Set-Location hub
npm run dist
```

输出：

```text
hub/dist/DreamEngine-Hub-Setup-<version>.exe
```

构建缓存默认在：

```text
%LOCALAPPDATA%/DreamEngine/build-cache
```

安装器未配置签名，因此通常为 `NotSigned`，Windows SmartScreen 可能提示未知发布者。

### 不要随意运行 `test-hub-package.mjs`

`node tools/test-hub-package.mjs` 会执行安装脚本契约测试。安装脚本在检测到 AE 脚本权限已开启且 AE 未运行时，可能调用 `generate_plugin_effects.ps1 -CatalogOnly`，从而启动 AE 扫描分类。

如果用户不想看到 AE 弹窗，优先使用：

- 7-Zip 完整性检查
- 安装包内关键文件检查
- 签名状态检查

不要为了验证安装包而反复运行会启动 AE 的测试。

### 不要运行会计算哈希的脚本

`tools/test-hub-release.mjs` 会计算 SHA-256。用户没有明确要求时不要运行，也不要在报告中输出哈希。

## 12. 发布流程

当前 GitHub 账号已通过 `gh` 登录，发布前先确认：

```powershell
gh auth status
git status --short --branch
```

标准流程：

```powershell
git push origin main

git tag -a vX.Y.Z -m "DreamEngine vX.Y.Z"
git push origin vX.Y.Z

gh release create vX.Y.Z `
  "hub/dist/DreamEngine-Hub-Setup-X.Y.Z.exe" `
  --repo yoanx/DreamEngine `
  --title "DreamEngine vX.Y.Z" `
  --notes-file "docs/releases/vX.Y.Z.md" `
  --verify-tag
```

发布后核对：

- 远端 `main`、本地 `HEAD`、标签指向一致
- Release 不是草稿、不是预发布
- 安装包 asset 状态为 `uploaded`
- Release 页面可打开
- 安装包下载 URL 返回 200

## 13. 当前发布状态

- 版本：`0.3.5`
- 标签：`v0.3.5`
- 提交：`637000ab`
- Release：`https://github.com/yoanx/DreamEngine/releases/tag/v0.3.5`
- 安装包：`DreamEngine-Hub-Setup-0.3.5.exe`
- 安装包大小：418,480,147 字节
- 签名：`NotSigned`

## 14. 已知风险和注意事项

### 14.1 README 可能滞后

README 包含较多产品说明，但代码行为以当前源码和测试为准。修改曲线、预设、素材逻辑前先检查实际 UI 和测试，不要只按 README 推断。

### 14.2 AE 面板旧内核兼容

AE 2021 / CEP 11 是重点兼容目标。避免依赖：

- 过新的 CSS 选择器
- 不安全的 3D 子元素命中测试
- 未确认的 ES5 / ES6 ExtendScript 语法
- 只在新版 Chromium 可用的 API

### 14.3 安装器会做 AE 权限检测

安装器会读取 AE 脚本权限配置。权限开启且 AE 关闭时，可能自动执行效果分类扫描。这个行为会启动 AE，这是正常的安装流程，但测试时要意识到。

### 14.4 外部预设只读

不要把外部 AE 预设的路径传给本地预设删除、重命名、移动分类接口。相关逻辑必须继续区分 `external === true`。

### 14.5 生成物不入库

以下目录不要提交：

- `hub/dist/`
- `hub/build/release/`
- 安装器、blockmap、临时日志和探针输出

## 15. 新对话建议开场

新对话可以直接使用这段：

> 请先阅读 `AGENTS.md` 和 `docs/HANDOFF.md`。当前项目是 DreamEngine，工作区为 `D:/workqwen/DreamEngine-public`，当前版本 0.3.5。先只做只读检查，不要修改代码；涉及方案时先回答并给方案，等我确认后再实施。不要修改 `D:/workqwen/DreamEngine-1`，不要计算哈希，不要把本机用户目录、密钥或私有日志写进仓库。

## 16. 交接完成标准

新对话开始工作时，应能回答：

- 当前版本和最新提交是什么？
- 改动应该落在哪个工作区？
- 预设分类的真实来源是什么？
- 空文件夹是否显示？
- 预设包导入导出在哪里实现？
- AE 面板加号为什么使用 `pointerdown`？
- 哪些测试必须跑？
- 哪些测试会启动 AE？
- 发布安装包时哪些产物不能入库？
- 用户要求不计算哈希的边界是什么？

如果这些问题都能从本文件和当前仓库中确认，交接完成。
## 17. 当前工作区未发布改动（2026-12-11）

当前工作区在 `0.3.5` 基础上包含下一功能版本改动，尚未提交或发布：

- Hub 预设右键菜单支持上传自定义预览：MP4、PNG 序列 ZIP、单张图片。
- MP4 由 Hub 内置 `ffmpeg-static` 转换；PNG 序列由用户选择 FPS。
- 自定义预览元数据位于 `文档/DreamEngine/preset_custom_previews.json`，预览文件位于统一预览根目录的 `presets/custom/`。
- 预设包导入导出会保留自定义预览；切换预览根目录会迁移自定义预览文件和元数据。
- AE 面板效果和预设左侧栏增加“最近使用”，最多 20 条，只记录成功添加/应用。
- Hub 与 AE 面板搜索支持中文、英文、全拼、拼音首字母、子序列和单次错别字容错。
- 搜索核心位于 `shared/search_core.js`，由 `tools/sync_search_assets.mjs` 同步到 Hub 和 CEP 面板。
- AE 2026 实机环境已确认：`26.5.4`，CEPHtmlEngine `12.2.0`；现有清单和 `CSXS.12` 注册表覆盖可正常工作。
- AE 2026 的 Output Module 模板列表中没有 `PNG Sequence` / `PNG 序列`，但已验证 AE 2023 模板可在 AE 2026 中打开并渲染 PNG 序列；实测成功输出 24 张 PNG 帧。当前策略使用 AE 2023 模板回退，不再生成专用 AE 2026 模板。
- 当前环境 Electron 二进制缺失，`npm run selftest --prefix hub` 暂时无法运行；核心 Node 测试、Hub 核心测试和 CEP 静态测试可运行。