# K6-17：进阶调节（tuning）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-tuning.js`（main，169 行）。

| 注入在页面上实际做的事                                                                                                                     | cle-core 接线前 | 本单处理                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------- | -------------------------------------------------------------------------------------------------------------- |
| `SPEC` 12 项带默认值/省电档/最大档/可选值，`standard` 档刻意为空                                                                           | 完全没有        | `TUNING_SPEC` / `TUNING_DEFAULTS` / `TUNING_OPTIONS` / `TUNING_PRESETS` 冻结复刻，测试逐项核对默认值与档位一致 |
| `valid()` / `clean()`：只读版本 1 配置，非法档位与非法覆盖丢弃                                                                             | 完全没有        | 纯函数 `isValidTuningValue` / `cleanTuningConfig` 复刻                                                         |
| `get` / `num` / `pixelRatio` / `set`：手改覆盖 > 档位预设 > 调用方 fallback；low=1×、native=设备密度、standard=cap；选到档位自身值即删覆盖 | 完全没有        | 纯函数 `tuningGet` / `tuningNum` / `tuningPixelRatio` / `tuningWithOverride` 复刻                              |
| `window.PinkieTuning` 冻结 API、localStorage 读写、storage 监听、`pinkie:tuning-change` 事件、自动减负 ease 覆盖                           | 完全没有        | 本单不接：DOM/事件/存储桥留注入侧，避免改视觉/状态                                                             |

## 兼容与约束

- `tuningConfig` 作为引擎加入 `window.Pinkie.enginesSync`；不改 `window.PinkieTuning` 读取桥、不新增 `window.__*` 全局。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。
