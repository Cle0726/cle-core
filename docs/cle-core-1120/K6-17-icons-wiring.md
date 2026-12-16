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

> **2026-12-14 静态补记**：`main.ts` 直接调用 `installPinkieIcons`、未改 CSS，都是 [#90 · `9bd0b81c`](https://github.com/Cle0726/cle-core/commit/9bd0b81cdc8df6086dab2a7deb93b9b09943c5ae) 当次的情况。[#583 · `fc38454c`](https://github.com/Cle0726/cle-core/commit/fc38454c28f7f860cbe152efa06ccda9bb4859e1) 把调用移到 [`ui/src/boot/240-pinkie-icons.ts`](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/240-pinkie-icons.ts#L3-L7)。
>
> 独立样式表 `ui/src/styles/boot/824-pinkie-icons.css` 随 [#527 原头 `f245fb71`](https://github.com/Cle0726/cle-core/commit/f245fb71f627cca040d1aed74824f012e394a2ba)，经 [`69aeab87`](https://github.com/Cle0726/cle-core/commit/69aeab87965acbff4f95bed0fc6cc23d7553b7ba) → [`770ea2a8`](https://github.com/Cle0726/cle-core/commit/770ea2a8ad793401d77c908b8aaa17dd9cb88af0) 进入 [#763 · `7305835c`](https://github.com/Cle0726/cle-core/commit/7305835ce6fb48d3b58eec8c68ba28b2fd03838c)。顺序按 Git 父链，不按 PR 合入时间戳。
>
> 在内核 `5f2814a2`，[入口](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/main.ts#L19-L20) 调用登记器，[两条路径规则](https://github.com/Cle0726/cle-core/blob/5f2814a2f24b8ea06822824b094042c30e46328e/ui/src/boot/registry.ts#L32-L40) 分别覆盖上述脚本和样式表。只核静态登记，未运行或比图，不能据此认定视觉一致或可删旧注入。
