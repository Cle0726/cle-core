# K8F-1：laolao-metre-files 注入对照表

基线：`gh/main@2cec9551`。
对照对象：super-pinkie `ui/injections/laolao-metre-files.js`（201 行）、`laolao-metre-files.css`（43 行）。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                                                           | 纯函数可迁？             | cle-core 现状 | 本单落点                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------- |
| `INTERNAL` 正则：判断子会话简报/桥接消息/续聊标记/心跳不算「新一轮从这开始」                                               | 是                       | 完全没有      | `isInternalMessage()` + 单测（与 `laolao-metre-preview.js` 判定同一条规则，文字已核对）                     |
| `READ` / `WRITE` 工具名单（`laolao-metre-cat.js` 的 READ_TOOLS/WRITE_TOOLS 子集）                                          | 是                       | 完全没有      | `isReadTool()` / `isWriteTool()` + 单测                                                                     |
| `argsOf(part)`：读 arguments/args/input，字符串则 JSON 解析                                                                | 是                       | 完全没有      | `toolArgsOf()` + 单测（含解析失败兜底 `{}`）                                                                |
| `pathOf(args)`：只认结构化 path/file_path/filePath 字段，拒绝超长或含控制字符的路径                                        | 是                       | 完全没有      | `pathOfToolArgs()` + 单测（含 `oxlint-disable-next-line no-control-regex` 标注意图）                        |
| `callIdOf(part)`：四个备用键名里取调用 id                                                                                  | 是                       | 完全没有      | `toolCallId()` + 单测                                                                                       |
| `baseName(path)`：取路径最后一段                                                                                           | 是                       | 完全没有      | `baseName()` + 单测                                                                                         |
| `filesFor(history, index)`：从当前轮起点扫到 index，收集读/改过的文件，失败的调用不出签，同路径多次引用合并（OR 改动标记） | 是                       | 完全没有      | `filesTouchedThisTurn()` + 6 组单测（轮起点/内部消息跳过/读写分类/去重/失败排除/越界空历史）                |
| 文件签条行的签名字符串（`changed ? '*' : ''` + path，用 `                                                                  | ` 拼接，决定要不要重画） | 是            | 完全没有                                                                                                    | `fileRowSignature()` + 单测 |
| R5 ②：回合中只读——`lifecycle` 流 `end`/`error` 释放全部持有                                                                | 是                       | 完全没有      | `shouldReleaseOnLifecycle()` + 单测                                                                         |
| R5 ②：`tool` 流 `start` 阶段且是写工具才取路径持有                                                                         | 是                       | 完全没有      | `writeToolStartPath()` + 单测                                                                               |
| R5 ②：`pinkie:run-view` 变为非活跃且确实持有着才释放                                                                       | 是                       | 完全没有      | `shouldReleaseOnRunView()` + 单测                                                                           |
| `buildRow(files)` / `paint()`：DOM 构建签条、`.chat-group.assistant` 插入                                                  | 否（DOM）                | 无            | **不迁**：宿主负责 DOM 渲染；派单规矩禁止 DOM 观察器/全局                                                   |
| `openChip(chip)`：调 `__pinkieWorkbench.show/open/diff`                                                                    | 否（I/O + DOM）          | 无            | **不迁**：留给后续控制器，同 checkpoint 的 helpers/controller 两段式                                        |
| `holding` Set + `pinkie:gateway-event` / `pinkie:run-view` / `pinkie:session-selected` 监听、`bench.held` Map 写入         | 否（I/O + 状态）         | 无            | **不迁**：本模块只出决策（releaseOnLifecycle/writeToolStartPath/releaseOnRunView），由控制器接 RPC 结果调用 |
| `requestAnimationFrame` 节流重画、`domWatch.watch`                                                                         | 否（DOM 调度）           | 无            | **不迁**：规矩禁观察器/rAF 循环                                                                             |
| CSS：签条行/芯片的日夜变量、响应式折窄、reduce-motion                                                                      | 静态样式                 | 无            | **本单不迁**：CSS 与控制器一起接线时再搬，避免孤立样式无宿主                                                |

## 约束

- 纯函数逐字对照注入源码：正则、名单、路径校验、签名拼接全部与原文一致，仅补 TS 类型。
- 零 DOM 观察器、零 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- 工作台的 `held` 表（见 `../workbench/workbench.ts` 的 `WorkbenchHeldFiles`）已存在，正是这些决策函数的落点；接线留给后续控制器单（同 `checkpoint-helpers.ts` + `checkpoint-controller.ts` 的两段式）。
- 本单只做 metre-files；metre-perm 另开一单一 PR。
