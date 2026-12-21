// Converts admitted community plugin tools into model tools without bypassing agent policy.
import { normalizeToolParameterSchema } from "@openclaw/ai/internal/openai";
import {
  isCommunityPluginAdmitted,
  type CommunityPluginHost,
} from "../../packages/dsh-compat/src/host.js";
import { communityPluginHost } from "../community-plugins/service.js";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { setPluginToolMeta } from "../plugins/tools.js";
import {
  buildSafeToolName,
  normalizeReservedToolNames,
  sanitizeServerName,
} from "./agent-bundle-mcp-names.js";
import type { AnyAgentTool } from "./tools/common.js";
import { textResult } from "./tools/tool-results.js";

type ToolHost = Pick<CommunityPluginHost, "ensureLoaded" | "listTools" | "call">;
const failed = () => textResult("社区插件工具执行失败。", { ok: false });

export async function createCommunityPluginTools({
  cfg,
  agentId,
  workspaceDir,
  reservedToolNames,
  host = communityPluginHost,
}: {
  cfg?: OpenClawConfig;
  agentId: string;
  workspaceDir: string;
  reservedToolNames?: Iterable<string>;
  host?: ToolHost;
}): Promise<AnyAgentTool[]> {
  if (cfg?.communityPlugins?.enabled !== true || !agentId.trim()) {
    return [];
  }
  try {
    await host.ensureLoaded();
  } catch {
    // A broken optional host must not prevent an otherwise normal conversation.
    return [];
  }
  const reservedNames = normalizeReservedToolNames(reservedToolNames);
  const pluginNames = new Map<string, string>();
  const usedPluginNames = new Set<string>();
  const seen = new Set<string>();
  const tools: AnyAgentTool[] = [];
  for (const entry of host.listTools(agentId).toSorted((a, b) => a.id.localeCompare(b.id))) {
    if (seen.has(entry.id) || !isCommunityPluginAdmitted(cfg.communityPlugins, entry.pluginId)) {
      continue;
    }
    const schema = entry.parameters ?? { type: "object", properties: {} };
    if (schema.type !== "object") {
      continue;
    }
    let parameters: AnyAgentTool["parameters"];
    try {
      parameters = normalizeToolParameterSchema(schema as never);
    } catch {
      continue;
    }
    let prefix = pluginNames.get(entry.pluginId);
    if (!prefix) {
      prefix = sanitizeServerName(`dsh-${entry.pluginId}`, usedPluginNames);
      pluginNames.set(entry.pluginId, prefix);
    }
    const name = buildSafeToolName({ serverName: prefix, toolName: entry.name, reservedNames });
    reservedNames.add(name.toLowerCase());
    seen.add(entry.id);
    const tool: AnyAgentTool = {
      name,
      label: entry.name,
      description: entry.description || `社区插件工具：${entry.name}`,
      parameters,
      async execute(_toolCallId, args, signal) {
        if (signal?.aborted || !isCommunityPluginAdmitted(cfg.communityPlugins, entry.pluginId)) {
          return failed();
        }
        try {
          const result = await host.call(entry.id, args, { agentId, workspaceDir, signal });
          return result.ok ? textResult(result.text, { ok: true }) : failed();
        } catch {
          return failed();
        }
      },
    };
    setPluginToolMeta(tool, { pluginId: `community:${entry.pluginId}`, optional: true });
    tools.push(tool);
  }
  return tools;
}
