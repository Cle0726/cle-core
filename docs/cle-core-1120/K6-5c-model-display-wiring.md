# K6-5c：model-display 接线对照表

基线：`gh/main@30633264`（cle-core#25 已合，`798dc887` 只落地纯函数）。
对照对象：super-pinkie `ui/injections/laolao-model-name-util.js`、`laolao-model-picker.js`、`laolao-deep-think.js`、`laolao-settings-user.js`、`services/mode-architecture/model-sync.mjs`。

## #55 实际接线与验收依据

[合入提交](https://github.com/Cle0726/cle-core/commit/4f2b0a20b67241f5fdc8e75d3d5aa6a037da6a4c) 除本文档外，只改了两份源码和各自的测试。未改 `model-ref.ts` 或 `chat-model-controls.ts`，不能据此认定选择器已接线。

- [`model-display.ts`](https://github.com/Cle0726/cle-core/blob/4f2b0a20b67241f5fdc8e75d3d5aa6a037da6a4c/ui/src/pages/chat/model-display.ts#L584-L613) 新增 `normalizeModelLabel` 和 `formatChatModelLabel`。[`chat-message.ts`](https://github.com/Cle0726/cle-core/blob/4f2b0a20b67241f5fdc8e75d3d5aa6a037da6a4c/ui/src/pages/chat/components/chat-message.ts#L1015-L1019) 在消息的 `.msg-meta__model` 中调用 `formatChatModelLabel(meta.model)`。
- [格式化测试](https://github.com/Cle0726/cle-core/blob/4f2b0a20b67241f5fdc8e75d3d5aa6a037da6a4c/ui/src/pages/chat/model-display.test.ts#L525-L550)和[消息组件测试](https://github.com/Cle0726/cle-core/blob/4f2b0a20b67241f5fdc8e75d3d5aa6a037da6a4c/ui/src/pages/chat/components/chat-message.test.ts#L899-L916) 对同一输入 `mm/aws-quick/claude-opus-4-6-20260514` 的预期都是 `Claude Opus 4.6 · mm`。

## 原接线计划（非合入清单）

| 注入里实际做的事                                                                                                | 纯函数（#25）                          | cle-core 已接？                                                                                              | 本单要接的位                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `joinVersionDigits`：相邻 1–2 位数字段合成 `5.5`，8 位日期尾巴不并                                              | `joinVersionDigits`                    | 只在 `model-display.test.ts` 里被测，`pinkie-engines.ts` 把整个模块挂给注入桥，Control UI 自己的选择器没用它 | `ui/src/lib/chat/model-ref.ts` 的 `formatChatModelDisplay`（兜底名）与 `formatRawCatalogLabel`                                                                |
| `normalizeLabel`：显示文本里 `5 5`→`5.5`、去 8 位日期尾巴；同名选项才保留日期                                   | **没有**（#25 没迁）                   | 完全没有                                                                                                     | 在 `model-ref.ts` 补一个 `normalizeChatModelDisplayLabel`（纯函数，复用 `joinVersionDigits` 语义），接线到 `formatChatModelDisplay` / `formatRawCatalogLabel` |
| `modelName`：品牌词（GPT/GLM/DeepSeek…）+ 版本号点号 + WorkBuddy `· WB` 路由尾巴                                | `modelName`                            | 未接                                                                                                         | `formatChatModelDisplay` 的兜底名：无 catalog alias 时由 id 生成可读名                                                                                        |
| `formatModelLabel` / `displayModelName`：设置页显示名（catalog name 优先，否则 id 生成）                        | `formatModelLabel`, `displayModelName` | 未接                                                                                                         | `chat-model-controls.ts` 的 `formatCombinedPickerModelOptionLabel`（去掉 provider 前缀后）兜底                                                                |
| `shortModelName`：消息元数据里 `claude-opus-5-5-high` → `Claude Opus 5.5 High`                                  | `shortModelName`                       | 未接                                                                                                         | `chat-message.ts` 的 `msg-meta__model`（现在只 `split("/").pop()`，显示原始 slug）                                                                            |
| `repairModelName`：`Â·`→`·` 乱码修复                                                                            | `repairModelName`                      | 未接                                                                                                         | 接在 `formatChatModelDisplay` 与消息标签前                                                                                                                    |
| `cleanPresentationName` / `modelGroup` / `modelBrand` / `channelTag` / `modelFamilyLabel` / `hiddenPickerModel` | 全部有                                 | 仅通过 `pinkie-engines.ts` 的 `window.Pinkie`-style 桥给注入用；原生组件没用                                 | 本单只接「模型名显示」最小面：选择器 label、触发按钮、消息标签；分组/品牌交给下一单，本单不改 DOM 结构                                                        |

### 原计划约束

- 只改 `ui/src/lib/chat/model-ref.ts`、`ui/src/pages/chat/components/chat-message.ts` 及其测试。
- 不改 `pinkie-engines.ts`（它是注入桥，注入侧还在用这些纯函数，保留）。
- 不引入 DOM 观察器、window 全局、品牌字样或说明文字；不改任何 baseline。
- 保留现有格式化语义（`openai/gpt-5-mini` → `gpt-5-mini · openai` 的选择器结构、`alias` 优先），只在「可读名」缺口上补 `modelName` + `normalizeLabel` 规则。
