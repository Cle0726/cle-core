# K6-6c 消息操作接线核对（进行中）

核对来源：`super-pinkie` main 的 `ui/injections/laolao-message-actions.js`、同名 CSS 与 `tests/model-failure-ui.test.cjs`；本分支基线 `5c5a8a6cdf73208b26c0b286d131523a89d51011`。状态均指改动前。

| 页面行为                                                           | 改动前状态     | 依据和注意事项                                                                                                      |
| ------------------------------------------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------- |
| 用户消息原文复制                                                   | 完全没有       | 当前用户气泡没有复制操作；复制失败有回退和提示。                                                                    |
| 用户消息编辑、取消、快捷键、提交并重载历史                         | 完全没有       | 使用 `pinkie.chat.edit`，只读会话、频道和运行中不得编辑。                                                           |
| 用户消息版本导航                                                   | 完全没有       | `pinkie.chat.variants`、`pinkie.chat.switch`，禁用边界及忙碌状态，切换后重载并定位。                                |
| 助手重答、按模型重答                                               | 完全没有       | 以前一个用户条目为目标，调用 `pinkie.chat.regenerate`；模型目录来自独立注入。                                       |
| 并排再答                                                           | 完全没有       | 依赖既有 side-by-side 能力及其支持/运行状态。                                                                       |
| 助手按整组复制纯文本或 Markdown                                    | 纯函数有但没接 | `joinMessagesMarkdown`、`markdownToPlainText`；现有按钮仅复制单条 Markdown。                                        |
| 有帮助/不太好及可选备注                                            | 完全没有       | `pinkie.feedback.get`、`pinkie.feedback.record`；需乐观更新、失败回滚与会话隔离。                                   |
| 反馈待提交值覆盖服务端快照                                         | 纯函数有但没接 | `mergePendingRatings`。                                                                                             |
| 消息与历史条目关联、重试重复条目、内部 entry ID                    | 纯函数有但没接 | `matchHistoryItem`、`entryIdOf`；须保留歧义拒绝与重复发送取末条行为。                                               |
| 文本提取                                                           | 纯函数有但没接 | `extractMessageText`；编辑和用户复制需保留原始内容。                                                                |
| 子代理/人格只读、主代理解析、运行中禁用                            | 纯函数有但没接 | `isReadonlySessionKey`、`agentIdFromSessionKey`、`isChatPaneBusy`；频道只读须另接会话资料。                         |
| 并排能力探测                                                       | 纯函数有但没接 | `isSideBySideSupported`，并排运行状态也影响忙碌判断。                                                               |
| 最后一条失败气泡解释、原始错误与换模型重发                         | 完全没有       | `pinkie.model.failure`、`sessions.patch`、`pinkie.chat.regenerate`；busy 不推荐换模型。模型短名 helper 已有但未接。 |
| 操作菜单、焦点、Escape/点击外部关闭、toast                         | 完全没有       | 不应沿用 DOM 观察器或自动点击。                                                                                     |
| 按会话加载元数据、处理会话切换和过期请求                           | 完全没有       | 原脚本在历史长度改变后加载，异步结果须校验会话。                                                                    |
| 操作行和弹层的布局、悬停、暗色、缩减动画、隐藏原复制按钮及无效时间 | 完全没有       | 样式在同名 CSS；迁入时要和实际产品截图逐项比较。                                                                    |
| 助手展开画布及单条 Markdown 复制                                   | 已接           | 上游原生按钮；不足以代替整组复制菜单或上述操作。                                                                    |

新增组件测试先记录用户消息复制入口缺失；当前预期为红，尚未完成生产接线和截图验收，不能删除注入。
