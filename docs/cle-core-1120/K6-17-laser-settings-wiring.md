# K6-17：激光笔设置（laser-settings）接线对照表

基线：`gh/main@（含新增引擎的当前头）`。对照对象：super-pinkie `ui/injections/laolao-laser-pointer.js`（main，846 行）。

| 注入在页面上实际做的事                                                                                     | cle-core 接线前 | 本单处理                                                                          |
| ---------------------------------------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------- |
| `loadSettings()`：legacy v1 配置在下、v2 配置在上合并；每项 clamp；非法 colour index 回退 0；`glow=0` 保留 | 完全没有        | `loadLaserSettings` + `clampLaserNumber` 逐字复刻，10 个字段与 4 组颜色预设按原值 |
| `TRAIL_MS` / `IDLE_MS`：减少动效时轨迹上限 450ms；空闲时长 `max(1300, trail*0.8)`                          | 完全没有        | `laserTrailMs` / `laserIdleMs` 复刻                                               |
| Canvas 画笔/荧光/放大镜/工具栏绘制与指针事件                                                               | 完全没有        | 本单不接：DOM/canvas 强耦合，留后续视觉切点                                       |

## 兼容与约束

- `laserSettings` 作为引擎加入 `window.Pinkie.enginesSync`；不新增 `window.__*` 全局。
- 不改 CSS、不碰截图基线、不自动点击、不加品牌字样/说明文字。
