# K6-15：进度条（public-progress）接线对照表

基线：`gh/main@856dd341`（含 K6-11c/#65、K6-12c/#62）。对照对象：super-pinkie `ui/injections/laolao-progress.js`（main，37 行）。

| 注入在页面上实际做的事                                                                                              | cle-core 接线前                                                                       | 本单处理                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 一次性把设置从「显示原生推理」改成 v3「隐藏推理、保留公开工具/评论」，localStorage 旗标 `laolao:public-progress:v3` | 完全没有：`settings.ts` 默认 `chatShowThinking: true`、`chatPersistCommentary: false` | 纯函数 `migratePublicProgressSettings`（`public-progress.ts`）+ `public-progress-controller.ts` 在 chat-pane 连接 / 网关重连时调用 `applySettings`，写旗标一次；不改 identity 文件 |
| 五个 Pinkie agent 家族（`main/project/thinking/learning/unrestricted`）仍显示默认名时，把显示名改成「碧琪」         | 完全没有：assistant name 只来自 config/identity                                       | 纯函数 `isPublicProgressSession` + `isDefaultAssistantName` + 别名常量；controller 只改 `state.assistantName` 显示别名，不改配置/模型消息                                          |
| 给每个 pane 加 `pinkie-public-progress` class                                                                       | 完全没有                                                                              | 本单不接：纯视觉标记，等视觉切点统一处理，避免改 CSS 影响截图基线                                                                                                                  |
| 用 `requestAnimationFrame` + `domWatch.poll(prepare, 2000)` + `laolao:modechange` 监听重跑 `prepare`                | 完全没有                                                                              | 本单不引入新观察器/定时器；复用 chat-pane 现有的连接与 `gateway.subscribe` 生命周期，无 `window.__*` 全局                                                                          |

## 兼容与约束

- 注入侧 `window.__pinkiePublicProgress` / `window.Pinkie.publicProgress` 若存在视为 legacy 接管，controller 全程 no-op；legacy 移除后自动生效。
- 跨模块暴露走 `window.Pinkie.enginesSync.publicProgress`（第 13 个引擎），不加 `window.__*` 全局。
- 不自动点击、不加品牌字样/说明文字（别名沿用注入既有值）、不改 CSS、不碰截图基线。
