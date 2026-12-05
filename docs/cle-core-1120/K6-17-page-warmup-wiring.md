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
