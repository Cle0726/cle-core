# PR 截图

在 `tools/pr-shots/` 下添加 `.mjs` 场景脚本，路径各段使用字母、数字、`-` 或 `_`。PR 会自动运行新增、修改或重命名的场景；`lib.mjs`、`select-scripts.mjs` 和 `*.test.mjs` 是辅助文件，不会作为场景执行。删除场景不会触发截图。每个场景单独上传 artifact。

脚本可参考 `chat-basics.mjs`：调用 `captureShots`，指定 `name`、`route`、mock gateway `scenario` 和可选的 `setup` 回调。默认捕获 1440、820 宽和 light、dark 两种主题，输出到 `--out` 指定目录；场景应等待关键界面元素后再截图。工作流使用 `node --import tsx <脚本> --out shots` 运行。

工作流合入默认分支后，也可通过 Actions 手动运行，输入完整提交 SHA 和场景路径。截图是 mock 数据下的界面证据，不代替真实网关联调或人工验图。

## 已覆盖的组件场景

`chat-basics.mjs` 只走通用对话，**不会触发专属组件**，所以有界面改动的 PR 用它会漏掉「组件本身是否渲染」。以下场景补上这些盲区：

| 场景            | 覆盖内容                                        |
| --------------- | ----------------------------------------------- |
| `ask-user.mjs`  | `ask_user` 工具调用与工具结果在对话中的真实渲染 |
| `workbench.mjs` | Workbench 面板：默认态 + 运行中（运行状态条）   |

新增界面组件时，若它不在上述任一场景出现，请补一个同名场景，而不是复用 `chat-basics`。

### 已知无法自动截图的态

- **阅读视图（分栏）**：`chatSplitLayout` 是网关作用域设置，`pinkie` 模式的 init 脚本每次导航都会重写两个 settings 键，场景内种下的布局会被覆盖；且 `pinkie` 模式由注入了 socket shim 的打包产物直接服务，mock 网关下对话内容不稳定出现。宽屏 bare 模式可复现两窗格（已验证 1440 出图），但没有稳定可靠的方式在 CI 的 pinkie 模式下做到。
- **注入版 ask-user 提问卡**：卡片由碧琪注入按「未回答的 ask_user 工具结果」还原，需要真实工具闭环；截图环境给不出该状态，故 `ask-user.mjs` 只断言原生工具步骤渲染。

这两类界面改动目前需要**人工验图**，而不是等自动化场景。

## `metre-web-suite.mjs`：独立应用，不走上面这套机制

`apps/metre-web`（Metre 独立前端）的 §5.3 场景夹具（`?scenario=<id>`）和组件画廊
（`?gallery=1`）由 `metre-web-suite.mjs` 单独截图，**不经过 `captureShots`/`lib.mjs`
的 mock 网关，也不会被上面「新增 `.mjs` 场景脚本自动触发 PR 截图」那条机制接管**——
它需要先有一份已构建的 `dist/metre-web`，针对的是一个纯静态、不连网关的场景渲染路径
（见 `apps/metre-web/src/main.ts` 的 `bootstrapScenario`/`bootstrapGallery`），跟
Control UI 的对话场景是两套不同的渲染体系。

用法：

```bash
cd apps/metre-web && node ../../node_modules/vite/bin/vite.js build   # 先构建 dist/metre-web
node tools/pr-shots/metre-web-suite.mjs --out <输出目录> --dist dist/metre-web \
  [--scenarios mw-home-recap,mw-split-board] [--gallery] \
  [--viewports wide,compact,narrow] [--themes day,night]
```

省略 `--scenarios` 默认截全部 12 个 §5.3 场景；加 `--gallery`（可与 `--scenarios` 同时
给）额外截组件画廊。省略 `--viewports`/`--themes` 默认只截 `wide` 宽屏、`day`+`night`
两种主题。每张图命名为 `<场景id>-<主题>-<视口label>.png`（画廊为 `gallery-<主题>.png`），
`--out` 目录下的 `report.json` 记录所有页面/控制台错误，有错误时进程以非零码退出。
只支持 `--browser chromium`（仓库截图红线）。
