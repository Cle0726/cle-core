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

export const marketResults = [sample, unsupported].map((p) => ({
  sourceSpec: p.source,
  owner: p.author,
  repo: p.repository,
  name: p.name,
  stars: p.stars,
  version: p.version,
  compatible: p.compatible,
  incompatibleReason: p.reason,
}));
export const previewResult = {
  token: preview.token,
  sourceSpec: sample.source,
  version: sample.version,
  files: preview.files,
  tools: preview.tools.map((name) => ({ name })),
  requiredPermissions: preview.permissions,
  supported: true,
  refusals: [],
  alreadyInstalled: false,
};
export const installedResult = {
  id: installed.id,
  packageName: installed.name,
  version: installed.version,
  enabled: installed.enabled,
  tools: installed.tools.map((name) => ({ name })),
  allowAgents: [] as string[],
};
