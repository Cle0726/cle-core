import type { InstalledPlugin, MarketPlugin, PluginPreview } from "./client.ts";
export const sample: MarketPlugin = {
  id: "sample",
  name: "Sample Tool",
  repository: "example/sample",
  author: "example",
  stars: 42,
  version: "1.0.0",
  compatible: true,
  source: "github:example/sample",
};
export const unsupported: MarketPlugin = {
  ...sample,
  id: "ui",
  name: "UI Plugin",
  compatible: false,
  reason: "界面插件不支持",
};
export const preview: PluginPreview = {
  token: "preview-token",
  plugin: sample,
  files: [{ path: "index.js", sha256: "abc123" }],
  tools: ["sample.search"],
  permissions: ["network"],
};
export const installed: InstalledPlugin = {
  id: "sample",
  name: "Sample Tool",
  version: "1.0.0",
  enabled: true,
  tools: ["sample.search"],
  agentAccess: { unrestricted: false, metre: false },
};
