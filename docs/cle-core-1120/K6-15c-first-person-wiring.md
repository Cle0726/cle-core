# K6-15c：laolao-first-person 注入对照表

基线：`gh/main@4f2b0a20`。
对照对象：super-pinkie `ui/injections/laolao-first-person.js`（196 行）。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                         | 纯函数可迁？       | cle-core 现状 | 本单落点                                                                                                                                    |
| ---------------------------------------------------------------------------------------- | ------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `KEEP_WORDS` 词组白名单 + `KEEP` 正则；`PROTECTED` 排除代码块/链接/网址/引号/路径/文件名 | 是（整个规则块）   | 无            | `first-person.ts` 从 `// --- first-person rules begin --- … end ---` 逐字搬入（含 `renderFirstPerson`）                                     |
| `replaceLine` / `replacePlain`：独立「我」→「碧琪」，同句已说名字时省主语                | 是                 | 无            | 同上规则块 + 9 个单测；8 组样例与原注入 vm 求值逐字一致                                                                                     |
| `renderFirstPerson(value)`：跳过非字符串/无「我」/受保护片段                             | 是                 | 无            | `renderFirstPerson` / `renderFirstPersonText` + 单测                                                                                        |
| `isMetre()`：`document.documentElement[data-laolao-mode]`                                | 否（DOM）          | 无            | 控制器 scope 的 `mode` 字段，Metre 时不 apply                                                                                               |
| `SPEECH` / `SKIP` / `TOOL_GROUP` / `betweenRules` / `PATHLIKE`：节点是否碧琪说话         | 部分是（祖先判断） | 无            | `first-person-controller.ts` 的 `isFirstPersonSpeech` / `isPathLikeLinkText`（宿主喂祖先元数据）                                            |
| TreeWalker + MutationObserver + `pinkie:desk-conversation-rendered` 监听                 | 否（观察器）       | 无            | **不迁**：按派单规矩不加 DOM 观察器；宿主在自身更新周期喂 scope 与文本                                                                      |
| `window.__pinkieFirstPerson` / `renderedNodes` 回滚映射                                  | 否（全局）         | 无            | **不新增 window 全局**；原注入留给别处读的 `{render, renderTree}` 由 `window.Pinkie.enginesSync.firstPerson.renderFirstPerson` 承接读取契约 |

## 约束

- 规则块与注入逐字一致（不是重写），避免行为漂移；metre 关闭替换。
- 零 DOM 观察器、零 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- 与 `services/first-person-renderer` 的后端规则语义一致（本单只迁 UI 显示层那份）。
