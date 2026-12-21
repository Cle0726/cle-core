import type { GatewayBrowserClient } from "../../api/gateway.ts";

// Gateway contract from packages/dsh-compat/README.md. Preview tool names are
// an additional required field: never offer consent when they are unavailable.
export type MarketPlugin = {
  id: string;
  name: string;
  repository: string;
  author: string;
  stars: number;
  version: string;
  compatible: boolean;
  reason?: string;
  source: string;
};
export type PluginPreview = {
  token: string;
  plugin: MarketPlugin;
  files: { path: string; sha256: string }[];
  tools: string[];
  permissions: string[];
};
export type InstalledPlugin = {
  id: string;
  name: string;
  version: string;
  enabled: boolean;
  tools: string[];
  agentAccess: { unrestricted: boolean; metre: boolean };
  statusReason?: string;
};
type MarketResult = {
  sourceSpec: string;
  owner: string;
  repo: string;
  name: string;
  stars: number;
  version?: string;
  compatible: boolean;
  incompatibleReason?: string;
};
type PreviewResult = {
  token: string;
  sourceSpec: string;
  version: string;
  files: { path: string; sha256: string }[];
  tools?: { name: string }[];
  requiredPermissions: string[];
  supported: boolean;
  refusals: string[];
  alreadyInstalled: boolean;
};
type InstalledResult = {
  id: string;
  packageName: string;
  version: string;
  enabled: boolean;
  tools: { name: string }[];
  allowAgents: string[];
  statusReason?: string;
};
type Requester = Pick<GatewayBrowserClient, "request">;
export function communityPluginClient(client: Requester) {
  const cancel = (token: string) =>
    client.request<{ cancelled: boolean }>("communityPlugins.cancel", { token });
  return {
    status: () => client.request<{ enabled: boolean }>("communityPlugins.status", {}),
    search: async (query: string) => {
      const { results } = await client.request<{ results: MarketResult[] }>(
        "communityPlugins.market.search",
        { query },
      );
      return {
        plugins: results.map(
          (p): MarketPlugin => ({
            id: p.sourceSpec,
            name: p.name,
            repository: p.repo,
            author: p.owner,
            stars: p.stars,
            version: p.version ?? "—",
            compatible: p.compatible,
            reason: p.incompatibleReason,
            source: p.sourceSpec,
          }),
        ),
      };
    },
    preview: async (plugin: MarketPlugin) => {
      const p = await client.request<PreviewResult>("communityPlugins.preview", {
        sourceSpec: plugin.source,
      });
      if (!Array.isArray(p.tools)) {
        if (p.token) {
          void Promise.resolve()
            .then(() => cancel(p.token))
            .catch(() => {});
        }
        throw new Error("Preview tool list unavailable");
      }
      return {
        token: p.token,
        plugin: {
          ...plugin,
          source: p.sourceSpec,
          version: p.version,
          compatible: p.supported && !p.alreadyInstalled && Boolean(p.token),
          reason: p.alreadyInstalled ? "已安装" : p.refusals.join("；"),
        },
        files: p.files,
        tools: p.tools.map((tool) => tool.name),
        permissions: p.requiredPermissions,
      } satisfies PluginPreview;
    },
    confirm: (token: string, acceptedPermissions: string[]) =>
      client.request<{ id: string }>("communityPlugins.confirm", { token, acceptedPermissions }),
    cancel,
    list: async () => {
      const { plugins } = await client.request<{ plugins: InstalledResult[] }>(
        "communityPlugins.list",
        {},
      );
      return {
        plugins: plugins.map(
          (p): InstalledPlugin => ({
            id: p.id,
            name: p.packageName,
            version: p.version,
            enabled: p.enabled,
            tools: p.tools.map((tool) => tool.name),
            agentAccess: {
              unrestricted: p.allowAgents.includes("unrestricted"),
              metre: p.allowAgents.includes("metre"),
            },
            statusReason: p.statusReason,
          }),
        ),
      };
    },
    setEnabled: (id: string, enabled: boolean) =>
      client.request<{ id: string; enabled: boolean }>("communityPlugins.setEnabled", {
        id,
        enabled,
      }),
    remove: (id: string) => client.request<{ removed: boolean }>("communityPlugins.remove", { id }),
    setAgentAccess: (id: string, agentId: "unrestricted" | "metre", allowed: boolean) =>
      client.request<{ id: string; agentId: string; allowed: boolean }>(
        "communityPlugins.setAgentAccess",
        { id, agentId, allowed },
      ),
  };
}
