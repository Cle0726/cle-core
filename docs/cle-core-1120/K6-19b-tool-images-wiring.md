# K6-19b：laolao-tool-images 注入对照表

基线：`gh/main`（K6-19a tool-kind 已合）。
对照对象：super-pinkie `ui/injections/laolao-tool-images.js`（203 行）+ `laolao-tool-images.css`（37 行）。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                                               | 纯函数可迁？                             | cle-core 现状 | 本单落点                                                                      |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------- | ----------------------------------------------------------------------------- |
| `stripModel(images)`：过滤无 url、最多 4 张、溢出 `more`、首名、缓存 key                                       | 是（注入自带注释「纯函数，测试直接验」） | 无            | `tool-images.ts` 的 `stripModel()` + 10 单测；vm 求值 6 组样例与注入逐字一致  |
| `callIdOf(row)` 的兜底：从 `tool:<session>:<id>` 消息 id 取 callId                                             | 是                                       | 无            | `callIdFromMessageId()` + 单测                                                |
| 网关事件过滤：只认 agent / session.tool、本会话，write start 250ms / result 400ms / lifecycle end\|error 600ms | 是                                       | 无            | `toolImagesRefreshDelay()` + 单测                                             |
| `openThumb` 目标门控：`.pinkie-tool-thumb[data-src]:not(.is-gone)`                                             | 是                                       | 无            | `isOpenableThumbnail()` + 单测                                                |
| `render`/`ensure`/`paint`：建缩略图 span、img lazy/error→灰框、`+N`、文件名                                    | 否（DOM）                                | 无            | 不迁；宿主按 `stripModel` 结果渲染                                            |
| 点缩略图 / Enter / Space 打开 `laolao-image-viewer`                                                            | 否（事件）                               | 无            | 不迁；宿主在自身点击处理里调 `isOpenableThumbnail` 后交给 image-viewer 控制器 |
| `pinkie:gateway-event` / `pinkie:session-selected` 监听 + 1.5s poll                                            | 否（观察器/轮询）                        | 无            | **不迁**：派单规矩禁止 DOM 观察器；宿主按 `toolImagesRefreshDelay` 决定刷新   |
| `pinkie:tool-trace` 广播（「写入」→「创建」）                                                                  | 否（事件）                               | 无            | 不迁；纯判断由 tool-kind 的 `refine` 承担                                     |
| `window.__pinkieToolImages` / `window.__laolaoSidebar.gwRequest`                                               | 否（全局）                               | 无            | **不加 window 全局**；读取契约由 `window.Pinkie.enginesSync.toolImages` 承接  |
| CSS：40px 缩略图、灰框、`+N`、文件名                                                                           | 静态样式                                 | 无            | `ui/src/styles/chat/tool-images.css` 原样迁移                                 |

## 约束

- 零 DOM 观察器、零轮询、零 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- `stripModel` 与原注入 vm 求值逐字一致（含 `#gone` key 后缀）。
- 视觉 CSS 原样迁移，不改尺寸/颜色。
