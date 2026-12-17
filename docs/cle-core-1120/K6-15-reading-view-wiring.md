# K6-15：阅读视图接线对照表

基线：`gh/main@4f2b0a20`。对照对象：super-pinkie `ui/injections/laolao-reading-view.js` / `.css`、`ui/src/pages/chat/composer-persistence.ts`（`pinkieComposerReadOnly` 的既有读取桥）。

| 注入里实际做的事                                                                                                     | 纯函数                                  | cle-core 原状态                                                                         | 本单落点                                                                                           |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 只有同一文档里的附加 pane 是阅读视图；独立模式文档各自保留完整 UI                                                    | `isReadingPane`                         | 完全没有（split layout 存在但没有 reading 概念）                                        | `reading-view-helpers.ts` → `reading-view-controller.ts` → `chat-page.ts` 从 split layout 状态驱动 |
| pane 被替换/提升时保留主 pane 与其草稿                                                                               | `resolvePrimaryPaneId` / `carriedDraft` | 完全没有                                                                                | 控制器 `refresh()` 在 layout 变化时保留主 pane 草稿                                                |
| `data-pinkie-reading-view` 属性标阅读 pane、`data-pinkie-reading-ready=1`                                            | `computeReadingSnapshot`                | 完全没有                                                                                | ChatPage 模板 `?data-pinkie-reading-view=${...}`（ready 隐含在控制器初始化）                       |
| 阅读 pane 隐藏 composer / workspace rail / sidebar / buddy / workbench / notes/terminal 开关；保留会话选择与关闭按钮 | 无（纯 CSS）                            | 完全没有                                                                                | `styles/chat/reading-view.css` 用 `chat-pane--reading` 类，**不用 `!important`**                   |
| 阅读 pane 的 `.chat-thread` 底部留白 18px                                                                            | 无                                      | 完全没有                                                                                | 同上                                                                                               |
| `requestAnimationFrame` + `MutationObserver` 监听 pane 子树增删后重算                                                | 无                                      | 完全没有                                                                                | **不迁**：控制器由 `persistLayout()` 直接刷新，无 DOM 观察器                                       |
| `window.__pinkieReadingViews = {isReading, refresh}` 写全局                                                          | 无                                      | `composer-persistence.ts` **只读** `__pinkieReadingViews.isReading(pane)`；测试 stub 它 | 控制器只在旧值缺失时安装同名只读桥（非枚举、非覆盖），保持读取契约；已有注入值绝不覆盖             |

> **2026-12-14 补记｜上表「替换/提升」的边界**：[原 #102 · `e0c835f4`](https://github.com/Cle0726/cle-core/commit/e0c835f477801b692e657bd927875248af60f90d) 与 `5f2814a2` 的规则一致。[原主窗格 ID 仍在则保留](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/reading-view-helpers.ts#L15-L21)；否则取首项，列表为空则无主窗格。
>
> [`carriedDraft`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/reading-view-helpers.ts#L46-L59) 仅在前后状态都存在、`sessionKey` 相同、旧值为字符串且新旧文本不同时返回旧值。[跨会话或文本相同返回 `null`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/reading-view-helpers.test.ts#L51-L74)。同会话下旧值为 `""`、新值为 `"x"` 时，返回的是空串，不是 `null`。
>
> [控制器](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/reading-view-controller.ts#L79-L107) 只在刷新后存在主窗格且返回值不为 `null` 时尝试调用可选的 `handleChatDraftChange`，不要求窗格 ID 改变。本次只核源码与合成示例，未运行页面或验证持久化。

## 约束与兼容

- `composer-persistence.ts` 的 `pinkieComposerReadOnly` 读取 `window.__pinkieReadingViews.isReading(pane)` 的契约**保持不变**：共存态走注入的旧值；原生接管态走控制器的同形状桥。
- 不新增窗口全局：桥只复用已存在的 `__pinkieReadingViews` 名字；其余状态是 ChatPage 的 `@state`。
- 无 `MutationObserver`、无 `requestAnimationFrame` 轮询、无 `!important`。
- 注入 CSS 里的 `html:not([data-pinkie-reading-ready])` 后备选择器不迁：原生 Lit 布局初始即渲染正确属性，无需后备。
