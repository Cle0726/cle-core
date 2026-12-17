# K6-15d：laolao-image-viewer 注入对照表

基线：`gh/main@4f2b0a20`。
对照对象：super-pinkie `ui/injections/laolao-image-viewer.js`（58 行），样式来自 `laolao-theme.css` + `laolao-metre-display.css`。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                       | 纯函数可迁？  | cle-core 现状 | 本单落点                                                                                        |
| -------------------------------------------------------------------------------------- | ------------- | ------------- | ----------------------------------------------------------------------------------------------- |
| `viewerId` / `close()`：按 id 移除浮层、解绑 Esc 监听                                  | 状态机        | 无            | `image-viewer-controller.ts` 的 `close()`，宿主执行 DOM 移除                                    |
| `open(source, alt)`：无 source 直接返回；先 close 再建浮层、填 `<img>`、`is-open` 动画 | 状态机 + 文案 | 无            | `open()` 发 `open`/`close` intent，常量 `IMAGE_VIEWER_ID` / `IMAGE_VIEWER_DEFAULT_ALT` 逐字保留 |
| 捕获阶段 document click：只认未修饰左键 + 三个缩略图选择器                             | 是            | 无            | `isPlainLeftClick()` / `IMAGE_VIEWER_TRIGGER_SELECTOR` + 单测；控制器 `handleThumbnailClick()`  |
| `source = image.currentSrc \|\| image.src`、`alt \|\| "碧琪带来的图片"`                | 是            | 无            | `viewerSource()` / `viewerAlt()` + 单测                                                         |
| `preventDefault()` + `stopImmediatePropagation()` 拦截上游打开新窗口                   | 纯契约        | 无            | `IMAGE_VIEWER_CLICK_CONTRACT`（宿主按此调用）                                                   |
| 背景点击 / Esc / 关闭按钮关闭；点击图片本身不关                                        | 部分是        | 无            | `isBackdropClick()` / `handleEscape()` / 控制器 `close()`                                       |
| `window.__laolaoImageViewer = {open, close}`                                           | 否（全局）    | 无            | **不加 window 全局**；读取契约由 `window.Pinkie.enginesSync.imageViewer` 承接                   |
| 浮层 CSS（theme + metre 两套）                                                         | 静态样式      | 无            | `ui/src/styles/chat/image-viewer.css`，原样迁移                                                 |

## 约束

- 零 DOM 构造、零观察器、零 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- 保留原注入的「先 close 再 open」顺序、未修饰左键门槛、currentSrc 优先、默认 alt 文案。

> **2026-12-14 静态补记**：[#805 派图记录](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7434899410) 对应[手动任务 47499141944 的 `chat-basics` 作业](https://github.com/Cle0726/cle-core/actions/runs/47499141944/job/145609025814)。任务的 `head_sha` 是 `main@7a00579a`；[当时的人工回执](https://github.com/Cle0726/super-pinkie/issues/805#issuecomment-7435067543) 另记看过两张图、核对的 ref 为 [#89 末头 `475e3e52`](https://github.com/Cle0726/cle-core/commit/475e3e52daf6d3a1011d1368c4954490d8daf9bf)。本次未取图，不能用任务头推断截图作业的实际检出版本。
>
> 在 `ui/src/` 下，#89 末头已有 `pages/chat/image-viewer-controller.ts`，尚无下述宿主和编号入口。[#404 列车内提交 `00c64b0e`](https://github.com/Cle0726/cle-core/commit/00c64b0ebb0d789c2d9b494e096281848f7db1fa) 新增 `pages/chat/image-viewer-boot.ts`；[#432 末头 `931505da`](https://github.com/Cle0726/cle-core/commit/931505da72c05d7fd7d1d4a3c63dc02a7edf04e2) 把其 blob 从 `59e4291a` 改为 `adb569cd`，随后[合入主线](https://github.com/Cle0726/cle-core/commit/ebc9e00f036157cbc9ee2aa535a2baee16124d5e)。
>
> [#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 新增 `boot/290-image-viewer.ts`。[内核 `5f2814a2`](https://github.com/Cle0726/cle-core/tree/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src) 的宿主及编号入口分别与 #432、#583 合入时的同路径文件一致。旧两图记录不能替代这两处后续接线的验收。
