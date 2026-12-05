// What the compatibility layer accepts. Only tool plugins are supported: they
// may depend on the four allowed dsh host services. Anything that replaces the
// conversation loop, session records or model access, and any UI plugin, is
// refused with a reason the user can read.

/** dsh host services the compatibility layer provides stand-ins for. */
export const ALLOWED_SERVICES = ["tools", "credentials", "fs", "web"] as const;
export type AllowedService = (typeof ALLOWED_SERVICES)[number];

/** Services every Cordis context has without `inject`. */
export const CORDIS_BUILTIN_SERVICES = ["events", "logger", "reflect", "registry"] as const;

export type RefusalCategory = "model" | "loop" | "session" | "ui" | "exec" | "other";

const CATEGORY_LABEL: Record<RefusalCategory, string> = {
  model: "模型接入",
  loop: "对话主循环 / 系统提示词",
  session: "会话记录",
  ui: "界面",
  exec: "执行命令 / 沙盒",
  other: "兼容层没有提供的宿主服务",
};

const SERVICE_CATEGORY: Record<string, RefusalCategory> = {
  llm: "model",
  agentDefaultModel: "model",
  deepseekAccount: "model",
  agentLoop: "loop",
  agents: "loop",
  agentPresets: "loop",
  systemPrompt: "loop",
  skills: "loop",
  compaction: "loop",
  ptcRuntime: "loop",
  typert: "loop",
  typertGateway: "loop",
  sessions: "session",
  sessionController: "session",
  sessionTitle: "session",
  sessionPersistence: "session",
  workspaceRegistry: "session",
  workspaces: "session",
  profileContext: "session",
  slots: "ui",
  locale: "ui",
  layout: "ui",
  theme: "ui",
  uiConversation: "ui",
  uiWorkspace: "ui",
  uiRenderer: "ui",
  webServer: "ui",
  configForms: "ui",
  connection: "ui",
  remote: "ui",
  sidebarRightTabs: "ui",
  subprocess: "exec",
  shell: "exec",
  shellEnv: "exec",
  sandbox: "exec",
  sandboxPolicy: "exec",
};

/** Host events that hook the loop, prompt, model stream, sessions or pages. */
const REFUSED_EVENT_PREFIXES: ReadonlyArray<[string, RefusalCategory]> = [
  ["agent/", "loop"],
  ["system-prompt/", "loop"],
  ["tools/pre-execute", "loop"],
  ["tools/execute", "loop"],
  ["tools/post-execute", "loop"],
  ["llm/", "model"],
  ["session/", "session"],
  ["webserver/", "ui"],
];

export function isAllowedService(name: string): name is AllowedService {
  return (ALLOWED_SERVICES as readonly string[]).includes(name);
}

export function categorizeService(name: string): RefusalCategory {
  if (name.startsWith("tui") || name.startsWith("ui")) {
    return "ui";
  }
  return SERVICE_CATEGORY[name] ?? "other";
}

export function categoryLabel(category: RefusalCategory): string {
  return CATEGORY_LABEL[category];
}

/** Reason line for a hard-injected service outside the allowed set. */
export function describeRefusedService(name: string): string {
  const category = categorizeService(name);
  return `需要宿主服务「${name}」（${categoryLabel(category)}）：兼容层只支持工具类插件，不提供这项服务。`;
}

export function categorizeEvent(event: string): RefusalCategory | undefined {
  for (const [prefix, category] of REFUSED_EVENT_PREFIXES) {
    if (event.startsWith(prefix)) {
      return category;
    }
  }
  return undefined;
}

export function describeRefusedEvent(event: string, category: RefusalCategory): string {
  return `监听宿主事件「${event}」：会介入${categoryLabel(category)}，兼容层只支持工具类插件。`;
}

/**
 * Agents (碧琪 modes) that never see community tools unless the user opts a
 * plugin in for that agent: 无限制模式 (`unrestricted`) and Metre (`metre`).
 */
export const DEFAULT_DENIED_AGENTS = ["unrestricted", "metre"] as const;

export function isAgentAllowed(agentId: string | undefined, allowAgents: readonly string[]) {
  const id = (agentId ?? "").trim().toLowerCase();
  if ((DEFAULT_DENIED_AGENTS as readonly string[]).includes(id)) {
    return allowAgents.map((entry) => entry.toLowerCase()).includes(id);
  }
  return true;
}
