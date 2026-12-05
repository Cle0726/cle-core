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
