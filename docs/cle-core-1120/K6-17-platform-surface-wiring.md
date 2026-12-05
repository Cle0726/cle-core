# K6-17：平台表面探测（platform-surface）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-platform-surface.js`（main，20 行）。

| 注入在页面上实际做的事                                                                                     | cle-core 接线前 | 本单处理                                                                                                         |
| ---------------------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------- |
| 读 WebGL renderer（`WEBGL_debug_renderer_info`）判 swiftshader / basic render driver / llvmpipe / software | 完全没有        | 纯函数 `classifyRenderer` 逐字复刻分类（大小写不敏感），renderer 字符串由调用方探测后传入；`lite` 恒 false       |
| 无 WebGL / 异常 → `{software:true, renderer:"unavailable", lite:false}`                                    | 完全没有        | 纯函数覆盖 null/undefined 分支                                                                                   |
| 移除旧 `data-pinkie-lite` 属性与 `#pinkie-lite` 缓存元素                                                   | 完全没有        | 常量 `PLATFORM_SURFACE_LITE_ATTRIBUTE` / `PLATFORM_SURFACE_LITE_ELEMENT_ID` 落地；DOM 清理仍留注入侧，避免改视觉 |

## 兼容与约束

- `platformSurface` 作为引擎加入 `window.Pinkie.enginesSync`；不新装 `window.__pinkieSurface` 全局（注入侧继续自己安装、供旧脚本读）。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。
