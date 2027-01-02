# C.le. 内核仓库（`cle-core`）开发规矩

## 1. 这个仓库是什么

- 本仓库（`Cle0726/cle-core`）是**超级碧琪（Super Pinkie）的专属内核 C.le. 源码仓库**，基于 OpenClaw `v2026.7.1-2`（MIT 许可证，提交 `0790d9f593ad30c940ed93b5872a8cf6d6f3cf8c`）接管维护。
- 仓库的**第一个提交**（`888937492cd17328ab5b7adc5af12dd2ebac3554`，标签 `upstream/v2026.7.1-2`）是上游 `v2026.7.1-2` 源码原样，任何时候都不得改写该基准提交或修改 `LICENSE` 原文。
- 本仓库按 `cle-core-v2026.7.1-2-c.<序号>` 在 GitHub Releases 发布与 npm 包结构一致的编译产物 tarball（附 `.sha256`），供超级碧琪仓库（`Cle0726/super-pinkie`）通过 `core-manifest.json` 引用打包。

## 2. 怎么编译与打包

- 环境要求：Node.js `>=24.15.0 <25`（推荐 `24.16.0`），包管理器固定为 `pnpm@11.2.2`（通过 Corepack 启用）。
- 安装依赖：
  ```bash
  pnpm install --frozen-lockfile
  ```
- 编译全部产物（含 SDK 声明、运行时与 Control UI 前端资源）：
  ```bash
  node scripts/build-cle-core.mjs
  ```
  要发布的包不能直接用 `pnpm build` 编译：版本号和提交号会嵌进界面分块，决定文件名，编错了碧琪的补丁和界面文件会对不上。
- 生成与官方 npm 包结构一致的发布包（写入 `dist/postinstall-inventory.json`、运行产物冒烟检查并输出 `cle-core-v2026.7.1-2-c.<序号>.tgz` 与 `.sha256`）：
  ```bash
  node --import tsx scripts/pack-cle-core.mjs --version v2026.7.1-2-c.<序号>
  ```

## 3. 怎么测试

- 构建产物冒烟测试（每次 `pnpm build` 后必跑）：
  ```bash
  node scripts/test-built-bundled-channel-entry-smoke.mjs
  node scripts/test-built-plugin-singleton.mjs
  node scripts/test-built-status-message-runtime.mjs
  ```
- 平台与按文件回归测试：
  - Windows CI 基线测试：`pnpm test:windows:ci`
  - macOS CI 基线测试：`pnpm test:macos:ci`
  - 指定测试文件：`node scripts/test-projects.mjs <测试文件路径>`
- 与超级碧琪联调：K2 起每次发布新内核包，都必须在超级碧琪仓库通过 `PINKIE_CORE=cle` 的全量门禁、M0 棘轮测试、M5 截图基线和注入逐字对比。

## 4. 铁律：不改内部技术名字、一个改动一个提交并配测试

1. **绝不改内部技术名字**：`openclaw` 包内部名（`package.json` 的 `"name": "openclaw"`、CLI 入口 `openclaw.mjs`）、`~/.openclaw` 用户数据目录、`openclaw.json` 配置文件名、环境变量名，以及超级碧琪插件依赖的 `api.on` / `registerGatewayMethod` / `registerTool` 等接口**一律不改**。只有对用户可见的界面显示名字在 K4 改为 `C.le.`。
2. **一个改动一个提交并配测试**：
   - 从超级碧琪 `patch/` 搬入补丁（K3）或从上游挑选安全修复（`UPSTREAM.md`）时，**每次只搬一个补丁 / 一个修复，单独一个提交，并配一个能验证该行为的自动化测试**。
   - 严禁不配测试或把多个补丁混在同一个提交里。
3. **界面是红线**：除 K4 经用户批准的文字替换外，任何内核或 Control UI 改动都不得改变超级碧琪现有的界面外观（截图差异不超过 0.1%）。
4. **保持与超级碧琪同步**：超级碧琪主线为用户更新了补丁时，必须在 `SYNC.md` 登记待办并同步搬入本仓库；每版内核附带 `pinkie-patches.json` 记录已内置补丁名及对应补丁文件的 `sha256`。

## 5. 补丁对照表与计划文档在哪里

- **补丁对照表**：`docs/cle-core-1120/PATCH-MAP.md`（列出了超级碧琪全部 35 个补丁对应的本仓库源码位置、函数与迁移难度）。
- **接管计划与验收标准**：`docs/cle-core-1120/PLAN.md`、`docs/cle-core-1120/ACCEPTANCE.md`（本仓库 `docs/cle-core-1120/` 为副本，以超级碧琪仓库 `briefs/cle-core-1120/` 为准）。
- **上游同步表**：根目录 `UPSTREAM.md`。
- **碧琪补丁同步待办表**：根目录 `SYNC.md`。

## 6. 不许变卡（动界面之前先看）

碧琪卡过一次，修了十几轮。卡主要不是因为效果多，是电脑反复干没用的活。写之前对照这八条，原因和改法见碧琪仓库的 [`docs/NO-LAG.md`](https://github.com/Cle0726/super-pinkie/blob/main/docs/NO-LAG.md)：

1. 出字、多一步命令时，只动正在变的那一块；写完的内容不再重读、重画。列表用 `repeat` 加工具调用编号认行，不用第几个。
2. 样式只圈自己那一块：不写 `html:has()`、不带范围的 `:has()` 和 `::highlight`；常变的状态不往 `html` / `body` 上写。
3. 出字、滚动、逐帧里不读页面尺寸；用 `ResizeObserver` 给的，存起来。
4. 监听只用共用的 `window.Pinkie.domWatch.watch`，范围写最窄；值没变就不写。
5. 动画看不见就停、做完就停；装饰动画每秒 12 到 20 次，CSS 无限动画用 `steps()`。
6. 用到才加载，同一份数据只要一次，有事件就不轮询。
7. 后台进程用到才启动，没活了自己退；启动时先让窗口出来。
8. 长对话先画看得见的，往上翻再补。

做完自测：推送前先 `pnpm ui:build`，再到碧琪仓库的最新主线里跑 `node tools/perf/lag-check.mjs --core <本仓库目录>`，结果贴进 PR。没过就改代码，不放宽上限；要放宽或要砍效果，先问用户。
