# K6-17：友好报错文案（friendly-error）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-desensitize.js`（main，350 行）中的 `friendlyError()`。

| 注入在页面上实际做的事                                                                                                           | cle-core 接线前 | 本单处理                                                    |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------- |
| `friendlyError()`：上游模型异常带状态码、超时/网络错误分别映射为中文引导；普通中文消息放给界面；带堆栈或大括号的原文收成统一兜底 | 完全没有        | 纯函数 `friendlyRewriteError` 逐字复刻 regex 顺序与放行条件 |
| 脱敏浮窗、模型下拉、改写请求、填入输入框                                                                                         | 完全没有        | 本单不接：DOM/网关强耦合，留后续子块                        |

## 兼容与约束

- `friendlyError` 作为引擎加入 `window.Pinkie.enginesSync`；不新增 `window.__*` 全局。
- 文案沿用注入既有中文，不加品牌字样/说明文字；不改 CSS、不碰截图基线。

> **2026-12-14 静态补记**：上表记录 [#121 · `27a55227`](https://github.com/Cle0726/cle-core/commit/27a5522792dd9ade4ad5daf8dcc465a2a266454e) 的范围。内核 `5f2814a2` 的 [`enginesSync.friendlyError`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/pinkie-engines.ts#L211-L231) 是[导入的模块](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/pinkie-engines.ts#L1)，导出 [`friendlyRewriteError`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/friendly-error.ts#L25-L36)。[#146 · `2b030aee`](https://github.com/Cle0726/cle-core/commit/2b030aee4f0b671cafa8daa2a6d19e2241e8a43b) 的面板另用 `desensitize.ts` 内的 `friendlyError`。该文件前后有改动；这里只核对了[文案映射](https://github.com/Cle0726/cle-core/blob/2b030aee4f0b671cafa8daa2a6d19e2241e8a43b/ui/src/lib/desensitize/desensitize.ts#L44-L79)和[失败分支](https://github.com/Cle0726/cle-core/blob/2b030aee4f0b671cafa8daa2a6d19e2241e8a43b/ui/src/lib/desensitize/desensitize.ts#L429-L432)，两段分别与 `5f2814a2` 的 [L44–79](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/desensitize/desensitize.ts#L44-L79)、[L431–434](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/desensitize/desensitize.ts#L431-L434) 一致。
>
> **合成例**：传入字符串 `"示例"` 时，两个函数都返回原文。传入普通对象 `{ message: "示例" }` 时，前者取 `message`，仍返回“示例”；后者只从字符串或 `Error` 实例取文案，返回“改写没有完成，请稍后再试”。面板的失败分支仅在状态节点存在时加上“失败：”前缀并写入。
>
> 只比对固定源码与合成输入，未运行应用或发起请求，不推断面板实际会收到哪种输入。引擎单测不能代替面板验收。
