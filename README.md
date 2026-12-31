<p align="center">
  <img src="apps/ios/Pinkie/Assets.xcassets/AppIcon.appiconset/icon.png" width="144" alt="C.le. Core 图标">
</p>

<h1 align="center">C.le. Core</h1>

<p align="center">
  <strong>超級碧琪（Super Pinkie）专属 AI 运行内核 · 本地网关与原生移动端引擎</strong><br>
  本地优先的多模式 Agent 运行时 · 跨桌面与手机端到端加密协同 · 可校验版本分发
</p>

<p align="center">
  <a href="https://github.com/Cle0726/cle-core/actions/workflows/ci.yml?branch=main"><img src="https://img.shields.io/github/actions/workflow/status/Cle0726/cle-core/ci.yml?branch=main&label=CI&style=for-the-badge" alt="CI 状态"></a>
  <a href="https://github.com/Cle0726/cle-core/releases"><img src="https://img.shields.io/github/v/release/Cle0726/cle-core?label=Release&style=for-the-badge" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-f472b6.svg?style=for-the-badge" alt="MIT License"></a>
</p>

<p align="center">
  <a href="https://cle0726.cv">超級碧琪官网</a> ·
  <a href="https://github.com/Cle0726/super-pinkie">Super Pinkie 桌面端仓库</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#仓库结构">仓库结构</a> ·
  <a href="#构建与验证">构建与验证</a> ·
  <a href="VISION.md">设计理念</a> ·
  <a href="SECURITY.md">安全政策</a>
</p>

---

**C.le. Core** 是 **[超級碧琪（Super Pinkie）](https://github.com/Cle0726/super-pinkie)** 的专属底层运行内核与多端源码仓库，负责提供本地优先的 AI 网关、Agent 执行引擎、上下文与记忆管理、控制界面以及原生 **iOS / Android** 手机客户端。

如果你是普通用户、想直接下载体验桌面版与手机版，请前往 **[超級碧琪官网](https://cle0726.cv)** 或 **[Super Pinkie 发布页](https://github.com/Cle0726/super-pinkie/releases/latest)** 获取一键安装包。

---

## 核心能力

### 1. 本地优先 Agent 运行时与网关

- **多模式会话与隔离工作区**：为超級碧琪的聊天、项目、思考、学习与工作台等场景提供独立上下文、工作目录与状态调度。
- **上下文管理与防溢出压缩**：支持预检压缩、超限自动压缩重试与实时进度事件通知，长时间多轮对话依然稳定。
- **工具调度与权限保护**：内置文件读写、终端执行、浏览器控制、桌面操作、技能加载与分级审批（自动 / 改前问 / 先出方案）。
- **流式体验优化**：内置中文排版换行与加粗解析修复、工作计划内联更新、过程卡片快照复用与长对话低重排渲染。

### 2. 原生移动端（iOS & Android）

- **iOS 客户端（`apps/ios/Pinkie`）**：基于 SwiftUI 打造的信笺质感原生应用，支持不连电脑手机直连对话、本地长期记忆、课表导入与课前提醒、语音与文字待办提醒，以及端到端加密连接电脑看屏与派发任务。
- **Android 客户端（`apps/android`）**：原生 Android 客户端，同步提供信笺界面、手机直连对话、日程提醒与跨端加密操控电脑能力。
- **独立手机记忆与流程（Playbooks）**：手机端与电脑端协同维护专属隔离记忆和可复用操作流程，随时在手机上触发电脑代办并接收完成通知。

### 3. 工作台前端与多端协同

- **Metre 独立工作台前端（`apps/metre-web`）**：基于 Lit + TypeScript + Vite 构建，支持会话总谱、步骤追踪与改动差异查看。
- **多端加密隧道**：手机端与本机网关之间通过端到端加密通道传输对话与实时画面，凭据按设备独立签发、支持单设备随时下线吊销。

### 4. 可校验内核分发

- 每次内核发版均通过自动化流水线产出带 `.sha256` 校验的 `cle-core-v*` 编译产物包，由 **[Super Pinkie](https://github.com/Cle0726/super-pinkie)** 锁定版本并随 Windows / macOS 安装包一并集成。

---

## 仓库结构

```text
cle-core/
├── src/                    # C.le. 内核核心源码（网关、Agent 运行循环、记忆、上下文压缩、工具调度）
├── ui/                     # 内置控制界面源码与构建资源
├── apps/
│   ├── ios/Pinkie/         # 原生 iOS 客户端（SwiftUI）
│   ├── android/            # 原生 Android 客户端
│   ├── metre-web/          # Metre 工作台前端（Lit + Vite）
│   └── shared/             # 跨端共享协议与公共组件
├── extensions/             # 内置模型与能力扩展模块
├── skills/                 # 内置产品技能集
├── scripts/                # 内核构建、打包与冒烟验证脚本
├── test/                   # 单元测试、集成测试与回归套件
└── docs/                   # 内部架构与专题文档
```

---

## 构建与验证

### 环境要求

- **Node.js**：`>=24.15.0 <25`（推荐 `24.16.0`）
- **包管理器**：`pnpm@11.2.2`（建议通过 `corepack enable` 启用）

### 安装依赖与编译内核

```bash
git clone https://github.com/Cle0726/cle-core.git
cd cle-core

pnpm install --frozen-lockfile

# 编译完整 C.le. 内核产物（含运行时、SDK 声明与控制界面资源）
node scripts/build-cle-core.mjs
```

### 运行冒烟与回归测试

```bash
# 构建产物冒烟测试
node scripts/test-built-bundled-channel-entry-smoke.mjs
node scripts/test-built-plugin-singleton.mjs
node scripts/test-built-status-message-runtime.mjs

# 运行指定测试文件
node scripts/test-projects.mjs <测试文件路径>

# Metre 工作台测试与构建
pnpm --filter metre-web test
pnpm --filter metre-web build
```

### 打包内核发布包

```bash
# 输出带 .sha256 校验的内核发布包
node --import tsx scripts/pack-cle-core.mjs --tag cle-core-v2027.1.14
```

---

## 相关仓库与链接

- **超級碧琪官网**：[https://cle0726.cv](https://cle0726.cv)
- **桌面端主仓库**：[Cle0726/super-pinkie](https://github.com/Cle0726/super-pinkie)
- **参与贡献**：[CONTRIBUTING.md](CONTRIBUTING.md)
- **安全政策**：[SECURITY.md](SECURITY.md)

---

## License

本项目遵循 [MIT License](LICENSE)。
