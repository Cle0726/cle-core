# K6-15a：laolao-desktop-apps 注入对照表

基线：`gh/main@4f2b0a20`。
对照对象：super-pinkie `ui/injections/laolao-desktop-apps.js`、`laolao-desktop-apps.css`。
注入行数：238 + 34。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                                      | 纯函数可迁？              | cle-core 现状 | 本单落点                                                                           |
| ----------------------------------------------------------------------------------------------------- | ------------------------- | ------------- | ---------------------------------------------------------------------------------- |
| `hasNative()`：判断 webkit/pywebview 原生通道                                                         | 否（平台探测）            | 无对应        | `isNativeAppsHost()` 辅助，保留读取 `window.webkit/pywebview` 契约                 |
| `request/rpcOk`、`native/nativeOk`：网关 RPC + `ok:false` 抛中文错                                    | 否（I/O）                 | 无            | 注入式 `gateway`/`native` 依赖，由控制器调用                                       |
| `appName(item)`：去 `.html` 后缀、trim、兜底「作品」                                                  | 是                        | 完全没有      | `apps-name.ts` 纯函数 + 单测                                                       |
| `drawIcon(name)`：名字 hash 选 6 色调色板、画布 256×256 首字图标、data URL 校验                       | 部分是（hash/color 可纯） | 完全没有      | `apps-name.ts` 的 `iconColorForName`/`iconGlyphForName` + 单测；canvas 留在控制器  |
| `permissionRows`：联网 origin 与文件勾选，默认都不勾；`__files__` 标记                                | 纯读取函数可迁            | 完全没有      | `pickPermissions()` 纯函数（输入勾选的 value 数组 → `{network,files}`）+ 单测      |
| `modal`/`nameBox`：装到桌面/卸载确认弹层，Esc/Enter/取消，40 字名字上限                               | 否（DOM）                 | 无            | 控制器发出描述性 intent，让宿主弹层；不复制 DOM                                    |
| `install()`：forArtifact → needs → 名字框 → install RPC → native installApp → 失败回滚 remove → toast | 否（编排）                | 完全没有      | `DesktopAppsController.install()` 编排，注入式依赖；回滚顺序同注入                 |
| `pinkie:art-viewer` 事件：作品预览里插入「装到桌面」按钮，已装改文案                                  | 否（DOM 事件）            | 无对应        | 控制器 `handleArtifactViewer()` 接收 `{item,actions}`，返回是否插入/文案；宿主接线 |
| `uninstall()`：native uninstallApp → apps.remove → 移除行 → toast                                     | 否（编排）                | 无            | `uninstall()` 编排，顺序同注入                                                     |
| `update()`：apps.update → native installApp → 新 origins 提示 → 重绘                                  | 否（编排）                | 无            | `update()` 编排                                                                    |
| `paintList()`：apps.list → 每行「第 N 版 · 可以联网(N) · 能读文件」/「作品有新版本…」                 | 文案纯函数                | 无            | `appRowNote()` 纯函数 + 单测；控制器只管流程                                       |
| `mount()`/`pinkie:settings-ready`：设置里「已装的应用」卡片插到 footer 前                             | 否（DOM）                 | 无对应        | 控制器 `mount()` 返回描述性 view model；宿主决定 DOM 落点                          |
| CSS：弹层名字框/权限行、设置列表行、主按钮对比度变量、Metre 适配                                      | 静态样式                  | 无            | 迁移到 `desktop-apps.css`；原样保留视觉规则，不改颜色/尺寸                         |

## 约束

- 不加 DOM 观察器、不加 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- 跨模块只走既有 `window.Pinkie.enginesSync`，不新增全局。
- 注入保留的读取桥（`window.__laolaoSidebar?.gwRequest`、`window.pinkieNative`、`pinkie:art-viewer`、`pinkie:settings-ready`）在本单只**读取**，不覆盖、不改写。
- 纯函数先迁配红→绿单测，再接控制器；控制器注入所有 I/O 和宿主回调，自身不碰 DOM。

> **2026-12-14 静态补记**：上表 `appName(item)` 一行写的 `apps-name.ts` 不是实际文件名。[#74 · `9d57601e`](https://github.com/Cle0726/cle-core/commit/9d57601e519ac81ad35d8f67324a8d03b8b4d756) 的名称函数是 [`appNameForArtifact`](https://github.com/Cle0726/cle-core/blob/9d57601e519ac81ad35d8f67324a8d03b8b4d756/ui/src/pages/chat/desktop-apps-name.ts#L32-L39)，在内核 `5f2814a2` 仍位于 [`ui/src/pages/chat/desktop-apps-name.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/desktop-apps-name.ts#L32-L39)。
>
> 它先去掉标题末尾的一个 `.htm` 或 `.html`（不分大小写），再去掉首尾空白，空结果用“作品”。[原测试](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/pages/chat/desktop-apps-name.test.ts#L11-L18)保留了这个顺序。合成例：`Game.HTM` 得到 `Game`；末尾再加一个空格，结果反而是 `Game.HTM`。
>
> 只核对固定源码和合成标题，未读取真实作品或操作桌面，不代表应用验收。
