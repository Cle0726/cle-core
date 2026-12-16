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

> **2026-12-14 静态补记**：上表「本单不接」指 [#119 · `34dd7b59`](https://github.com/Cle0726/cle-core/commit/34dd7b59ca832de54f96332eb6f1283aeeabde66)。[#407 · `d876e64f`](https://github.com/Cle0726/cle-core/commit/d876e64ff951c5955f88be43a8bba4fca53ab860) 增加了原生读取桥，[#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 将入口移到 [`080-tuning-config.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/080-tuning-config.ts#L1-L6)。在内核 `5f2814a2`，目标对象有自有属性 `PinkieTuning` 时，[安装函数直接返回](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/tuning-config-boot.ts#L237-L244)，不看属性值。
>
> **合成例**：假设原生桥已安装，`standard` 档、`auto` 开，[`history.pageSize`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/tuning-config.ts#L28) 的[有效减负值 `ease`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/tuning-config-boot.ts#L193-L225)为 64，调用方传入 500 兜底。无手改时，[纯函数 `tuningGet`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/tuning-config.ts#L95-L111) 返回 500，[桥的 `get`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/tuning-config-boot.ts#L79-L93) 优先取 64。手改为 256 时两者都取 256；选回标准档默认值 128 会[清除这项覆盖](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/tuning-config.ts#L146-L161)，此时桥又取 64。
>
> 只核对固定源码与合成条件，未运行应用或读写实际设置，不证明设备上已启用原生桥，也不能据此删除旧注入。
