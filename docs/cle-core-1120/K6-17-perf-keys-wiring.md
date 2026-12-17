# K6-17：性能锚点键（perf-keys）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-perf.js`（main，354 行）。

| 注入在页面上实际做的事                                                                                                                                              | cle-core 接线前                               | 本单处理                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------- |
| `keyFor(el)`：优先用元素自身 `data-message-id`/`data-pinkie-process`/`id`；否则用内层消息键，并把遗留气泡 id 的尾部 `:序号` 去掉（`msg:role:ts:n` → `msg:role:ts`） | 完全没有                                      | 纯函数 `normalizeMessageKey` 复刻，own 优先、仅剥离稳定位置后缀                    |
| 1200px 离屏缓冲、IntersectionObserver 停靠、滚动锚点捕获/恢复、原生虚拟列表共存                                                                                     | 部分已有：cle-core 原生虚拟列表自己管行与锚点 | 本单不接：DOM 滚动控制器与 `laolao-perf.js` 其余部分留注入侧，原生虚拟列表继续负责 |

## 兼容与约束

- `perfKeys` 作为引擎加入 `window.Pinkie.enginesSync`；不新增 `window.__*` 全局（`__pinkieChatViewport` 读取桥不动）。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。

> **2026-12-14 静态补记**：“本单不接”和“不改 CSS”说的是 [#117 · `e496f3e7`](https://github.com/Cle0726/cle-core/commit/e496f3e7c9ed4255b02063d769e3cbd10f921565)。后来的 [#495 · `49f0b6d4`](https://github.com/Cle0726/cle-core/commit/49f0b6d4f16f7e5bd905ef93e57a67a82c0d7861) 在 [`806f8663`](https://github.com/Cle0726/cle-core/commit/806f8663d03f11a70f231c8db31288022b9e4f4e) 合入分支，经 [`c4a4b80d`](https://github.com/Cle0726/cle-core/commit/c4a4b80d68330c1343564781455aacade2773f75) → [`051e79dc`](https://github.com/Cle0726/cle-core/commit/051e79dc35687829f6ef92ce9cb0773351fe8495) 随 [#767 · `90d652b9`](https://github.com/Cle0726/cle-core/commit/90d652b9c36eaf99b885c23ec91c1b70cd03baca) 进入主线。
>
> 内核 `5f2814a2` 的 [`chat-viewport.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/chat-viewport.ts#L5-L7)、`chat-viewport-boot.ts`、`826-chat-viewport.ts` 和 `827-chat-viewport.css` 与 #767 合入时分别一致。后两项符合[登记器的路径规则](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/registry.ts#L32-L40)。
>
> 这里只核对非虚拟列表路径：视窗模块[导入](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/chat-viewport.ts#L28)并[引用](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/chat-viewport.ts#L146)了 `normalizeMessageKey`。未运行视窗或实测滚动，不能据此认定旧注入已全部替代或可删。
