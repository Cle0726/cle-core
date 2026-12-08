# K6-9 · session-board 真接线对照表

基线：`gh/main@da1303b9`。对照对象：super-pinkie `ui/injections/laolao-session-board.js`（界面）+ `laolao-session-board-data.js`（数据层，cle-core#43 已迁）+ `laolao-session-board.css` / `laolao-metre-session-board.css`。#61 只加了 `session-board-source.ts`（RPC 适配），没有任何界面挂上；本单把界面挂进旧 Lit 控制台侧栏。

| 注入里实际做的事                                                           | 落点                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 侧栏「在跑 N」胶囊（放在新会话按钮前，数字 0 且面板关着时隐藏）            | `SessionBoardController.renderPill()`，由 `app-sidebar.ts` 的 `renderSessions()` 渲染                                                                                                                                                                  |
| 从侧栏右边滑出的「在跑的会话」面板（Esc / 点外面 / × 收起，打开时聚焦）    | `paintPanel()` 把 `panelTemplate()` 挂到 `document.body` 的 portal 节点上（绕开 `.sidebar` 的 `backdrop-filter` containing-block 把 `position:fixed` 面板裁成 0 像素），`layout()` 负责定位（避开桌面壳窗口键 / 拖动条 / 顶栏，写 `--pk-sb-left/top`） |
| 行：贴纸 / 灯、模式、标题、在做什么、用时、上下文用量条、展开、分身        | `session-board-view.ts`（Lit 模板，类名和文案与注入一致）                                                                                                                                                                                              |
| 展开一行读 `sessions.usage` 显示花费；↑↓ Enter ← → 键盘                    | 控制器的 `toggleDetail` / `onListKeydown`                                                                                                                                                                                                              |
| 看板关着：胶囊数字只在会话变化后读，最多 5 秒一次（`refreshBadge`）        | `readBadge()`；触发源 = `laolao:sessions-changed`、侧栏会话列表更新、网关连上                                                                                                                                                                          |
| 网关事件 / 断线 / 重连喂给数据层（注入靠 `pinkie:gateway-event` 等事件）   | 侧栏订阅 `context.gateway.subscribeEvents` 与连接状态，转成引擎私有 `EventTarget` 上的同名事件                                                                                                                                                         |
| `open(key)` 跳转                                                           | 有桌面壳 `__pinkieNativeBridge.openSession` 就用它，否则走侧栏自己的 `selectSession`                                                                                                                                                                   |
| Metre 皮：总控台「全部会话」一栏（`__pinkieMetreBoard.fill('all', node)`） | `paintMetre()`，Metre 总控台仍是注入，沿用同一个全局；胶囊点击转给它的 `toggle('all')`                                                                                                                                                                 |
| 样式                                                                       | `ui/src/styles/chat/session-board.css`（两份 CSS 原样合并）                                                                                                                                                                                            |

## 与注入的差别

- 「还有 N 个在跑」折叠按钮在碧琪面板里原来点了没有效果（只加了一个没有样式的类），现在点开就展开全部行；Metre 的展开 / 收起不变。
- 胶囊在侧栏折叠时不渲染（注入的快捷键组折叠时也是隐藏的）。
- 不再依赖 `window.Pinkie.sessionBoard` / `sessionBoardUi` 全局；super-pinkie 侧删注入时，要同时确认 `laolao-metre-board.js` 等没有读这两个全局。

## super-pinkie 侧（升 `core-manifest.json` 的同一个 PR）

删 `ui/injections/laolao-session-board.js`、`laolao-session-board-data.js`、`laolao-session-board.css`、`laolao-metre-session-board.css`，以及 `laolao-head.fragment.html` 第 131–134 行，再重采基线。
