# K6-16 · artifacts 对账接线对照表

基线：`gh/main@4f2b0a20`。对照对象：super-pinkie `ui/injections/laolao-artifacts.js` / `.css`（718 / 132 行）。按 watch.todo 05:1x 收窄范围，只做 checkpoint/artifacts。

| 注入里实际做的事                                                 | 纯函数                                   | cle-core 原状态                                                                                                            | 本单落点                                                                                 |
| ---------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 文件大小格式化（B / 一位 KB / 无小数 KB / 一位 MB）              | `formatArtifactSize`                     | `lib/agents/display.ts` 有 `formatBytes`，但阈值/小数规则与注入不同                                                        | `artifact-display.ts`，逐条复刻注入                                                      |
| 相对时间（今天 HH:MM / 本年 M月D日 / 跨年 Y/M/D）                | `formatArtifactWhen`                     | 无同名实现（原生用 `formatRelativeTimestamp`，语义不同）                                                                   | 同上                                                                                     |
| 种类标签全部/网页/图片/文档/幻灯片/表格/视频                     | `ARTIFACT_KIND_LABEL` / `ARTIFACT_KINDS` | 无（`tool-stream-display` 是工具种类，不是作品种类）                                                                       | 同上                                                                                     |
| 「在文件夹中显示 / 在访达中显示」                                | `artifactRevealLabel`                    | 无                                                                                                                         | 同上                                                                                     |
| 模式 → agent 映射（chat→main 等），回退会话 key 的 agent         | `artifactAgentFor`                       | `session-board-data.agentOf` 只解析 key，不含模式映射                                                                      | 同上                                                                                     |
| 作品库分页/筛选/搜索/跨模式状态机                                | 运行时                                   | `api/types.ts` 有 `ArtifactDownloadResult` / `SessionWorkspaceArtifactEntry`；`chat-session-workspace` 有 `onOpenArtifact` | `artifact-library-controller.ts`（kind/query/allModes/cursor，seq 防陈旧响应），5 个单测 |
| `pinkie.artifacts.list/read`、项目设置、快捷键表、作品库 DOM/CSS | 无（RPC/副作用）                         | cle-core 无这些 RPC（在碧琪 rich-runtime）                                                                                 | **不迁**：本单只迁纯函数 + 列表控制器，不接 UI，避免半迁双 UI                            |

## 约束

- 无新 window 全局；通过 `pinkie-engines.ts` 的 `artifact-display` 引擎项暴露给下游读取。
- 无 DOM 观察器、无 `IntersectionObserver`、无自动点击、无 `!important`。
- 后端 RPC 缺失时控制器 `error` 字段显示中文，不影响其它功能。
