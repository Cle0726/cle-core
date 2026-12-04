# K6-16a：usage-cache enginesSync 桥接对照表（瘦身重提）

基线：`gh/main@4f2b0a20`。协调者 04:37 裁定：纯函数部分让位 kx5 的 `#81`（`ui/src/pages/usage/cache-rate.ts`，认领在前、CI 全绿），本 PR **只保留 enginesSync 桥接**。

| 注入里实际做的事                                                                       | 纯函数         | cle-core 原状态                                                      | 本单落点                                                                                                                     |
| -------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `cacheMetrics` / `aggregateCacheMetrics` 纯函数                                        | 是             | #81 已实现（kx5，`pages/usage/cache-rate.ts`，CI 全绿）              | **本单删除**重复实现，让位 #81                                                                                               |
| 模块导出给 `services/usage-cache/metrics.mjs` 反向 import                              | 纯函数         | #81 实现                                                             | #81 负责；本单不再重复                                                                                                       |
| `window.Pinkie.usageCache = {cacheMetrics, aggregateCacheMetrics, render, …}` 读取契约 | 无（对象装配） | 注入写，其它模块读                                                   | `usage-cache-bridge.ts`：优先用已注册原生实现（#81 合并后注册），否则回退读 `window.Pinkie.usageCache`；不新增 window 全局   |
| K6 统一引擎清单暴露                                                                    | 无             | `pinkie-engines.ts` 有 `CLE_CORE_UI_ENGINES` / `PINKIE_ENGINES_SYNC` | 新增 `usage-cache-bridge` 引擎项 + `registerUsageCacheMetrics()` 注册入口；PINKIE_ENGINES_SYNC 暴露同形状 `usageCacheBridge` |

## 约束

- 无任何缓存命中率算法副本：本单只有转接与契约测试。
- 不新增 `window.__*` / `window.Pinkie.*` 名字。
- #81 合并后由其 `cache-rate.ts` 调用 `registerUsageCacheMetrics()` 完成原生接管；未合并时桥回退到注入的旧值，行为不变。

## 验证

- `usage-cache-bridge.test.ts`：3 个契约测试（已注册 / 旧值回退 / 缺失时明确中文报错）。
- `pinkie-engines.test.ts` 随引擎清单更新（13→14，红→绿）。
