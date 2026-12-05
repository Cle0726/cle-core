# K6-15：技能安装卡片接线对照表

基线：`gh/main@4f2b0a20`（含 #72/#76 合入）。对照对象：super-pinkie `ui/injections/laolao-skill-install.js` / `.css`。**这是聊天/技能页里的展示卡，和 K7 后端 `services/skill-install/*` 是完全不同的东西**，本单只迁 UI 半边。

| 注入里实际做的事                                                       | 纯函数                                                       | cle-core 原状态                                 | 本单落点                                                                                                                                    |
| ---------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 仓库地址输入 + 「预览 / 安装 / 取消」三按钮                            | `normalizePreview` / `statusText` / `SKILL_INSTALL_MESSAGES` | 完全没有                                        | `skill-install-helpers.ts` → `skill-install-controller.ts` → `skill-install-card.ts`                                                        |
| 调 `pinkie.skills.installPreview({url})` 读文件清单与技能列表          | 无（网关副作用）                                             | cle-core 无此 RPC（K7 后端在碧琪仓库）          | 控制器注入 `request`，由 SkillsPage 的 gateway client 调用                                                                                  |
| 文件清单里脚本行高亮 + 「脚本」徽章                                    | `isScriptFile`                                               | 完全没有                                        | Lit 模板按 `isScript` 加 `pk-skill-install__file--script` 类                                                                                |
| 技能复选框默认全选、`installConfirm({token, skills})`                  | `pickedSkillNames`                                           | 完全没有                                        | 控制器 `setChecked` / `confirm`                                                                                                             |
| `installCancel({token})` 清 token                                      | 无                                                           | 完全没有                                        | 控制器 `cancel`（best-effort，失败静默）                                                                                                    |
| 状态文案（正在预览/正在安装/仓库无技能/请选择/已安装/报错）            | `installedMessage` / `errorMessage`                          | 完全没有                                        | 控制器统一在 `status`，模板 `data-state` 绑定                                                                                               |
| 挂在原生技能页 `.settings-workspace__body` 里技能大卡片前面            | 无                                                           | SkillsPage 用 `renderSettingsWorkspace` 画 body | 在 `renderSkills` 前渲染 `<pk-skill-install-card>`                                                                                          |
| 珍珠玻璃卡片皮肤，日夜切换                                             | 无                                                           | 完全没有                                        | `styles/skill-install.css`，用 `--accent`/`--text` 等主题变量，`:root[data-theme-mode="dark"]` 覆盖，**不用 `light-dark()` / `!important`** |
| `window.Pinkie.skillInstall = {mount}` 写全局 + `domWatch.poll` 挂载   | 无                                                           | 完全没有                                        | **不迁**：组件由 SkillsPage 声明式渲染，不加 window 全局、不加观察器/轮询                                                                   |
| 技能页文案本地化 `localize(page)`（翻译表、TreeWalker 改写 text/属性） | 无                                                           | 完全没有                                        | **不迁**：动原生 Lit 渲染文本违反「不改界面外观」；静态标签沿用注入原文                                                                     |

## 约束

- 无新 window 全局、无 DOM 观察器、无自动点击、无说明段落/副标题。
- `pinkie.skills.installPreview/Confirm/Cancel` 是 K7 后端方法，宿主未广告时报错只在卡片里显示，不影响技能页其他功能。
