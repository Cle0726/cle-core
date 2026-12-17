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

> **2026-12-14 静态补记**：[#91 · `ce93b464`](https://github.com/Cle0726/cle-core/commit/ce93b464c381b27dcaa9b101e88090a9fe00ed4b) 当时在 `main.ts` 直接调用登记函数。[#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 将调用移到 [`070-token-format.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/070-token-format.ts#L2-L6)。
>
> 对已有的普通 `Pinkie` 对象，[产品旧注入](https://github.com/Cle0726/super-pinkie/blob/17fe08c00d49b388a9d144aaf3c8fec5febaac88/ui/injections/laolao-token-format.js#L25-L26) 看 `tokenFormat` 的值是否为假值；[内核](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/lib/token-format-boot.ts#L19-L25) 看它是不是自有属性。合成例：自有属性的值为 `null` 时，旧侧的登记条件成立，内核则直接返回 `false`。
>
> 这里只比较条件，未执行赋值或启动应用，不能据此推断实际加载顺序、哪个实现生效或旧注入可删。
