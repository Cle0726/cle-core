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

> **2026-12-14 静态补记**：“本单不接”是 [#118 · `4740112b`](https://github.com/Cle0726/cle-core/commit/4740112b2538ae02c9e80f4a04d23b6a1fafb10b) 当时的范围。[#401 · `3b4f4c85`](https://github.com/Cle0726/cle-core/commit/3b4f4c85b04e643dda5256bbeeef30b9e0f2ce3f) 随 [#432 · `ebc9e00f`](https://github.com/Cle0726/cle-core/commit/ebc9e00f036157cbc9ee2aa535a2baee16124d5e) 加入夜间标记同步；[#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 把 `main.ts` 的直接调用移到 [`010-night-mode.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/010-night-mode.ts#L3-L7)。
>
> 在内核 `5f2814a2`，[主题发布处](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/app/bootstrap.ts#L73-L78) 显式调用 [`syncNightMode`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/night-mode-boot.ts#L189-L194)，由它在有回调时触发同步，并非照搬旧注入的 `MutationObserver`。
>
> [没有根元素，或目标已有自有属性 `__pinkieNight`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/night-mode-boot.ts#L72-L74) 时不安装；[夜间值和模式都没变](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/night-mode-boot.ts#L111-L116) 时也会跳过 `data-pinkie-night` 写入。仅核静态路径，未验证设备上的实际切换或显示效果，不能据此判定旧注入可删。
