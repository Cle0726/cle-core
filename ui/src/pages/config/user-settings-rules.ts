// Pure rule helpers migrated from super-pinkie's
// ui/injections/laolao-settings-user.js (K6-18 settings family, the 1636-line
// settings page). No DOM, no window globals, no timers.
// Security-sensitive: this module only reads/computes config values; it never
// writes config, stores keys or contacts a gateway.

export const CHILD_SESSION_TOOLS = Object.freeze([
  "pinkie_session_start",
  "pinkie_session_message",
  "pinkie_session_list",
  "pinkie_mode_ask",
  "pinkie_sessions",
  "pinkie_model_capability",
]);
const WORK_ALLOW_TOOLS = Object.freeze(["pinkie_model_capability"]);

export type PresetId = "chat" | "work" | "open";
export type Preset = {
  profile: string;
  execSecurity: string;
  browserEnabled: boolean;
  alsoAllow?: readonly string[];
};

export const PRESET_MAP: Readonly<Record<PresetId, Preset>> = Object.freeze({
  chat: Object.freeze({
    profile: "minimal",
    execSecurity: "deny",
    browserEnabled: false,
    alsoAllow: CHILD_SESSION_TOOLS,
  }),
  work: Object.freeze({
    profile: "coding",
    execSecurity: "allowlist",
    browserEnabled: false,
    alsoAllow: WORK_ALLOW_TOOLS,
  }),
  open: Object.freeze({ profile: "full", execSecurity: "full", browserEnabled: true }),
});

export const PRESET_CARDS = Object.freeze([
  Object.freeze({ id: "chat", title: "只聊天", detail: "不读写文件、不运行命令。" }),
  Object.freeze({ id: "work", title: "能帮忙干活", detail: "可读写项目文件、运行命令。" }),
  Object.freeze({ id: "open", title: "完全放开", detail: "再加上浏览器和控制电脑。" }),
]);

type Dict = Record<string, unknown>;
export const isObject = (value: unknown): value is Dict =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

/** Pick the first object-shaped config source from a gateway snapshot. */
export function configFromSnapshot(snapshot: unknown): Dict | null {
  const source = (isObject(snapshot) ? snapshot : {}) as Dict;
  for (const value of [source.sourceConfig, source.resolved, source.config]) {
    if (isObject(value)) {
      return value;
    }
  }
  return null;
}

export type PermissionValues = { profile: string; execSecurity: string; browserEnabled: boolean };

export function permissionValues(config: unknown): PermissionValues {
  const tools = isObject((config as Dict)?.tools) ? ((config as Dict).tools as Dict) : {};
  const exec = isObject(tools.exec) ? (tools.exec as Dict) : {};
  const browser = isObject((config as Dict)?.browser) ? ((config as Dict).browser as Dict) : {};
  return {
    profile:
      typeof tools.profile === "string" && tools.profile.trim() ? tools.profile.trim() : "full",
    execSecurity:
      typeof exec.security === "string" && exec.security.trim()
        ? exec.security.trim()
        : "allowlist",
    browserEnabled: browser.enabled !== false,
  };
}

function hasRules(value: unknown, baseProfile: string, root = false): boolean {
  if (!isObject(value)) {
    return false;
  }
  if (Array.isArray(value.allow) && value.allow.length > 0) {
    return true;
  }
  if (Array.isArray(value.deny) && value.deny.length > 0) {
    return true;
  }
  if (
    Array.isArray(value.alsoAllow) &&
    value.alsoAllow.some((tool) => {
      if (!root) {
        return true;
      }
      if (baseProfile === "minimal" || baseProfile === "coding") {
        return !CHILD_SESSION_TOOLS.includes(String(tool));
      }
      return true;
    })
  ) {
    return true;
  }
  return (
    typeof value.profile === "string" &&
    Boolean(value.profile.trim()) &&
    value.profile.trim() !== baseProfile
  );
}

/** True when any agent / scoped tool block overrides the base profile. */
export function hasScopedToolOverrides(config: unknown): boolean {
  const cfg = (isObject(config) ? config : {}) as Dict;
  const baseProfile = permissionValues(cfg).profile;
  const defaults = isObject(cfg.agents) ? (cfg.agents as Dict).defaults : null;
  if (
    hasRules(cfg.tools, baseProfile, true) ||
    hasRules(isObject(defaults) ? (defaults as Dict).tools : null, baseProfile)
  ) {
    return true;
  }
  const agents = isObject(cfg.agents) ? (cfg.agents as Dict) : {};
  return (
    Array.isArray(agents.list) &&
    agents.list.some((agent) => isObject(agent) && hasRules(agent.tools, baseProfile))
  );
}

/** Which preset exactly matches the current config, or null when customized. */
export function matchingPreset(config: unknown): PresetId | null {
  if (hasScopedToolOverrides(config)) {
    return null;
  }
  const current = permissionValues(config);
  return (
    (Object.keys(PRESET_MAP) as PresetId[]).find((id) => {
      const preset = PRESET_MAP[id];
      return (
        current.profile === preset.profile &&
        current.execSecurity === preset.execSecurity &&
        current.browserEnabled === preset.browserEnabled
      );
    }) ?? null
  );
}

export type ConfigChange = [string[], unknown];

/** Patch entries produced when selecting a preset. */
export function presetChanges(id: PresetId, config: unknown): ConfigChange[] {
  const preset = PRESET_MAP[id];
  if (!preset) {
    return [];
  }
  const changes: ConfigChange[] = [
    [["tools", "profile"], preset.profile],
    [["tools", "exec", "security"], preset.execSecurity],
    [["browser", "enabled"], preset.browserEnabled],
  ];
  const cfg = (isObject(config) ? config : {}) as Dict;
  const tools = isObject(cfg.tools) ? (cfg.tools as Dict) : {};
  if (preset.alsoAllow && !Object.hasOwn(tools, "allow")) {
    const existing = Array.isArray(tools.alsoAllow) ? tools.alsoAllow : [];
    changes.push([["tools", "alsoAllow"], [...new Set([...existing, ...preset.alsoAllow])]]);
  }
  return changes;
}

export function thinkingValue(config: unknown): string {
  const cfg = (isObject(config) ? config : {}) as Dict;
  const defaults = isObject(cfg.agents) ? (cfg.agents as Dict).defaults : null;
  const d = isObject(defaults) ? (defaults as Dict) : {};
  if (typeof d.thinkingDefault === "string" && d.thinkingDefault.trim()) {
    return d.thinkingDefault.trim();
  }
  if (typeof d.thinkingLevel === "string" && d.thinkingLevel.trim()) {
    return d.thinkingLevel.trim();
  }
  return "off";
}

export function thinkingChanges(value: string, config: unknown): ConfigChange[] {
  const changes: ConfigChange[] = [[["agents", "defaults", "thinkingDefault"], value]];
  const cfg = (isObject(config) ? config : {}) as Dict;
  const defaults = isObject(cfg.agents) ? (cfg.agents as Dict).defaults : null;
  if (isObject(defaults) && Object.hasOwn(defaults, "thinkingLevel")) {
    changes.push([["agents", "defaults", "thinkingLevel"], undefined]);
  }
  return changes;
}

export function fastModeValue(config: unknown): string {
  const cfg = (isObject(config) ? config : {}) as Dict;
  const defaults = isObject(cfg.agents) ? (cfg.agents as Dict).defaults : null;
  const d = isObject(defaults) ? (defaults as Dict) : {};
  const raw =
    isObject(d.params) && Object.hasOwn(d.params, "fastMode")
      ? (d.params as Dict).fastMode
      : d.fastMode;
  return raw === "auto" ? "auto" : raw === true ? "true" : "false";
}

export function fastModeChanges(value: string, config: unknown): ConfigChange[] {
  const changes: ConfigChange[] = [[["agents", "defaults", "params", "fastMode"], value]];
  const cfg = (isObject(config) ? config : {}) as Dict;
  const defaults = isObject(cfg.agents) ? (cfg.agents as Dict).defaults : null;
  if (isObject(defaults) && Object.hasOwn(defaults, "fastMode")) {
    changes.push([["agents", "defaults", "fastMode"], undefined]);
  }
  return changes;
}

export function hostIsOutsideThisComputer(host: unknown): boolean {
  const value = String(host ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!value || value === "localhost" || value === "::1" || value === "0:0:0:0:0:0:0:1") {
    return false;
  }
  if (/^127(?:\.\d{1,3}){3}$/.test(value) || value.endsWith(".localhost")) {
    return false;
  }
  return true;
}

export function hasExternalAddress(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }
  try {
    return hostIsOutsideThisComputer(new URL(value).hostname);
  } catch {
    return hostIsOutsideThisComputer(value.split(":")[0]);
  }
}

/** Read-only exposure check used by the settings page warning. */
export function remoteAccessEnabled(config: unknown, pageHost = ""): boolean {
  const cfg = (isObject(config) ? config : {}) as Dict;
  const gateway = isObject(cfg.gateway) ? (cfg.gateway as Dict) : {};
  const tailscale = isObject(gateway.tailscale) ? (gateway.tailscale as Dict) : {};
  const bind = String(gateway.bind ?? "")
    .trim()
    .toLowerCase();
  if (String(tailscale.mode ?? "").toLowerCase() === "funnel") {
    return true;
  }
  if (["lan", "tailnet", "0.0.0.0", "::", "all"].includes(bind)) {
    return true;
  }
  if (bind === "custom" && hostIsOutsideThisComputer(gateway.customBindHost ?? gateway.host)) {
    return true;
  }
  if (
    hostIsOutsideThisComputer(gateway.host) ||
    hasExternalAddress(isObject(gateway.remote) ? (gateway.remote as Dict).url : null)
  ) {
    return true;
  }
  if (hasExternalAddress(isObject(gateway.remote) ? (gateway.remote as Dict).address : null)) {
    return true;
  }
  if (
    hasExternalAddress(isObject(cfg.mobile) ? (cfg.mobile as Dict).remoteUrl : null) ||
    hasExternalAddress(isObject(gateway.mobile) ? (gateway.mobile as Dict).remoteUrl : null)
  ) {
    return true;
  }
  return hostIsOutsideThisComputer(pageHost);
}

export function authMode(config: unknown): string {
  const cfg = (isObject(config) ? config : {}) as Dict;
  const gateway = isObject(cfg.gateway) ? (cfg.gateway as Dict) : {};
  const auth = isObject(gateway.auth) ? (gateway.auth as Dict) : {};
  if (typeof auth.mode === "string" && auth.mode.trim()) {
    return auth.mode.trim().toLowerCase();
  }
  if (auth.password) {
    return "password";
  }
  if (auth.token) {
    return "token";
  }
  if (auth.trustedProxy) {
    return "trusted-proxy";
  }
  return "none";
}

export function guardTime(value: unknown): string {
  const date = new Date(value as string);
  return Number.isNaN(date.getTime())
    ? ""
    : `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export type GuardView = { label: string; tone: string; detail: string };

/** Human-readable guard (setup protection) state for the About page. */
export function guardPresentation(data: Dict | null | undefined): GuardView {
  let label = "暂不可用",
    tone = "",
    detail = "";
  if (data && !data.enabled) {
    label = "开发版（设定防护关闭）";
    tone = "dev";
  } else if (data?.nonOfficial) {
    label = "非官方构建";
    tone = "warn";
    detail = `这份安装包不是官方签名版本${data.startup && String((data.startup as Dict).reason ?? "") ? `（${String((data.startup as Dict).reason)}）` : ""}，设定没有按官方版本恢复。建议到官方渠道重新下载安装。`;
  } else if (data?.error) {
    label = "官方正式版 · 设定校验出错";
    tone = "warn";
    detail = "启动时没能完成设定校验，碧琪照常可用。反馈问题时请附上这一行。";
  } else if (data?.enabled) {
    label = "官方正式版 · 设定受保护";
    tone = "ok";
    const last = isObject(data.lastChange) ? (data.lastChange as Dict) : null;
    if (data.modified) {
      label = "官方正式版 · 设定已被改动";
      tone = "warn";
      const parts: string[] = [];
      if (last) {
        const when = guardTime(last.at);
        const phase = last.source === "runtime" ? "运行中" : "启动时";
        const details: string[] = [];
        if (Array.isArray(last.categories) && last.categories.length) {
          details.push(`涉及${last.categories.join("、")}`);
        }
        if (last.restored) {
          details.push(`换回了 ${last.restored} 个文件`);
        }
        if (Array.isArray(last.configFixed) && last.configFixed.length) {
          details.push(`修好了 ${last.configFixed.length} 处配置`);
        }
        parts.push(
          `${when ? `${when} ` : ""}${phase}发现设定被改动，${details.join("，") || "已恢复官方版本"}。`,
        );
      }
      if (data.counterTampered) {
        parts.push("保护记录文件被删改过，已按上限处理。");
      }
      if (Number(data.restoreFailedCount) > 0) {
        parts.push("有部分文件没能写入恢复，请检查磁盘空间或安全软件。");
      }
      if (Number(data.strikesIn24h) > 0) {
        const limit = data.strikeLimit || 3;
        parts.push(
          `24 小时内异常计数：${data.strikesIn24h}/${limit}${data.limitReached ? "（已达上限）" : ""}。`,
        );
      }
      const backup = String(
        last?.backup ?? (isObject(data.startup) ? ((data.startup as Dict).backup ?? "") : ""),
      );
      if (backup) {
        parts.push(`改过的文件备份在：${backup}`);
      }
      detail = parts.join(" ") || "设定曾被改动，当前已恢复为官方版本。";
    }
  }
  return { label, tone, detail };
}

/** Brand-only About-page credit retained by the legacy read-only settings helper. */
export function kernelCredit(version: unknown): string {
  return `C.le. 内核 ${String(version)}`;
}

export function configuredModelValue(config: unknown): string {
  const cfg = (isObject(config) ? config : {}) as Dict;
  const defaults = isObject(cfg.agents) ? (cfg.agents as Dict).defaults : null;
  const model = isObject(defaults) ? (defaults as Dict).model : null;
  if (typeof model === "string") {
    return model;
  }
  if (isObject(model)) {
    return String(model.primary ?? model.model ?? model.id ?? "");
  }
  return "";
}

export function resultNeedsRestart(result: unknown): boolean {
  const r = (isObject(result) ? result : {}) as Dict;
  const restart = isObject(r.restart) ? (r.restart as Dict) : {};
  return (
    r.restartRequired === true ||
    r.requiresRestart === true ||
    restart.required === true ||
    restart.pending === true ||
    restart.started === true
  );
}

export function tokenCount(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return "—";
  }
  if (number >= 1e9) {
    return `${(number / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  }
  if (number >= 1e6) {
    return `${(number / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (number >= 1e3) {
    return `${(number / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return String(Math.round(number));
}

export const THEME_OPTIONS = Object.freeze([
  ["claw", "碧琪经典"],
  ["knot", "丝带柔粉"],
  ["dash", "彩虹点点"],
  ["custom", "自定义主题"],
]);
export const THEME_MODE_OPTIONS = Object.freeze([
  ["light", "浅色"],
  ["dark", "深色"],
  ["system", "跟随系统"],
]);
export const REASONING_OPTIONS = Object.freeze([
  ["off", "关闭"],
  ["low", "浅"],
  ["medium", "中"],
  ["high", "深"],
]);
export const SPEED_OPTIONS = Object.freeze([
  ["auto", "自动"],
  [true, "快速"],
  [false, "标准"],
]);
