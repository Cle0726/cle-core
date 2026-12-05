# K6-15：ask-user 卡片接线对照表

基线：`gh/main@4f2b0a20`。对照对象：super-pinkie `ui/injections/laolao-ask-user.js` / `.css`、`tests/ask-user-ui.test.cjs`、`services/mode-architecture/ask.mjs`。

| 注入里实际做的事                                                                                          | 纯函数                                               | cle-core 原状态                                                                          | 本单落点                                                                                                      |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `[[PINKIE_ASK_V1]]` marker + JSON 首行解析；2–4 个选项校验                                                | `parseAskRecord` / `resultTextOf` / `parseAskResult` | 部分：`src/gateway/thread-runtime.ts` 有 `parseAskToolResult`（2 项校验）；UI 侧完全没有 | `ask-user-helpers.ts`，UI 侧完整 2 项+长度校验；服务端解析不动                                                |
| 回答文本组装：普通模式 `【回答碧琪的提问】`、Metre `【回答提问】`；多选「我的选择」/「补充」/「我的想法」 | `answerPrefix` / `formatAskAnswer`                   | 完全没有                                                                                 | `ask-user-helpers.ts`；控制器 `submit()`                                                                      |
| 已关闭卡片 id 按 session 存 localStorage、去重、限 200                                                    | `readClosedIds` / `withClosedId` / `isClosed`        | 完全没有                                                                                 | 控制器 `readClosed` / `writeClosed`（由 chat-pane 注入 `getSafeLocalStorage()`）                              |
| 刷新 / 切会话后从 `chat.history` 还原最后一个未回答的 ask_user 工具结果；后面有真实用户消息则不还原       | `findRestoreRecord`                                  | 完全没有                                                                                 | 控制器 `restoreFromHistory()`；chat-pane 在 `loadChatHistory` 回调里喂入                                      |
| 实时：`pinkie:gateway-event` 的 `ask_user` tool result 开卡；真实用户消息关卡                             | 运行时                                               | 完全没有                                                                                 | 控制器 `handleGatewayEvent()`；chat-pane `subscribeEvents` 喂入                                               |
| 卡片挂在 body、按输入框位置悬浮定位（上/下翻转、视口夹紧）                                                | `positionAskCard`（纯定位计算）                      | 完全没有                                                                                 | 纯函数已迁；本单的 Lit 组件渲染卡片本体，定位样式保持注入 CSS 语义，实际屏幕定位留给宿主后续接入              |
| 选项点选 / 多选 / 其他输入 / Esc / 数字键                                                                 | 部分：`formatAskAnswer`                              | 完全没有                                                                                 | `components/ask-user-card.ts` Lit 组件声明式渲染（点击只回调控制器，不自动点击 DOM）                          |
| 经原生 textarea 发送答案（保留草稿、原生发送/排队逻辑）                                                   | 无（副作用）                                         | 完全没有                                                                                 | chat-pane `onAnswer`：`state.handleChatDraftChange(text)` + `void state.handleSendChat()`，**不合成键盘事件** |
| 珍珠玻璃皮肤、彩带、关键数字徽章、动效、减少动画偏好                                                      | 无                                                   | 完全没有                                                                                 | `styles/chat/ask-user.css`，颜色/字体按注入原值复刻，动画不含 `!important`                                    |
| `window.__laolaoAskUser = {show, close, parseRecord, current}` 给 `laolao-native.js` 读                   | 无                                                   | 完全没有                                                                                 | **不迁**：加 window 全局违反规矩；`laolao-native.js` 仍由注入提供（共存态）                                   |

## 约束

- 不新增 `window.__*` / `window.Pinkie.*` 全局；`__laolaoAskUser` 读取契约仍由注入提供，本 PR 不删注入。
- 无 DOM 观察器、无自动点击、无品牌字样/说明段落；卡片文案沿用注入原文。
- 无 `!important`、`light-dark()` 或新依赖。
- 服务端 `parseAskToolResult`（`src/gateway/thread-runtime.ts`）保持不变，避免跨层语义变化。
