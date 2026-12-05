# K6-17：图标（icons）接线对照表

基线：`gh/main@dd066db7`。对照对象：super-pinkie `ui/injections/laolao-icons.js`（main，51 行）+ `laolao-icons.css`（94 行，本单不改）。

| 注入在页面上实际做的事                                                                                                                 | cle-core 接线前                                                                         | 本单处理                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `window.PinkieIcons.markup(name)` 返回 24 网格 `svg.pinkie-ic[data-pinkie-ic]`，未知名返回空串                                         | 完全没有（`ui/src/components/icons.ts` 是 Lit TemplateResult 的另一套图标，无同名 API） | `pinkie-icons.ts` 的 `pinkieIconMarkup` 逐字复刻九个图标路径与标记类（`pk-balloon` / `pk-twinkle` / `pk-cherry` 等）              |
| `window.PinkieIcons.node(name)` 返回 SVG 元素，未知名返回 null                                                                         | 完全没有                                                                                | `pinkieIconNode` 复刻，含 `document` 可用性守卫                                                                                   |
| `window.PinkieIcons.names`（冻结名字数组）                                                                                             | 完全没有                                                                                | `PINKIE_ICON_NAMES` / `PINKIE_ICONS` 冻结对象复刻                                                                                 |
| 跨模块只读调用：session-list、session-tools、sidebar、link-viewer、laser-pointer、classic-shell 都用 `window.PinkieIcons?.markup/node` | 注入侧仍在工作                                                                          | `pinkie-icons-boot.ts` 在 `main.ts` 启动时**非破坏性**安装 `window.PinkieIcons`；若 legacy 对象已存在一律不覆盖，读取契约逐字保留 |

## 兼容与约束

- 不改 `laolao-icons.css` 或任何 cle-core CSS；`pinkie-ic` / `pk-*` 类名与注入一致，视觉零差异。
- `pinkieIcons` 作为引擎加入 `window.Pinkie.enginesSync`；安装 `window.PinkieIcons` 只为非破坏性兼容桥，不新增 `window.__*` 全局。
- 不自动点击、不加品牌字样/说明文字、不碰截图基线。
