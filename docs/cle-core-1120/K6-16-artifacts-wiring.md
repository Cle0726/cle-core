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

> **2026-12-14 静态补记**：上文“不接 UI”限定的是 [#127 · `323a7cb7`](https://github.com/Cle0726/cle-core/commit/323a7cb7a88f69d85e0717f38c520d0c7863b885)。[#602](https://github.com/Cle0726/cle-core/pull/602) 已关闭，未直接合并。[原协调记录](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7538113311) 指定的旧头 [`305a4121`](https://github.com/Cle0726/cle-core/commit/305a4121fb7b52692e170f2882181b57cc1d32ea) 是 [`9031ed38`](https://github.com/Cle0726/cle-core/commit/9031ed389f5cbba5d0566277922b176b7aca25bd) 的第二父提交，随 [#753 · `3e250517`](https://github.com/Cle0726/cle-core/commit/3e250517a59d30be1d01d715950cee02f00142cf) 进入主线。
>
> 核对内核 `5f2814a2` 时看 [`ui/src/boot/890-artifacts.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/890-artifacts.ts#L1-L5) 和 [`ui/src/styles/boot/160-chat-artifacts.css`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/styles/boot/160-chat-artifacts.css#L1)，后者引入 `ui/src/styles/chat/artifacts.css`。这三处与 #753 合入时分别一致。
>
> 不要按 #602 末头 `e2dbb89c` 的两条 720 路径查主线：[`720-artifacts.css`](https://github.com/Cle0726/cle-core/blob/e2dbb89c8025199a40459597ef920cf007d0153c/ui/src/styles/boot/720-artifacts.css) 与上述 `chat/artifacts.css` 内容相同，但 [`720-artifacts.ts`](https://github.com/Cle0726/cle-core/blob/e2dbb89c8025199a40459597ef920cf007d0153c/ui/src/boot/720-artifacts.ts) 与 890 入口内容不同。仅核静态来源，未运行或验收界面，不据此判定旧注入可删。
