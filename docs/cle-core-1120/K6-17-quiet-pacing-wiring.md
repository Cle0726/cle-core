# K6-17：静默节拍（quiet-pacing）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-quiet.js`（main，160 行）。

| 注入在页面上实际做的事                                                                          | cle-core 接线前 | 本单处理                                                                                          |
| ----------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------- |
| Metre 静默时把 ≤5s 的短轮询放慢：空闲 5s→5s 一次，空闲 60s→30s 一次；用户交互/聊天事件立即恢复  | 完全没有        | 纯函数 `shouldPaceInterval` + `quietPollDelayFor` 与 5 个阈值常量复刻，绝不缩短模块自身更慢的节拍 |
| 全局 `setInterval/clearInterval` 包装、WebSocket 消息唤醒代理、MutationObserver、网关续租定时器 | 完全没有        | 本单不接：全局定时器/观察器/代理与红线冲突，留注入侧；不引入新 observer                           |

## 兼容与约束

- `quietPacing` 作为引擎加入 `window.Pinkie.enginesSync`；不新增 `window.__*` 全局。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。

> **2026-12-14 静态补记**：[#122 · `70278bd1`](https://github.com/Cle0726/cle-core/commit/70278bd1c3bac766ad3f4c959ee03a1c46b50e1e) 的两个 5,000 毫秒判断不能互换。内核 `5f2814a2` 的 [`shouldPaceInterval`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/quiet-pacing.ts#L14-L23) 看原间隔，5,000 返回 `true`，5,001 返回 `false`。[`quietPollDelayFor`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/quiet-pacing.ts#L26-L37) 在静默时看空闲时长，须严格超过 5,000 或 60,000 毫秒才提高下限，且不缩短原间隔。
>
> **合成例**（毫秒）：`quiet=true`、`ownMs=300`，空闲 5,000、5,001、60,000、60,001 时依次返回 300、5,000、5,000、30,000。[原换档测试](https://github.com/Cle0726/cle-core/blob/70278bd1c3bac766ad3f4c959ee03a1c46b50e1e/ui/src/lib/quiet-pacing.test.ts#L44-L50)取的是两个阈值各加 1 毫秒，并非刚好相等。
>
> 只核对固定源码与合成数字，未运行计时器、旧注入或应用，不据此判断实际轮询频率。
