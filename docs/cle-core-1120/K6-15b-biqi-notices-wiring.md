# K6-15b：laolao-biqi-notices 注入对照表

基线：`gh/main@4f2b0a20`。
对照对象：super-pinkie `ui/injections/laolao-biqi-notices.js`（303 行）。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                    | 纯函数可迁？       | cle-core 现状 | 本单落点                                                                                      |
| ----------------------------------------------------------------------------------- | ------------------ | ------------- | --------------------------------------------------------------------------------------------- |
| `RULES[28]` + `PLAIN[28]` 规则表，按优先级匹配报错文本                              | 是（整个表）       | 完全没有      | `biqi-notices.ts` 的 `BIQI_NOTICE_RULES` / `BIQI_PLAIN_REPLIES`，逐字复制 28 条               |
| `clean(raw)`：去 `Logs: openclaw logs --follow` 尾巴和开头 ⚠️/❌                    | 是                 | 无            | `cleanNoticeText()` + 单测                                                                    |
| `translate(raw, {fallback, mode})`：CJK 早退、规则匹配、内插数字、专用 fallbacks    | 是                 | 无            | `translateBiqiNotice()` + 单测（碧琪/Metre 双声、内插、优先级）                               |
| `isMetre()`：`document.documentElement[data-laolao-mode=metre]`                     | 否（DOM）          | 无            | 控制器 `getMode?.()` 注入；宿主决定当前模式                                                   |
| STYLE 内联样式表（原文按钮/折叠文字/重复横幅隐藏）                                  | 静态样式           | 无            | `ui/src/styles/chat/biqi-notices.css`，去新增 `!important`（选择器已足够特异）                |
| `attachRaw(host, raw)`：`原文` 按钮 + 折叠 span，点击切换                           | 否（DOM）          | 无            | 本单只返回 `raw` + `text` 决策；宿主渲染按钮与折叠                                            |
| `textNodesOf` / `rewrite`：TreeWalker 扫文字节点、首个放译文、其余清空              | 否（DOM）          | 无            | 不迁 DOM 写法；控制器只输出纯决策（key → text/raw/hideDuplicate）                             |
| `NOTICE_SELECTOR` + `handleNotice`：错误框/横幅扫描，`data-pinkie-dup` 去重         | 部分是（去重判断） | 无            | `isBiqiModelFailure()` / `isBiqiFailureCardText()` 纯函数；`plan()` 返回 `hideDuplicate` 布尔 |
| `handleBubble`：只认 ⚠️ 开头的网关系统消息；Agent failed before reply 才用 fallback | 部分是（门控）     | 无            | `isBiqiWarningBubble()` / `isBiqiAgentFailedBubble()` + 单测                                  |
| DOM MutationObserver + `setTimeout(flush, 16)` 增量扫描                             | 否（观察器）       | 无            | **不迁**：按派单规矩不加 DOM 观察器；由宿主在自身更新周期调用 `plan()`/`planAll()`            |
| `window.__pinkieBiqiNotices` / `window.__pinkieBiqiTranslateNotice` 全局            | 否（全局）         | 无            | **不新增 window 全局**；纯函数走 `window.Pinkie.enginesSync.biqiNotices` 桥                   |

## 约束

- 零 DOM 观察器、零 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- 注入原来给别处读的 `window.__pinkieBiqiTranslateNotice` 读取契约：由共享桥 `window.Pinkie.enginesSync.biqiNotices.translateBiqiNotice` 承接（同函数签名）。
- 规则表、文案、优先级与原注入逐字一致；Metre 下标一一对应。

> **2026-12-14 静态补记**：上文“本单”指 [#78 · `bf6e2c45`](https://github.com/Cle0726/cle-core/commit/bf6e2c45d2a05f4077ea99e29a64021f3b6e1a46)。[#535 末头 · `c2ae8699`](https://github.com/Cle0726/cle-core/commit/c2ae869960252e996c869ee87d6512f2ddd07c7b) 是列车内提交 [`701d6ee9`](https://github.com/Cle0726/cle-core/commit/701d6ee9084e6cad8ef85e6cd7008c5c89c743c1) 的第二父提交；从 [#625 主线合入 · `0a372e9e`](https://github.com/Cle0726/cle-core/commit/0a372e9e2b6fd8bedac6801a7957ae43c38a0116) 的第二父提交 [`b3928a28`](https://github.com/Cle0726/cle-core/commit/b3928a283dcb33cfa9a0847cc422d313d257baed) 沿第一父回溯 4 步即到该列车内提交。两单的合并时间戳与父链顺序相反，归档按父链。
>
> 按 #535 末头、列车内提交、#625 主线合入的顺序，`ui/src/main.ts` 的 blob 分别是 `057407f2`、`51cb675f`、`5b1f13f7`；`ui/src/pages/chat/biqi-notices-boot.ts` 则三处均为 `fc2a42be`。
>
> [#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 后来新增 `ui/src/boot/350-biqi-notices.ts`。[内核 `5f2814a2`](https://github.com/Cle0726/cle-core/tree/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src) 的宿主文件和编号入口分别与 #625、#583 的同路径文件一致。仅核 Git 路径与父链，未验证运行时行为。
