# K6-19c：laolao-stream-fx 注入对照表

基线：`gh/main@754f9cd4`。
对照对象：super-pinkie `ui/injections/laolao-stream-fx.js`（209 行），CSS 在 `laolao-theme.css`（`.pinkie-stream-cursor` / `@keyframes pinkieCursorPulse`）。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                                                        | 纯函数可迁？          | cle-core 现状 | 本单落点                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------- | ------------------------------------------------------------------------------------------ |
| `STREAM_BUBBLE_SEL` / `CURSOR_CLASS` / `STREAMING_ATTR` 常量                                                            | 是                    | 无            | `stream-fx.ts` 同名常量                                                                    |
| 只有 `.chat-bubble.streaming` 是光标宿主                                                                                | 是                    | 无            | `isStreamingBubble()` + 单测                                                               |
| `attachToBubble` 门槛：connected + streaming                                                                            | 是                    | 无            | `canAttachCursor()` + 单测                                                                 |
| 顶层观察器：childList 有删节点或有元素新增才重扫                                                                        | 是                    | 无            | `shouldRescanChildList()` + 单测                                                           |
| 属性变化：加 `.streaming`→挂，失去且带 marker→摘，其余不动                                                              | 是                    | 无            | `classChangeAction()` + 单测                                                               |
| `ensureCursor` 移动守卫：已是最后一个子节点就不再 append（避免每帧一条 mutation）                                       | 是                    | 无            | `shouldMoveCursor()` + 单测                                                                |
| `prefersReduced`：减弱动效时光标仍显示但不呼吸                                                                          | 是                    | 无            | `cursorShouldPulse()` + 单测                                                               |
| 每气泡 MutationObserver + rAF 合并 append + 60s pending 兜底                                                            | 否（观察器）          | 无            | **不迁**：派单规矩禁止 DOM 观察器；宿主在自己的更新周期驱动                                |
| `.pinkie-stream-cursor` 样式与 `pinkieCursorPulse` 关键帧（含 `animation/opacity: none !important` 覆盖上游 fade/rise） | 否（需 `!important`） | 无            | **不迁**：派单规矩禁止新增 `!important`；留待能核像素的接线 PR（连同上游动画覆盖一起验证） |
| CSS only 行为：`data-pinkie-streaming="true"` 时禁用子元素重复 fade/rise                                                | 否（样式）            | 无            | 同上，视觉接线单处理                                                                       |

## 约束

- 零 DOM 观察器、零定时器、零 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- 本单只迁纯判断，不碰任何现有 CSS、不加 `!important`、不改聊天区视觉。
- 读取契约：注入原无对外全局（仅内部函数），故不新增 `window.Pinkie.enginesSync.streamFx` 以外的桥需求；已按 barrel 既有模式登记。
