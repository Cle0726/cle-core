# K6-17：动效偏好（motion-preference）接线对照表

基线：`gh/main@f47e01a1`。对照对象：super-pinkie `ui/injections/laolao-motion-preference.js`（main，122 行）。

| 注入在页面上实际做的事                                                                                                              | cle-core 接线前 | 本单处理                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `resolve(text)`：把 `prefers-reduced-motion` 查询按 App 的「减少动效」开关改写成恒真 `(min-width:0px)` 或恒假 `(max-width:0.001px)` | 完全没有        | 纯函数 `rewriteReducedMotionQuery` + `isReducedMotionQuery` 逐字复刻，支持 bare/reduce/no-preference 三种形式、多处出现与大小写 |
| 覆盖 `window.matchMedia`、改写 CSSOM @media 规则、DOM observer、CSS 规则回调、storage 事件与 `window.__pinkieMotion` 桥             | 完全没有        | 本单不接：与视觉/全局桥强耦合，留待视觉切点；不改任何 CSS                                                                       |

## 兼容与约束

- `motionPreference` 作为引擎加入 `window.Pinkie.enginesSync`；不改 `window.__pinkieMotion` 读取桥、不新增 `window.__*` 全局。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。
