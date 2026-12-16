# K6-26：侧栏壳皮肤层（surface skin）对照表

基线：`gh/main@72eb7769` 时代。对照对象：super-pinkie `ui/injections/laolao-sidebar-surface.css`（310 行，皮肤层部分）+ `laolao-sidebar.css` 的皮肤相关规则。

**拆段边界（协调者 15:2x 指定）**：autohide 行为归 kx2，side-layout 布局归 kx7；本单**只做 surface 皮肤层**，不碰那两块。

| 注入里实际做的事                                                                | 本单落点                                                | cle-core 原状态                                                  |
| ------------------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------- |
| 侧栏底：一层薄雾 + 竖向淡出，不画硬边框、不叠玻璃                               | `sidebar-surface.css` 的 `.sidebar` / `.shell-nav`      | main `layout.css` 用 `color-mix(bg/panel)` 实底 + `border-right` |
| 右边用一道极淡的光渐隐代替画线                                                  | `.sidebar::after`                                       | 无（main 是 `border-right: 1px`）                                |
| 品牌/导航/底栏各层去掉边框、填充、额外玻璃                                      | `:is(.sidebar-shell, .sidebar-brand, .nav-section, …)`  | main 各层有各自 bg/border                                        |
| 概览/更多两行安静入口、30px 高、13px、无分隔线                                  | `.nav-item` / `.nav-section--more`                      | main 无此收敛                                                    |
| 会话行：透明圆角、无边框、无位移                                                | `.sidebar :is(.sidebar-recent-session, .nav-item)`      | main 用 hover 背景色块                                           |
| 当前会话：白色小卡片 + 左侧会「长高」的 3px 光点（0 → 14px）                    | `.sidebar-recent-session--active` + `::before`          | main 只有 `accent-subtle` 底色，无光点                           |
| 悬停滑动柔光层（位置由宿主移动，不靠观察器）                                    | `.sb-glide`                                             | 无                                                               |
| 底栏只有图标，悬停浮起 1px                                                      | `.sidebar-shell__footer` / `.sidebar-footer-icon:hover` | main 有各自图标底                                                |
| 主题 token：`--sb-ink` / `--sb-muted` / `--sb-hover` / `--sb-active` / 状态四色 | `:root` 变量                                            | 完全没有（`grep` 0 命中）                                        |
| 收起侧栏的滑出/把手/感应区                                                      | **不迁**（归 kx2 autohide）                             | —                                                                |
| `grid-template-columns` 布局改写                                                | **不迁**（归 kx7 side-layout）                          | —                                                                |

> 后续补记：上表保留 #155 的分工。#727 将经典聊天的 [238px 侧栏列宽](https://github.com/Cle0726/cle-core/blob/6c66f89aca68606c86d2ced0e1b21229ebe78974/ui/src/styles/sidebar-surface.css#L107-L120) 列为 [`sidebar-surface` 的原生规则](https://github.com/Cle0726/cle-core/blob/6c66f89aca68606c86d2ced0e1b21229ebe78974/ui/src/styles/sidebar-surface.test.ts#L100-L114)，并补了[对应断言](https://github.com/Cle0726/cle-core/blob/6c66f89aca68606c86d2ced0e1b21229ebe78974/ui/src/styles/sidebar-surface.test.ts#L236-L251)，不代表通用布局也迁到这里。该规则仅适用于视口 ≥ 1101px 的展开侧栏，排除自动隐藏、工作区分栏、停靠、浏览器工作区，以及带 `data-laolao-plain-composer` 或 `data-r2-off` 的页面。

## 约束（全部有测试守）

- **无 `!important`**、**无 `light-dark()`**、**无品牌词/说明文字** —— 三条都由 `sidebar-surface.test.ts` 断言。
- token 走 cle-core 主题变量（`--accent` / `--panel` / `--text-strong` / `--muted` / `--bg-hover`），不写死 Pinkie 的色值。
- 只碰应用侧栏（`.sidebar .sidebar-recent-session…`），不碰 `.chat-workspace-rail`（另一块表面）。
- 无观察器、无新全局；`.sb-glide` 只提供样式，移动由宿主组件负责。

## 待办（本单之外）

- 视觉验收要碧琪截图（1440/820 × light/dark + settings + skills 共 6 张），须在 escalate 写明截图 run 号与 **screenshot job 的 checkout ref**（不是 run.head_sha）。
- `tool-rows.css` 的 `.chat-group--timeline-step` 微补丁归 kx6。
