# K6-17：静默节拍（quiet-pacing）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-quiet.js`（main，160 行）。

| 注入在页面上实际做的事                                                                          | cle-core 接线前 | 本单处理                                                                                          |
| ----------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------- |
| Metre 静默时把 ≤5s 的短轮询放慢：空闲 5s→5s 一次，空闲 60s→30s 一次；用户交互/聊天事件立即恢复  | 完全没有        | 纯函数 `shouldPaceInterval` + `quietPollDelayFor` 与 5 个阈值常量复刻，绝不缩短模块自身更慢的节拍 |
| 全局 `setInterval/clearInterval` 包装、WebSocket 消息唤醒代理、MutationObserver、网关续租定时器 | 完全没有        | 本单不接：全局定时器/观察器/代理与红线冲突，留注入侧；不引入新 observer                           |

## 兼容与约束

- `quietPacing` 作为引擎加入 `window.Pinkie.enginesSync`；不新增 `window.__*` 全局。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。
