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

> **2026-12-14 静态补记**：上表「本单」指 [#105 · `0be5e3eb`](https://github.com/Cle0726/cle-core/commit/0be5e3ebaa4305022ef66913f8e2b29fae5f8125)。[#402 · `8fe2afcc`](https://github.com/Cle0726/cle-core/commit/8fe2afcc862b8fd3b223801fa812c8984833a9c1) 已加入平台启动模块，[当时由 `main.ts` 直接调用](https://github.com/Cle0726/cle-core/blob/8fe2afcc862b8fd3b223801fa812c8984833a9c1/ui/src/main.ts#L29-L30)。上表「DOM 清理仍留注入侧」「不新装」不能当作此后的状态。
>
> [#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 改用统一注册。内核 `5f2814a2` 的 [`main.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/main.ts#L19-L20) 经 [按文件名排序的注册表](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/registry.ts#L17-L44) 接到 [`250-platform-surface.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/250-platform-surface.ts)。[原生模块](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/platform-surface-boot.ts#L49-L85) 在缺少 `document` 或目标对象已有自有属性 `__pinkieSurface` 时直接返回；否则会定义该字段，并尝试清理旧的 `data-pinkie-lite` 属性和 `#pinkie-lite` 元素。
>
> 只核对 Git 和源码，未运行应用、探测设备或验证实际清理效果，不能据此删除旧注入。
