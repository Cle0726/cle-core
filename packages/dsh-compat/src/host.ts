// Runs every installed, enabled, unmodified community plugin and exposes
// their tools to the host's tool system through one dispatcher.
import type { InstalledPluginRecord, CommunityPluginManager } from "./manager.js";
import { isAgentAllowed } from "./policy.js";
import { loadPlugin, type LoadedPlugin, type LoadedTool, type ToolCallOutcome } from "./runtime.js";

export type HostLogger = {
  info(message: string): void;
  warn(message: string): void;
};

export type CommunityPluginLoadPolicy = {
  enabled?: boolean;
  allow?: readonly string[];
  deny?: readonly string[];
};

export function isCommunityPluginAdmitted(policy: CommunityPluginLoadPolicy, id: string): boolean {
  return (
    policy.enabled === true &&
    (!policy.allow || policy.allow.includes(id)) &&
    !policy.deny?.includes(id)
  );
}

export type ToolSummary = {
  /** `<plugin id>/<tool name>`, the name the model uses. */
  id: string;
  pluginId: string;
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
};

export type LoadReport = { loaded: string[]; failed: Array<{ id: string; reason: string }> };

export class CommunityPluginHost {
  private readonly loaded = new Map<string, LoadedPlugin>();
  private records: InstalledPluginRecord[] = [];
  private loading: Promise<LoadReport> | undefined;
  private finished = false;
  private loadPolicyKey: string | undefined;

  constructor(
    private readonly manager: CommunityPluginManager,
    private readonly logger: HostLogger = { info() {}, warn() {} },
    private readonly readPolicy: () => CommunityPluginLoadPolicy = () => ({ enabled: true }),
  ) {}

  /** Concurrent calls under the same policy share a load. Policy changes reload serially. */
  ensureLoaded(): Promise<LoadReport> {
    return this.loadForCurrentPolicy(false);
  }

  reload(): Promise<LoadReport> {
    return this.loadForCurrentPolicy(true);
  }

  private loadForCurrentPolicy(force: boolean): Promise<LoadReport> {
    const current = this.readPolicy();
    const policy = {
      enabled: current.enabled === true,
      allow: current.allow?.slice(),
      deny: current.deny?.slice(),
    };
    const key = JSON.stringify(policy);
    if (this.loading && !force && key === this.loadPolicyKey) {
      return this.loading;
    }
    const previous = this.loading;
    this.loadPolicyKey = key;
    this.loading = (async () => {
      await previous?.catch(() => undefined);
      await this.disposeLoaded();
      return await this.loadAll(policy);
    })();
    return this.loading;
  }

  private async loadAll(policy: CommunityPluginLoadPolicy): Promise<LoadReport> {
    const report: LoadReport = { loaded: [], failed: [] };
    this.records = policy.enabled
      ? (await this.manager.list()).filter(
          (record) => record.enabled && isCommunityPluginAdmitted(policy, record.id),
        )
      : [];
    for (const record of this.records) {
      if (!isCommunityPluginAdmitted(this.readPolicy(), record.id)) {
        continue;
      }
      const changed = await this.manager.verifyIntegrity(record);
      if (changed.length > 0) {
        const reason = `插件文件和安装时确认的不一致（${changed.slice(0, 3).join("、")}），已停用；请卸载后重新安装。`;
        report.failed.push({ id: record.id, reason });
        this.logger.warn(`community plugin ${record.id}: ${reason}`);
        continue;
      }
      if (!isCommunityPluginAdmitted(this.readPolicy(), record.id)) {
        continue;
      }
      try {
        const plugin = await loadPlugin({
          id: record.id,
          dir: this.manager.pluginDir(record.id),
          dataDir: this.manager.dataDir(record.id),
          credentials: this.manager.credentialStore(record.id),
          config: record.config,
        });
        this.loaded.set(record.id, plugin);
        const tools = plugin
          .listTools()
          .map((tool) => ({ name: tool.name, description: tool.description }));
        record.tools = tools;
        await this.manager.recordTools(record.id, tools).catch(() => undefined);
        report.loaded.push(record.id);
        this.logger.info(`community plugin ${record.id}: ${tools.length} tool(s) ready`);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        report.failed.push({ id: record.id, reason });
        this.logger.warn(`community plugin ${record.id} failed to load: ${reason}`);
      }
    }
    this.finished = true;
    return report;
  }

  private allowedRecords(agentId: string | undefined): InstalledPluginRecord[] {
    const policy = this.readPolicy();
    return this.records.filter(
      (record) =>
        isCommunityPluginAdmitted(policy, record.id) && isAgentAllowed(agentId, record.allowAgents),
    );
  }

  /** Synchronous view for tool factories; uses cached names until loading finishes. */
  listTools(agentId: string | undefined): ToolSummary[] {
    const out: ToolSummary[] = [];
    for (const record of this.allowedRecords(agentId)) {
      const plugin = this.loaded.get(record.id);
      const tools: Array<
        Pick<LoadedTool, "name" | "description"> & { parameters?: Record<string, unknown> }
      > = plugin ? plugin.listTools() : this.finished ? [] : record.tools;
      for (const tool of tools) {
        out.push({
          id: `${record.id}/${tool.name}`,
          pluginId: record.id,
          name: tool.name,
          description: tool.description,
          ...(tool.parameters ? { parameters: tool.parameters } : {}),
        });
      }
    }
    return out;
  }

  /** Whether any installed plugin may serve this agent. */
  hasPluginsFor(agentId: string | undefined): boolean {
    return this.allowedRecords(agentId).length > 0;
  }

  async call(
    toolId: string,
    args: unknown,
    options: { agentId?: string; signal?: AbortSignal; workspaceDir?: string } = {},
  ): Promise<ToolCallOutcome> {
    const slash = toolId.indexOf("/");
    const pluginId = slash > 0 ? toolId.slice(0, slash) : "";
    const name = slash > 0 ? toolId.slice(slash + 1) : toolId;
    if (!isCommunityPluginAdmitted(this.readPolicy(), pluginId)) {
      return { ok: false, code: "UNKNOWN_TOOL", text: `没有可用的社区插件工具 ${toolId}。` };
    }
    await this.ensureLoaded();
    const record = this.allowedRecords(options.agentId).find((entry) => entry.id === pluginId);
    if (!record) {
      return { ok: false, code: "UNKNOWN_TOOL", text: `没有可用的社区插件工具 ${toolId}。` };
    }
    const tool = this.loaded
      .get(pluginId)
      ?.listTools()
      .find((entry) => entry.name === name);
    if (!tool) {
      return {
        ok: false,
        code: "UNKNOWN_TOOL",
        text: `社区插件 ${pluginId} 没有可用的工具 ${name}。`,
      };
    }
    return await tool.call(args, {
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.workspaceDir ? { workspaceDir: options.workspaceDir } : {}),
    });
  }

  async dispose(): Promise<void> {
    await this.loading?.catch(() => undefined);
    this.loading = undefined;
    this.loadPolicyKey = undefined;
    await this.disposeLoaded();
  }

  private async disposeLoaded(): Promise<void> {
    const plugins = [...this.loaded.values()];
    this.loaded.clear();
    this.records = [];
    this.finished = false;
    for (const plugin of plugins) {
      await plugin.dispose().catch(() => undefined);
    }
  }
}
