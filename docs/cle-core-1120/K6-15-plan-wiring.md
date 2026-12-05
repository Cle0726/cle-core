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
