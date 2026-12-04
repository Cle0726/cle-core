# K6-19a：laolao-tool-kind 注入对照表

基线：`gh/main@4f2b0a20`。
对照对象：super-pinkie `ui/injections/laolao-tool-kind.js`（224 行）。

> 本文件是 `docs/cle-core-1120/` 内部对照记录，不进 Mintlify 导航。

| 注入里实际做的事                                                                | 纯函数可迁？ | cle-core 现状                                                   | 本单落点                                                                   |
| ------------------------------------------------------------------------------- | ------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `KINDS[16]`、`ING`（进行时话术）、`DONE`（完成后话术）、`GIT_ING`               | 是           | `run-status-describe.ts` 只读 `ING[kind]`（通过注入桥），未迁表 | `tool-kind.ts` 逐字迁 `KINDS` / `ING` / `DONE` / `GIT_ING`                 |
| `words(cmd)`：跳过 sudo / 环境变量 / `cd x && …` / PowerShell 调用              | 是           | 完全没有                                                        | `words()` + 单测                                                           |
| `ofCommand(cmd)`：rm/mv/git/npm/pnpm/cargo/make/curl/wget/PowerShell 分类       | 是           | 完全没有                                                        | `ofCommand()` + 20 组命令单测；与注入 vm 求值逐字一致                      |
| `gitSub(cmd)`：commit / push / pull / fetch                                     | 是           | 完全没有                                                        | `gitSub()` + 单测                                                          |
| `refine(base, name, args, trace)`：写→创建、读图→看图片、截图、派发、会话管理等 | 是           | 完全没有                                                        | `refine()` + 单测；trace 证据缺失不猜                                      |
| `ing(kind, args)` / `done(kind, what)`：进行时 / 完成后话术，git 按子命令       | 是           | 部分（`toolKindIng` 只查 ING）                                  | `ing()` / `done()` + 单测                                                  |
| `runKind({metre, woken, childrenRunning})`：验收 / 等待子会话                   | 是           | 完全没有                                                        | `runKind()` + 单测                                                         |
| `baseName` / `IMAGE_EXT` / `isImagePath`                                        | 是           | 完全没有                                                        | 同名导出 + 单测                                                            |
| `rowCallId(row)`：按 DOM 行解析工具调用 ID                                      | 否（DOM）    | 无                                                              | **不迁**：宿主负责 DOM 查找；派单规矩禁止 DOM 观察器/全局                  |
| `root.__pinkieToolKind` / `module.exports` 双导出                               | 否（全局）   | 无                                                              | **不加 window 全局**；读取契约由 `window.Pinkie.enginesSync.toolKind` 承接 |

## 约束

- 规则表与算法从注入逐字搬入，仅补 TS 类型；vm 求值 20+ 组命令 / refine / ing / done / gitSub / runKind 全部一致。
- 零 DOM 观察器、零 `window.__*` 全局、不自动点击、不加品牌字样和说明文字。
- 本单只做 tool-kind（K6-19 的第一块）；`tool-images` / `rich` / `rich-chart` / `stream-fx` / `markdown-preview` 各自另开单，像素风险高的单独跑基线。
