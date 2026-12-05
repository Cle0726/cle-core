# dsh-compat 内嵌第三方源码说明（VENDOR.md）

本目录（`packages/dsh-compat/src/vendor/`）内嵌了 DeepSeek Harness（dsh）仓库 vendor 进它自己代码树的几个第三方库源码，以及 dsh 自身的几个内部工具包源码。全部按 K7-3 的锚定版本 `dsh-v0.2.2-rc.5`（提交 `9c2670d3bce5275e0d1610272958121af87787bb`，仓库 `deepseek-ai/deepseek-harness`）原样复制，不手工修改内容（仅在文件头加注释、`@ts-nocheck`，必要时调整 import 路径）。升级 dsh 锚定版本时按本文件重新同步。

## 外部第三方库（dsh 自己 vendor 进去的）

| 目录           | 包名        | 版本   | 上游仓库                              | License | Copyright                         |
| -------------- | ----------- | ------ | ------------------------------------- | ------- | --------------------------------- |
| `cordis/`      | cordis      | 4.1.0  | https://github.com/cordiverse/cordis  | MIT     | Copyright (c) 2021-present Shigma |
| `cosmokit/`    | cosmokit    | 1.9.0  | https://github.com/shigma/cosmokit    | MIT     | Copyright (c) 2021-present Shigma |
| `schemastery/` | schemastery | 3.19.0 | https://github.com/shigma/schemastery | MIT     | Copyright (c) 2021-present Shigma |

来源路径（dsh 仓库内，对应上面每个库 vendor 进 dsh 的位置）：

- `vendor/cordis/src/*.ts`
- `vendor/cosmokit/src/*.ts`
- `vendor/schemastery/src/index.ts`

这三个库各自的完整 MIT 许可证文本见各自目录下的 `LICENSE`；cle-core 对外的第三方许可声明见仓库根目录 `THIRD_PARTY_NOTICES.md`。

## dsh 自身的内部包（不是独立上游项目，锚定同一提交）

| 目录               | 来源路径（dsh 仓库内）                            | License | Copyright                   |
| ------------------ | ------------------------------------------------- | ------- | --------------------------- |
| `dsh-error/`       | `packages/util/error/src/index.ts`                | MIT     | Copyright (c) 2026 DeepSeek |
| `dsh-tools/`       | `packages/core/tools/src/{schema,json-schema}.ts` | MIT     | Copyright (c) 2026 DeepSeek |
| `dsh-util-values/` | `packages/util/values/src/index.ts`               | MIT     | Copyright (c) 2026 DeepSeek |

这三者是 deepseek-harness 项目自己的代码（不是它又从别处 vendor 来的第三方库），版本随 dsh 的锚定提交走，不单独标版本号。

## 非 vendor 的占位文件

- `dsh-tools/dsh-llm-types.ts`：**不是**从 dsh vendor 来的，是 cle-core 自己写的占位模块，补上被 vendor 进来的 `dsh-tools/schema.ts` 需要的 `HarnessError` 值和少量类型名（原本来自 dsh 的 `@deepseek-ai/dsh-llm`、`./contracts.ts`、`./presentation.ts`）。文件头已注明 "Written for C.le.; not vendored"。
- `standard-schema.ts`：**不是**从 dsh vendor 来的，是 cle-core 自己写的 `@standard-schema/spec` 类型占位（cordis 和 schemastery 的 vendored 源码只按类型引用它）。文件头同样注明 "Written for C.le.; not vendored"。

## 升级流程

1. 确认 super-pinkie 的 `briefs/cle-core-1120/` 下是否有新的锚定版本决定；没有则不跟新版本（见 `UPSTREAM.md` 与 `pin.ts` 顶部注释）。
2. 从新提交对应的 dsh 源码路径重新复制文件，保留本文件记录的来源路径不变（如路径在新版本里挪动了，更新本文件）。
3. 更新 `pin.ts` 里的 `DSH_PIN` 常量（tag/commit/三个带独立版本号的库版本）。
4. 跑 `packages/dsh-compat` 下的测试（`inspect.test.ts` / `manager.test.ts` / `runtime.test.ts`），确认兼容层的权限/拒绝逻辑没有因为上游改动而漏判。
5. 本文件与 `THIRD_PARTY_NOTICES.md` 一并更新；按仓库规矩单独一个提交。
