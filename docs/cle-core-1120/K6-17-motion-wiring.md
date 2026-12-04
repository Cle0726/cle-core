# K6-17：动效计时（motion）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-motion.js`（main，133 行）。

| 注入在页面上实际做的事                                                   | cle-core 接线前 | 本单处理                                                                           |
| ------------------------------------------------------------------------ | --------------- | ---------------------------------------------------------------------------------- |
| `updateProgress` 单调进度钳制到 0–100（四舍五入，非数字按 0）            | 完全没有        | 纯函数 `clampProgress` 复刻（Infinity→100 与注入一致）；WeakMap 单调状态仍留注入侧 |
| `displayedProgress` 从 `scaleX()` / `matrix()` / `matrix3d()` 反读百分比 | 完全没有        | 纯函数 `transformScalePercent` 复刻，clamp 到 0..100，无法解析返回 null            |
| `stable(check, duration)`：条件须持续保持一段时间才算稳定                | 完全没有        | 纯函数 `stableAfter(duration)` 复刻闭包判定（now + holding → boolean）             |
| Web Animations 帧生成、图片预载、reduced-motion 判定                     | 完全没有        | 本单不接：DOM/动画 API 强耦合，留待动效子系统整体迁移                              |

## 兼容与约束

- `motionTiming` 作为引擎加入 `window.Pinkie.enginesSync`；不新增 `window.__*` 全局、不改 `window.PinkieMotion` 读取桥。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。
