# K6-15：链接查看器接线对照表

基线：`gh/main@4f2b0a20`。对照对象：super-pinkie `ui/injections/laolao-link-viewer.js`（main，378 行）。

| 注入在页面上实际做的事                                                                                                                                           | cle-core 接线前                                                       | 本单处理                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 拦截聊天/markdown 内容里的外链点击（capture，抢在 `target=_blank` 前）；跳过 `#`/mailto/tel/javascript/data，跳过修饰键点击，相对地址只在附件卡里按页面 URL 解析 | 完全没有：`markdown.ts` 给外链加 `target=_blank` 但没有链接工作区委托 | 纯函数 `classifyLinkHref` / `isModifierClick`（`link-viewer.ts`）；`link-viewer-controller.ts` 经 `chat-pane.ts` 现有 capture click 监听器委托，无新观察器、无新全局 |
| 点击链接依次尝试原生浏览器工作区（WKWebView messageHandler / Windows pywebview bridge）、Windows 系统浏览器（`open_external`，仅 http(s)）、iframe 预览          | 完全没有                                                              | 纯函数 `resolveLinkOpenMode` 复刻三段分支；controller 只读注入的 bridge 访问器（`window.webkit` / `window.pywebview` 只读），不改桥名                                |
| iframe 预览弹窗、5 秒加载超时切 fallback、复制网址、`↗ 在浏览器打开`、Escape 关闭                                                                                | 完全没有（不在聊天 DOM 里，切模式/会话不重建）                        | 纯状态机 `nextEmbedView` + `EMBED_TIMEOUT_MS=5000` 落地；弹窗 DOM/CSS 仍留注入侧，等 K6-15d 视觉切点再迁，避免改 CSS 影响截图基线                                    |
| 工作区 rail 的地球入口（定时器 1500ms 重挂）、视频「在侧栏打开」按钮                                                                                             | `chat-session-workspace.ts` 自己渲染 rail，无 globe 入口              | 本单不接：rail DOM 与模式状态强耦合，留待切点统一处理，不新增 `setInterval`                                                                                          |

## 兼容与约束

- 注入侧 `window.__pinkieLinkViewer`/`window.Pinkie.linkViewer` 若存在视为 legacy 接管，controller 全程 no-op，零副作用；legacy 移除后原生委托自动生效。
- 跨模块暴露走 `window.Pinkie.enginesSync.linkViewer`（新增第 13 个引擎，冻结 manifest），不加 `window.__*` 全局。
- 不自动点击、不加品牌字样/说明文字、不改 CSS、不碰截图基线；视觉与原注入一致（注入继续渲染弹窗）。
