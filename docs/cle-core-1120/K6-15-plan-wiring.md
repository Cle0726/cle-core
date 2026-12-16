# K6-15：计划（plan）接线对照表

基线：`gh/main@856dd341`。对照对象：super-pinkie `ui/injections/laolao-plan.js`（main，152 行）。

| 注入在页面上实际做的事                                                                                                                | cle-core 接线前                                                                       | 本单处理                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 从 `pinkie.plan.get` 拉计划（`window.__laolaoSidebar.gwRequest`），每个聊天窗格各管各的；会话切换清掉旧计划                           | 完全没有：`run-status-describe.ts` 只有 `plan_update` 的工具文案与类型，没有 RPC/状态 | `plan-controller.ts` 用 chat-pane 现有 gateway client 发 `pinkie.plan.get`，带 sessionKey 防串、单飞防重复、失败保留旧计划、dispose 清理；不经 `window.__laolaoSidebar` 新桥 |
| 把 plan 投影成卡片：标题/已完成数/进度条/三项状态标记/说明/完成收起、用户手动展开优先                                                 | 完全没有（无 `.pk-plan` 卡片/类型投影）                                               | 纯函数 `planCardView` + `planSignature` + `PLAN_STATUSES` 落地（`plan-helpers.ts`），供后续原生渲染复用                                                                      |
| 监听 `pinkie:gateway-event`，`chat final/error/aborted` 或 `plan_update` 工具事件后 180ms 刷新；`popstate`/`laolao:modechange` 也重挂 | 完全没有                                                                              | 纯函数 `isPlanGatewayEvent` 判定触发条件，controller 的 `handleGatewayEvent` 经 chat-pane 现有事件订阅调用，无新定时器/监听器                                                |
| DOM 渲染 `.pk-plan` 卡片 + `window.__pinkiePlan.refresh()` 桥                                                                         | 完全没有                                                                              | 本单不接：卡片 DOM/CSS 与视觉基线强相关，留待视觉切点；纯函数经 `window.Pinkie.enginesSync.plan` 暴露，跨模块读取契约保留                                                    |

## 兼容与约束

- 注入侧 `window.__pinkiePlan` / `window.Pinkie.plan` 若存在视为 legacy 接管，controller 全程 no-op；legacy 移除后自动生效。
- 跨模块暴露走 `window.Pinkie.enginesSync.plan`（第 13 个引擎），不加 `window.__*` 全局。
- 不自动点击、不加品牌字样/说明文字、不改 CSS、不碰截图基线；视觉与原注入一致。

> **2026-12-14 静态补记**：上表的“本单不接”指 [#82 · `2c55f6d4`](https://github.com/Cle0726/cle-core/commit/2c55f6d4cb9da4f130adfa7288d219e443350903) 当时没有加入卡片 DOM 和样式，不是说两者仍待迁移。
>
> [#482 · `4eebfdae`](https://github.com/Cle0726/cle-core/commit/4eebfdae1be46de97c561c93f93609297f4c5949) 加入 `plan-card-dom.ts`，[#596 · `8c26c712`](https://github.com/Cle0726/cle-core/commit/8c26c712184a7950b191ed459eda0267610c39ad) 加入 `metre-plan.css`。沿 [#625 · `0a372e9e`](https://github.com/Cle0726/cle-core/commit/0a372e9e2b6fd8bedac6801a7957ae43c38a0116) 的合并分支回溯，能分别找到这两笔合入：[前者 `78dddc7d`](https://github.com/Cle0726/cle-core/commit/78dddc7d84ae6dc95147114a36c7e1f41bb82704)、[后者 `cad08d2e`](https://github.com/Cle0726/cle-core/commit/cad08d2e7a6822a0ea2cb198583218ac75992e89)。
>
> 内核 `5f2814a2` 中，上述两个文件与 #625 合入时逐字节一致；导入它们的 [`chat-pane.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/chat-pane.ts#L127) 和 [`styles.css`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/styles.css#L58) 则只确认对应导入仍在，整文件均有变化。未运行卡片；静态导入不能证明刷新桥已迁、控件可用、视觉一致或旧注入可删。
