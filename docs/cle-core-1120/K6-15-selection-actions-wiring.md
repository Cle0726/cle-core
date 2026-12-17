# K6-15：选区操作接线对照表

基线：`gh/main@856dd341`。对照对象：super-pinkie `ui/injections/laolao-selection-actions.js`（main，136 行）。

| 注入在页面上实际做的事                                                                                                                                                                              | cle-core 接线前 | 本单处理                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `window.__pinkieSelectionActions.register(id, action)` 注册表，被 companion（问碧琪）、learning-stage（记笔记）、study-desk-vocab（记生词）三方读取；首次注册发一次性 `pinkie:selection-ready` 事件 | 完全没有        | `selection-actions-controller.ts` + `selection-actions-boot.ts`：在 `window.Pinkie.selectionActions` 安装同签名原生注册表并保留一次性事件；legacy 全局存在时全程 no-op，不覆盖原桥 |
| 候选判定：文字非空且 ≤100 万字、锚点/焦点都在聊天/阅读/学习台、盲区过滤、可视 rect 过滤、`dismissed`/`dragging` 状态机                                                                              | 完全没有        | 纯函数 `isSelectionTextAllowed`、`isSelectionWithinBounds`、`resolveSelectionAnchor`（`selection-actions-helpers.ts`）；状态机随 DOM/TDD 切点再接                                  |
| 悬浮工具栏定位：多行选区取焦点行/右键点，8px 间距，视口内夹取，空间不足翻到下方                                                                                                                     | 完全没有        | 纯函数 `clampSelectionPosition` + `SELECTION_GAP=8` 复刻；工具栏 DOM/CSS 留注入侧，不改视觉基线                                                                                    |
| 动作排序：`when(selected)` 过滤 + `order` 升序，注册时触发重算                                                                                                                                      | 完全没有        | 纯函数 `orderActions` 落地；controller 注册表支持 `register/unregister` 同 id 覆盖                                                                                                 |

## 兼容与约束

- 注入侧 `window.__pinkieSelectionActions` 若存在视为 legacy 接管，原生注册表不安装/注册 no-op；跨模块的 `register` 签名与 `pinkie:selection-ready` 读取契约原样保留。
- 跨模块纯函数走 `window.Pinkie.enginesSync.selectionActions`（第 13 个引擎），不加 `window.__*` 全局。
- 不自动点击、不加品牌字样/说明文字、不改 CSS、不碰截图基线。

> **2026-12-14 静态补记**：上表「工具栏 DOM/CSS 留注入侧」指 [#85 · `5d2ac949`](https://github.com/Cle0726/cle-core/commit/5d2ac94997628732904df66398a5c8463a81425a) 当时的范围。[#485 · `fa0c5807`](https://github.com/Cle0726/cle-core/commit/fa0c5807fac2b4208441ab10d704e978edeafa9e) 已加入原生工具栏，[#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 将入口移到 [`260-selection-actions-toolbar.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/260-selection-actions-toolbar.ts#L5-L10)。
>
> 内核 `5f2814a2` 的[工具栏](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/selection-actions-toolbar.ts#L105-L115)先去掉首尾空白，再把结果交给 [`isSelectionTextAllowed`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/selection-actions-helpers.ts#L54-L57)。这个函数用 `trim()` 判非空，用传入字符串的 `.length` 判[上限](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/selection-actions-helpers.ts#L19)：最多 1,000,000 个 UTF-16 码元。合成例：500,000 个 `U+20000` 正好达上限，再加一个相同字符就是 1,000,002 个码元。1,000,000 个“中”后跟一个空格，直接传给函数会超限，按工具栏顺序则通过文字条件。
>
> 只核对固定源码和合成字符串，未读取真实选区或运行界面。通过文字条件不证明工具栏会显示，也不能据此删除旧注入。
