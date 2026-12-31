# 参与贡献（C.le. Core）

欢迎向 **C.le. Core**（超級碧琪专属内核仓库）提交 Bug 修复、性能优化与测试补充。

## 开发环境

- Node.js `>=24.15.0 <25`（推荐 `24.16.0`）
- `pnpm@11.2.2`（通过 Corepack 启用）

```bash
git clone https://github.com/Cle0726/cle-core.git
cd cle-core
pnpm install --frozen-lockfile
```

## 提交规范

1. **一项改动一条短分支**：从最新 `main` 切出功能或修复分支，依赖变更后先执行 `pnpm install --frozen-lockfile`，再提交 Pull Request。
2. **修 Bug 必配回归测试**：每一个行为修复或新增能力都应附带可自动验证的单元测试或集成测试。
3. **保持接口与外观稳定**：不随意破坏超级碧琪桌面端与移动端依赖的网关方法签名、配置文件兼容性和界面基线。
4. **本地自检后再提交**：
   - 修改内核源码后运行 `node scripts/build-cle-core.mjs` 与产物冒烟测试；
   - 修改 `apps/metre-web` 后运行 `pnpm --filter metre-web test` 与 `pnpm --filter metre-web build`；
   - 修改移动端代码后确保对应平台测试通过。

## 相关文档

- 仓库总览与构建说明：[`README.md`](README.md)
- 工程协作细则：[`AGENTS.md`](AGENTS.md)
- 安全问题反馈：[`SECURITY.md`](SECURITY.md)
