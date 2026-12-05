# K6-19d · KaTeX 消息接线

## 接力卡（2026-12-05，LiAn / Linux）

- 状态：处理中，不自动合并或发版。
- 基准：`9453afdcd8fd095c2e91d31b8ccf4a3e99c9396e`。只做 KaTeX，不做 Mermaid。
- 已确认：主线 Markdown 已保留 `pk-math` 原文，渲染目前靠 Super Pinkie 的遗留注入；#154 已提供安全选项和显示模式判定。
- 独占范围：`ui/src/components/markdown.ts`、局部测试、`ui/src/lib/rich-math/` 新接线文件、UI 的 KaTeX 依赖及 lockfile。不改聊天组件、注册桶、截图基线或发布文件。
- 下一步：复用 #154 选项给现有公式节点排版，保留代码原样与失败回退；验证遗留注入不重复渲染。
