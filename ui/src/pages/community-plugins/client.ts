import type { GatewayBrowserClient } from "../../api/gateway.ts";

// Proposed gateway contract. No discovery or plugin code runs in the browser.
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
};
type Requester = Pick<GatewayBrowserClient, "request">;
export function communityPluginClient(client: Requester) {
  return {
    search: (query: string) =>
      client.request<{ plugins: MarketPlugin[] }>("communityPlugins.search", { query }),
    preview: (source: string) =>
      client.request<PluginPreview>("communityPlugins.preview", { source }),
    confirm: (token: string, acceptedPermissions: string[]) =>
      client.request<{ id: string }>("communityPlugins.confirm", { token, acceptedPermissions }),
    list: () => client.request<{ plugins: InstalledPlugin[] }>("communityPlugins.list", {}),
    setEnabled: (id: string, enabled: boolean) =>
      client.request<void>("communityPlugins.setEnabled", { id, enabled }),
    remove: (id: string) => client.request<void>("communityPlugins.remove", { id }),
    setAgentAccess: (id: string, agentId: "unrestricted" | "metre", allowed: boolean) =>
      client.request<void>("communityPlugins.setAgentAccess", { id, agentId, allowed }),
  };
}
