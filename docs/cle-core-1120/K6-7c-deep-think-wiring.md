# K6-7c：deep-think 接线对照表

基线：`gh/main@30633264`（cle-core#34 已合入纯模块 `ui/src/pages/chat/deep-think-helpers.ts`）。
对照对象：super-pinkie `ui/injections/laolao-deep-think.js` + `laolao-deep-think.css`。

| 注入里实际做的事                                                               | 纯函数（#34）                                                                                                                                                                   | cle-core 已接？                           | 本单做的                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------- |
| 四档预设（基础/加强/全开/长跑，含 numeral、art、motion、short、desc）          | `DEEP_THINK_TIERS`、`findDeepThinkTier`、`normalizeDeepThinkTier`                                                                                                               | 未接（只有 `pinkie-engines.ts` 的注入桥） | 接线见下：档位行数据投影到原生组件 |
| 档位选择持久化 key `laolao:deep-think-tier:<session>`                          | `deepThinkStorageKey`                                                                                                                                                           | 未接                                      | 同上                               |
| 运行状态横幅：相位词、`completed/required · N 项进行中`、进度比例、12 秒收尾窗 | `computeDeepThinkStatusView`、`DEEP_THINK_PHASE_LABELS`、`DEEP_THINK_ENDED_WINDOW_MS`                                                                                           | 未接                                      | 同上                               |
| 角色行：活儿种类 / 本次流程 / 已用·待用 / 每个角色 `完成/需要` / 补位重试提示  | `buildDeepThinkRoleRows`                                                                                                                                                        | 未接                                      | 同上                               |
| 后台工作面板：相位词（按模式）、行折叠、m:ss 时钟、图标状态、最近活跃窗        | `deepThinkWorkRows`、`deepThinkWorkPhaseLabel`、`deepThinkWorkHeadline`、`computeDeepThinkWorkView`、`deepThinkClock`、`deepThinkWorkSessionKey`、`deepThinkModeFromSessionKey` | 未接                                      | 同上                               |
| 资产路径解析（`/laolao-deep-think-<tier>.png/.webm`）                          | `resolveTierAsset`                                                                                                                                                              | 未接                                      | 同上                               |

## 「接线」在这里的确定含义（事实核对）

`pinkie.deepThink.arm/status` 与 `pinkie.tierComplete` 是 **super-pinkie 网关插件**提供的 RPC，cle-core 里**没有**对应实现（`src/` 全仓搜 `deepThink` 零命中）。因此本单**不新建 RPC、不新建全局变量**，而是把 #34 的纯投影接到「原生 Control UI 自己已有的会话/运行数据」上：

- 原生侧真实存在的数据：`SessionsListResult`（会话行含 `model`、`modelProvider`、`thinkingLevel`/`reasoning` 等），以及消息元数据里的运行信息。
- 接线点（本单）：`ui/src/lib/chat/thinking.ts` 的思考档位展示 + `ui/src/pages/chat/components/chat-message.ts` 的运行模型标签，补一处「深度思考档位可读名」的纯投影；并给 `deep-think-helpers` 增加一个**面向原生会话行**的适配函数，把「会话 → 档位/相位行」的映射用纯函数给出，供既有组件调用。

## 严格约束（规矩同 W21）

- 不改 `pinkie-engines.ts`（注入桥）。
- 不新建 `pinkie.deepThink.*` RPC、不加 `window.__*` 全局、不加 DOM 观察器、不加品牌字样/说明文字、不改任何 baseline。
- 单测先红后绿；只跑本单相关测试（F 盘紧），测完删临时目录。
