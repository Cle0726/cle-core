# K6-17：黑夜模式（night）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-night.js`（main，67 行）。

| 注入在页面上实际做的事                                                                    | cle-core 接线前                                                   | 本单处理                                                                 |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `savedMode()`：按候选 key 顺序读 `themeMode`（dark/light/system），都没有则出厂默认 dark  | 完全没有（`theme.ts` 自己的主题状态，但无该 localStorage 回退链） | 纯函数 `readSavedThemeMode` 复刻（非法 mode/坏 JSON 跳过，最终 dark）    |
| `resolve()`：原生 `data-theme-mode` 为 dark/light 时以它为准，否则用保存值；system 跟系统 | 完全没有                                                          | 纯函数 `resolveNight` 复刻三种分支                                       |
| 写 `html[data-pinkie-night]`、MutationObserver 跟随、通知原生层、`__pinkieNight` 桥       | 完全没有                                                          | 本单不接：DOM 属性写入/observer/原生消息留注入侧，避免与现有主题管线抢写 |

## 兼容与约束

- `nightMode` 作为引擎加入 `window.Pinkie.enginesSync`；不改 `theme.ts`、不改 CSS、不碰截图基线。
- 不自动点击、不加品牌字样/说明文字。
