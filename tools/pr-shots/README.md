# PR 截图

在 `tools/pr-shots/` 下添加 `.mjs` 场景脚本，路径各段使用字母、数字、`-` 或 `_`。PR 会自动运行新增、修改或重命名的场景；`lib.mjs`、`select-scripts.mjs` 和 `*.test.mjs` 是辅助文件，不会作为场景执行。删除场景不会触发截图。每个场景单独上传 artifact。

脚本可参考 `chat-basics.mjs`：调用 `captureShots`，指定 `name`、`route`、mock gateway `scenario` 和可选的 `setup` 回调。默认捕获 1440、820 宽和 light、dark 两种主题，输出到 `--out` 指定目录；场景应等待关键界面元素后再截图。工作流使用 `node --import tsx <脚本> --out shots` 运行。

工作流合入默认分支后，也可通过 Actions 手动运行，输入完整提交 SHA 和场景路径。截图是 mock 数据下的界面证据，不代替真实网关联调或人工验图。

## 已覆盖的组件场景

`chat-basics.mjs` 只走通用对话，**不会触发专属组件**，所以有界面改动的 PR 用它会漏掉「组件本身是否渲染」。以下场景补上这些盲区：

| 场景               | 覆盖内容                                        |
| ------------------ | ----------------------------------------------- |
| `ask-user.mjs`     | `ask_user` 提问卡（选项、选择按钮）真实渲染     |
| `reading-view.mjs` | 分栏布局下的阅读视图（次窗格隐藏输入区/工具条） |
| `workbench.mjs`    | Workbench 三态：收起 / 展开 / 运行中            |

新增界面组件时，若它不在上述任一场景出现，请补一个同名场景，而不是复用 `chat-basics`。

> 已知未覆盖：**阅读视图**（分栏布局）目前无法在截图环境中稳定复现——布局设置是网关作用域键，mock 网关下未写出，强行 seed 也得不到第二窗格。若后续要补该场景，须先让 mock 环境能稳定写入 `chatSplitLayout`。
