# K6-17：页面预热（page-warmup）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-page-warmup.js`（main，92 行）。

| 注入在页面上实际做的事                                                                                                                           | cle-core 接线前 | 本单处理                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | ---------------------------------------------------------------------------------------------------- |
| `routeFrom(href)`：只预热**同源、静态、无 hash、非当前页、非 `/__openclaw__/`、非 `/chat`、无 `session` 参数**的地址；saveData / 2g 连接直接跳过 | 完全没有        | 纯函数 `routeFromWarmup` + `hasConstrainedConnection` 逐字复刻，URL/baseHref/connection 由调用方注入 |
| 空闲时（requestIdleCallback 1800ms / setTimeout 420ms）最多预热 3 条侧栏路由，hover/focus 再按上限 8 条预热                                      | 完全没有        | 本单不接：DOM `<link rel=prefetch>` 注入与调度留在注入侧，不引入新定时器/观察器                      |
| 调用 `window.PinkieMotion.modeAssets(id)` 预热五套模式图                                                                                         | 完全没有        | 本单不接：依赖 motion 子系统的 DOM 桥，留待对应子块统一迁移                                          |

## 兼容与约束

- `pageWarmup` 作为引擎加入 `window.Pinkie.enginesSync`；不新增 `window.__*` 全局。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。

> **2026-12-14 静态补记**：上表「本单」指 [#110 · `176b7eb5`](https://github.com/Cle0726/cle-core/commit/176b7eb546ba4f40cc5597d87f890239f84670b1)。[#408 · `ccc7ed3b`](https://github.com/Cle0726/cle-core/commit/ccc7ed3b31b871696c3043b61531f78ae852eadf) 位于 [#432 · `ebc9e00f`](https://github.com/Cle0726/cle-core/commit/ebc9e00f036157cbc9ee2aa535a2baee16124d5e) 第二父提交的祖先链上。两次合入树的 `page-warmup-boot.ts`（`ce899f1e`）和 `page-warmup-boot.test.ts`（`8d1b29e8`）分别相同，不是两套实现；`main.ts` 不同，[#432 时仍直接调用](https://github.com/Cle0726/cle-core/blob/ebc9e00f036157cbc9ee2aa535a2baee16124d5e/ui/src/main.ts#L44)。[当前测试文件](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/page-warmup-boot.test.ts) 已是另一版本（`c15e14f5`）。
>
> [#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 改用统一注册。内核 `5f2814a2` 的 [`main.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/main.ts#L19-L20) 经 [按文件名排序的注册表](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/registry.ts#L17-L44) 接到 [`120-page-warmup.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/120-page-warmup.ts)。[预热逻辑](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/page-warmup-boot.ts#L43-L143) 在缺少 `document` 或 `location` 时返回；已有空闲调度、指针移入和焦点进入监听，模式图预热取决于可选接口。[空闲 3 条、总计 8 条](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/page-warmup-boot.ts#L17-L18) 是可调整的默认上限。
>
> 只核对 Git 和源码，未启动应用或触发页面预热，不能据此删除旧注入。
