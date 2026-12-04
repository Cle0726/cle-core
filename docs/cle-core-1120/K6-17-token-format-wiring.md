# K6-17：数字格式（token-format）接线对照表

基线：`gh/main@dd066db7`。对照对象：super-pinkie `ui/injections/laolao-token-format.js`（main，27 行）。

| 注入在页面上实际做的事                                                                           | cle-core 接线前                                                                                                                  | 本单处理                                                                                                          |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `tokens(n)`：null/undefined/NaN/负数 → null；<1000 原样四舍五入；k/M 最多一位小数、整数不带 `.0` | `format.ts:formatTokens` 语义不同：null → `"0"`、`1e6` → `"1.0M"`；`formatCompactTokenCount` 已经 trim `.0` 但 null 参数签名不同 | `token-format.ts` 逐字复刻注入语义，不改既有 `formatTokens` / `formatCompactTokenCount`（避免影响现有调用点像素） |
| `percent(ratio)`：null/undefined/NaN → null，否则 `Math.round(v*100)+'%'`                        | 没有同名 API                                                                                                                     | `tokenFormatPercent` 复刻                                                                                         |
| `window.Pinkie.tokenFormat` 冻结桥（仅 `tokens`/`percent`）                                      | 不存在                                                                                                                           | `token-format-boot.ts` 在 main.ts 启动时非破坏性安装；foreign bridge 不覆盖                                       |

## 兼容与约束

- 不改任何组件调用点、不改 CSS、不碰截图基线；`tokenFormat` 作为引擎加入 `window.Pinkie.enginesSync`，无 `window.__*` 全局。
- 不自动点击、不加品牌字样/说明文字。
