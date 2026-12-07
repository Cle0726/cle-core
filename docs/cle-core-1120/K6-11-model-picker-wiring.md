# K6-11 · model-picker 真接线对照表

基线：`gh/main@da1303b9`。对照对象：super-pinkie `ui/injections/laolao-model-picker.js`（2049 行，对原生选择器做 DOM 改写）+ `laolao-model-picker.css`。#37 只搬了纯函数（`model-family-folding.ts`），#65 只把 `modelSelectionPatch` 的 workbuddy 分支接进了模型点击；家族折叠、家族路由、滑块都没接。

## 本 PR 接了的

| 注入里实际做的事                                                                                    | 落点                                                                                                                             |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 把「同一模型的不同档位端点」（`xxx-low` / `-medium` / `-high` / `-tiered` …）折成一项，名字用家族名 | `model-picker-family.ts` 的 `foldChatModelOptions`，由 `chat-model-controls.ts` 的列表渲染使用（仍按服务商分组，不跨服务商合并） |
| 当前会话停在家族的任意端点上，折叠项仍显示为选中                                                    | `findFoldedOptionIndex` + `sources`                                                                                              |
| 点家族项：按当前档位路由到承载该档位的端点，并写入该端点隐含的 thinking 级别                        | `applyChatModelOptionSelection({family})` → `modelSelectionPatch`（真家族，不再恒传空串）                                        |
| 推理滑块跨端点：每个端点是固定档位，滑块展示家族的档位，拖到某档就把模型路由过去并一起保存          | `familySliderStops` / `familyTierFor` + 滑块的 `applyFamilyTier`；拖动时档位表固定在草稿里，不会因为模型换端点而变               |
| 触发按钮显示「家族名 · 档位」                                                                       | `chat-model-controls.ts` 的 `triggerModel` / `triggerThinking`                                                                   |

家族没有灵活端点时，滑块只展示端点档位（原生档位表对固定端点没有意义）；有灵活端点（`-tiered` 等）时并入当前端点的原生档位。

## 本 PR 没接的（注入因此还不能删）

| 注入功能                                                                                                                            | 为什么没接                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 九档视觉材质帧、`max` / `ultra`「碧琪替模型多做一步」增强（`laolao:reasoning-enhance`、`services/mode-architecture/reasoning.mjs`） | 依赖碧琪后端的补做流程，cle-core 没有对应服务                |
| 路由说明文案（native / fill / down）和滑块上的路由标记                                                                              | 同上，只对增强档有意义                                       |
| 弹层在分栏内的有界定位（`layoutPopup`）、`pinkie-model-current` 顶部大按钮、品牌配色同步（`syncModelBrands`）                       | 纯视觉改写，等原生选择器的样式迁移单一起做                   |
| 跨服务商按模型 ID 去重、渠道首字母后缀（`presentationModels` 后半段）                                                               | 原生选择器按服务商分组，跨服务商合并会让模型从其服务商下消失 |
| 目录过期时从网关 `chat.metadata` 补目录（`ensureFallbackData`）、最近使用模型                                                       | 需要先确认原生目录刷新是否已覆盖，另开单                     |
