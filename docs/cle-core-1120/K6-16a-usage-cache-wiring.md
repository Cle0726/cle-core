# K6-16a：usage-cache enginesSync 桥接对照表（瘦身重提）

基线：`gh/main@4f2b0a20`。协调者 04:37 裁定：纯函数部分让位 kx5 的 `#81`（`ui/src/pages/usage/cache-rate.ts`，认领在前、CI 全绿），本 PR **只保留 enginesSync 桥接**。

| 注入里实际做的事                                                                       | 纯函数         | cle-core 原状态                                                      | 本单落点                                                                                                                     |
| -------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `cacheMetrics` / `aggregateCacheMetrics` 纯函数                                        | 是             | #81 已实现（kx5，`pages/usage/cache-rate.ts`，CI 全绿）              | **本单删除**重复实现，让位 #81                                                                                               |
| 模块导出给 `services/usage-cache/metrics.mjs` 反向 import                              | 纯函数         | #81 实现                                                             | #81 负责；本单不再重复                                                                                                       |
| `window.Pinkie.usageCache = {cacheMetrics, aggregateCacheMetrics, render, …}` 读取契约 | 无（对象装配） | 注入写，其它模块读                                                   | `usage-cache-bridge.ts`：优先用已注册的原生实现，未注册才回退读 `window.Pinkie.usageCache`；不新增 window 全局               |
| K6 统一引擎清单暴露                                                                    | 无             | `pinkie-engines.ts` 有 `CLE_CORE_UI_ENGINES` / `PINKIE_ENGINES_SYNC` | 新增 `usage-cache-bridge` 引擎项 + `registerUsageCacheMetrics()` 注册入口；PINKIE_ENGINES_SYNC 暴露同形状 `usageCacheBridge` |

## 约束

- 无任何缓存命中率算法副本：本单只有转接与契约测试。
- 不新增 `window.__*` / `window.Pinkie.*` 名字。
- 接线补记：[#81 的 `cache-rate.ts`](https://github.com/Cle0726/cle-core/blob/bda4781e1f2841032a5cdb0b20011976df1a521a/ui/src/pages/usage/cache-rate.ts#L38-L78) 只提供纯函数，[#112 的 `usage-cache-bridge.ts`](https://github.com/Cle0726/cle-core/blob/27014f86ac3f1e290a96c031cd2b339c248c4fb8/ui/src/pages/chat/usage-cache-bridge.ts#L33-L60) 提供桥和注册入口。实际调用 `registerUsageCacheMetrics()` 的是 [#499 的 `pinkie-engines.ts`](https://github.com/Cle0726/cle-core/blob/b8036fc5236e6e6c6208c605fbfd68cea4b1c2cb/ui/src/pages/chat/pinkie-engines.ts#L23-L65)。注册决定桥使用哪套统计函数，缓存面板由原生页面还是旧注入显示，则由 [`cache-owner.ts`](https://github.com/Cle0726/cle-core/blob/b8036fc5236e6e6c6208c605fbfd68cea4b1c2cb/ui/src/pages/usage/cache-owner.ts#L55-L78) 另行判断。

## 验证

- `usage-cache-bridge.test.ts`：3 个契约测试（已注册 / 旧值回退 / 缺失时明确中文报错）。
- `pinkie-engines.test.ts` 随引擎清单更新（13→14，红→绿）。
