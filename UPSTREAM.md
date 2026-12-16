# C.le. 内核 · 上游分叉基准与许可归属记录（UPSTREAM）

## 一、上游分叉基准信息

| 项目                   | 值                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 上游仓库               | `https://github.com/openclaw/openclaw`                                                                                                                       |
| 许可证                 | MIT（`Copyright (c) 2026 OpenClaw Foundation`，原样保留于 `LICENSE`，sha256 `73571b25326281d369087f469842c02444fe39faaecebda4d82ed21ff3a1c29d`）             |
| 第三方源码声明         | `THIRD_PARTY_NOTICES.md`（Pi / pi-mono，MIT，`Copyright (c) 2025 Mario Zechner`，sha256 `c84200f7a9bb8b3abc8563520433316716a9eb83915cfe7c3063d5e6fce5e7ca`） |
| 接管基准版本（Tag）    | `v2026.7.1-2`（附注 Tag 对象 `be8b8a9e8838f832e4fa47cde8bea0a33aec71ba`）                                                                                    |
| 接管基准提交（Commit） | `0790d9f593ad30c940ed93b5872a8cf6d6f3cf8c`                                                                                                                   |
| 接管基准目录树（Tree） | `f855f357444931631be29141026876741ebc7dbd`                                                                                                                   |
| 本仓库首个原样提交     | `888937492cd17328ab5b7adc5af12dd2ebac3554`（标签 `upstream/v2026.7.1-2`，与上游 `v2026.7.1-2` 逐文件一致）                                                   |

核对命令：

```bash
git diff --stat upstream/v2026.7.1-2 888937492cd17328ab5b7adc5af12dd2ebac3554
git diff upstream/v2026.7.1-2 HEAD -- LICENSE THIRD_PARTY_NOTICES.md
```

## 二、维护口径与上游策略（对应计划 §7.2，2026-11-24 生效）

1. **独立自维护，停止跟踪上游**：2026-11-24 用户确定由本团队自行维护 C.le. 内核（不再定期巡检上游 Releases，不再挑上游功能更新，也不再持续维护上游挑选表）。本文件作为分叉基准与归属历史档案保留。
2. **安全漏洞按需自修**：仅当上游公开的安全漏洞确实影响超级碧琪用到的模块（Gateway、Control UI、对话运行时、模型传输、MCP、技能、会话、媒体与网络策略）时，对照成因在本仓库独立修复、配回归测试，并按正常 C.le. 版本线发布。
3. **独立版本线与内部技术名不变**：本仓库自 `v2027.1.1` 起从过渡版本号 `cle-core-v2026.7.1-2-c.<序号>` 毕业为独立版本线 `cle-core-v<主>.<次>.<修>`（由 `scripts/lib/cle-build-identity.mjs` 声明当前主版本）；npm 包内部技术名 `openclaw`、入口 `openclaw.mjs`、`~/.openclaw` 数据目录及 `OPENCLAW_*` 环境变量保持不变（C5★）。

## 三、分叉基准与版本演进历史表（已封存）

> 自 2026-11-24 起不再持续维护上游功能挑选表；下表仅留存分叉基准与独立版本线演进节点。

| 日期       | 基准 / 节点      | 上游提交 / 依据                            | 内容简述                                                                                                                                                 | 本仓库提交 / 发布版本                                                                                          |
| ---------- | ---------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 2026-11-21 | `v2026.7.1-2`    | `0790d9f593ad30c940ed93b5872a8cf6d6f3cf8c` | 接管基准版本原样导入（实测超级碧琪 v2.5.51 Mac 与 Windows 正式包均使用此版本）                                                                           | `888937492cd17328ab5b7adc5af12dd2ebac3554`（`upstream/v2026.7.1-2`）/ `cle-core-v2026.7.1-2-c.1`（`b1840d3e`） |
| 2026-11-23 | K2 等价基线      | 同上（无上游功能挑入）                     | 生成与 npm 官方包结构等价的自编译 tarball，作为 K2 等价与 K3 迁移前分叉基线                                                                              | `371890222bef790cafb72b0c92a226370f99591c` / `cle-core-v2026.7.1-2-c.3`                                        |
| 2026-11-24 | 策略变更         | 用户 11-24 决定（`PLAN.md` §7.2）          | 改为完全自维护，停止跟踪上游更新，`UPSTREAM.md` 封存为分叉历史与归属记录                                                                                 | （政策生效，不单独发包）                                                                                       |
| 2026-12-02 | K3 / K4 收口     | —                                          | 34 条运行时/界面补丁全部迁入源码、待同步清零（`SYNC.md`），Control UI 用户可见品牌统一为 `C.le.`                                                         | `40953859`（`cle-core-v2026.7.1-2-c.4`）/ `5d2115a0`（`cle-core-v2026.7.1-2-c.5`）                             |
| 2026-12-03 | `v2027.1.1` 毕业 | —                                          | K6 控制面板纯引擎与 K8 线程事件/外部智能体桥接落仓后，毕业至独立版本线 `2027.1.1`（保留 `name: "openclaw"`、`LICENSE` 与 `THIRD_PARTY_NOTICES.md` 原文） | `3c920401`（`c.6`）→ `60b84393`（升版）→ `2ad29481`（`cle-core-v2027.1.1`）                                    |

## 四、许可证与分发包归属说明（`v2027.1.1` / K4）

1. **源码仓许可文件不可篡改**：根目录 `LICENSE`（1170 B，保留 `Copyright (c) 2026 OpenClaw Foundation` 与 MIT 全文）和 `THIRD_PARTY_NOTICES.md`（1575 B，保留 Pi / pi-mono MIT 全文与 `Copyright (c) 2025 Mario Zechner`）必须与 `upstream/v2026.7.1-2` 保持逐字节一致；根目录 `NOTICE`（245 B）保留 OpenClaw MIT 归属说明。
2. **发包随带许可原文**：`package.json` 的 `"files"` 字段显式包含 `"LICENSE"` 与 `"THIRD_PARTY_NOTICES.md"`（受 `test/package-manager-config.test.ts` 断言保护），确保 `scripts/pack-cle-core.mjs` 产出的 `cle-core-v*.tgz`（含 `cle-core-v2027.1.1.tgz`）均完整携带 `package/LICENSE` 与 `package/THIRD_PARTY_NOTICES.md`。
3. **与超级碧琪分发包的合规分工**：超级碧琪自 PR `#822`（2026-12-03）起按用户要求移除设置关于页「第三方许可」弹窗（界面只显示纯 `C.le.` 品牌），OpenClaw 的 MIT 版权与许可文本保留义务在**分发包层**履行（macOS `.app` 内 `runtime/openclaw/{LICENSE,THIRD_PARTY_NOTICES.md}`、`runtime/licenses/OpenClaw-LICENSE`、`runtime/THIRD_PARTY_NOTICES.md`；Windows 便携包内 `_internal/runtime/node_modules/openclaw/{LICENSE,THIRD_PARTY_NOTICES.md}` 与 `_internal/runtime/THIRD_PARTY_NOTICES.md`）。因此本仓库发布包不得剥离 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`。
4. **K8 模块净室说明**：本仓库 `src/gateway/thread-events.ts` 等 K8 后端模块为独立净室实现，未拷贝第三方 t3code 或 OpenMausBot 源码。
5. **发布包实测（2026-12-07）**：`cle-core-v2027.1.1.tgz`（sha256 `d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b`）解开后 `package/LICENSE`（1170 B，`73571b25…`）与 `package/THIRD_PARTY_NOTICES.md`（1575 B，`c84200f7…`）均在，与源码仓逐字节一致。根目录 `NOTICE` 不在 `"files"` 内、不进 tarball：MIT 只要求随副本保留版权声明与许可全文，这由 `LICENSE` 满足，属有意如此，不是遗漏。

## 五、外部兼容层版本记录（K7-3 评估结论）

| 组件                     | 评估基线版本                                                                                        | 现状与说明                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DeepSeek Harness (`dsh`) | `dsh-v0.2.2-rc.5`（`deepseek-ai/deepseek-harness` 提交 `9c2670d3bce5275e0d1610272958121af87787bb`） | 2026-11-27 K7-3 评估（见超级碧琪 `briefs/cle-core-1120/DSH-COMPAT.md`）：前 10 个依赖 dsh 的 Cordis 插件中仅 **0 / 10** 符合工具类兼容层门槛（需 ≥ 6 / 10），**12-03 用户拍板后仍决定建**：`packages/dsh-compat` 已随 cle-core #129 合入 main（内嵌 Cordis，只开放工具类插件，固定对接本行版本号）；超级碧琪侧另外落地了不依赖 dsh-compat 的 K7-1 GitHub `SKILL.md` 安装与 K7-2 MCP 识别。 |
