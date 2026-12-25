/**
 * Super Pinkie patch apply-context-budget: shared relative policy for native compaction.
 *
 * Same rules as Super Pinkie `services/context/budget.mjs` (the module the patch installs as
 * `dist/pinkie-context-budget.mjs`). The policy file is `context-policy.json` under
 * `PINKIE_STATE_ROOT` (default `~/Library/Application Support/SuperPinkie`); when it is missing
 * or a value is out of range, the built-in defaults apply.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type PinkieCompactionBudget = {
  window: number;
  threshold: number;
  reserve: number;
  keepRecent: number;
  targetRatio: number;
  triggerRatio: number;
};

export type PinkieContextBreakdown = {
  rules: number;
  files: number;
  skills: number;
  tools: number;
  toolCount: number;
  skillCount: number;
  fileCount: number;
  at: number;
};

type PinkieContextPolicy = {
  triggerRatio?: unknown;
  targetRatio?: unknown;
  unknownContextWindow?: unknown;
};

function resolvePinkieStateRoot(): string {
  return (
    process.env.PINKIE_STATE_ROOT ||
    path.join(os.homedir(), "Library/Application Support/SuperPinkie")
  );
}

function readPinkieContextPolicy(): PinkieContextPolicy {
  try {
    const parsed: unknown = JSON.parse(
      fs.readFileSync(path.join(resolvePinkieStateRoot(), "context-policy.json"), "utf8"),
    );
    return parsed && typeof parsed === "object" ? (parsed as PinkieContextPolicy) : {};
  } catch {
    return {};
  }
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const SMALL_WINDOW_TOKENS = 256_000;
const SMALL_WINDOW_KEEP_RATIO = 0.3;

/** Compaction trigger, reserve and recent-tail budget for one context window. */
export function compactionBudget(window: unknown): PinkieCompactionBudget {
  const policy = readPinkieContextPolicy();
  // 所有模式使用同一条触发边界：实际窗口到 85% 才允许压缩。
  const ratio =
    finiteNumber(policy.triggerRatio) && policy.triggerRatio >= 0.6 && policy.triggerRatio <= 0.95
      ? policy.triggerRatio
      : 0.85;
  // 已知模型必须尊重它声明的真实最大窗口；只有完全未知时才使用本机配置的一百万 fallback。
  const fallback =
    finiteNumber(policy.unknownContextWindow) && policy.unknownContextWindow > 0
      ? Math.floor(policy.unknownContextWindow)
      : 1000000;
  const tokens = finiteNumber(window) && window > 0 ? Math.floor(window) : fallback;
  // 压缩目标必须明显低于触发线，否则摘要、System Prompt 与当前请求重新加回后会立刻再次越线。
  const targetRatio =
    finiteNumber(policy.targetRatio) && policy.targetRatio >= 0.35 && policy.targetRatio <= 0.75
      ? policy.targetRatio
      : 0.6;
  const threshold = Math.max(1, Math.floor(tokens * ratio));
  const requestedKeep = Math.max(1, Math.floor(tokens * targetRatio));
  // 至少为摘要、工具定义和下一次回复留出 15% 窗口；小窗口保底留 4096 tokens。
  const workingHeadroom = Math.max(4096, Math.floor(tokens * 0.15));
  // 小窗口（≤256K）的原始尾部再压到窗口的 30%：全局 keepRecentTokens 往往按 1M 模型配置，
  // 压在 128K 模型上时压缩后几乎立刻又越线，表现为反复「整理上下文」。大窗口沿用原公式。
  const smallWindowCap =
    tokens <= SMALL_WINDOW_TOKENS
      ? Math.max(1, Math.floor(tokens * SMALL_WINDOW_KEEP_RATIO))
      : Number.POSITIVE_INFINITY;
  const keepRecent = Math.min(
    requestedKeep,
    Math.max(1, threshold - workingHeadroom),
    smallWindowCap,
  );
  return {
    window: tokens,
    threshold,
    reserve: tokens - threshold,
    keepRecent,
    targetRatio,
    triggerRatio: ratio,
  };
}

type ConfigModelEntry = { id?: unknown; contextTokens?: unknown; contextWindow?: unknown };
type ConfigAgentEntry = { id?: unknown; contextTokens?: unknown };
type PinkieWindowConfig = {
  models?: { providers?: Record<string, { models?: ConfigModelEntry[] } | undefined> };
  agents?: {
    list?: ConfigAgentEntry[];
    entries?: Record<string, ConfigAgentEntry | undefined>;
    defaults?: { contextTokens?: unknown };
  };
};
type PinkieWindowSession = {
  key?: unknown;
  modelProvider?: unknown;
  model?: unknown;
  contextTokens?: unknown;
};

function positiveSafeInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : undefined;
}

/** The selected model's current declaration wins over a last-turn session cache. */
export function sessionContextWindow(
  session: PinkieWindowSession | null | undefined,
  cfg: unknown,
  fallback?: unknown,
): number | undefined {
  const config = (cfg ?? undefined) as PinkieWindowConfig | undefined;
  const provider = typeof session?.modelProvider === "string" ? session.modelProvider : undefined;
  const model = typeof session?.model === "string" ? session.model : "";
  const id =
    provider && model.startsWith(provider + "/") ? model.slice(provider.length + 1) : model;
  const providerModels = provider ? config?.models?.providers?.[provider]?.models : undefined;
  const entry = Array.isArray(providerModels)
    ? providerModels.find((candidate) => candidate?.id === id)
    : undefined;
  const declared =
    positiveSafeInteger(entry?.contextTokens) ?? positiveSafeInteger(entry?.contextWindow);
  const agentId = typeof session?.key === "string" ? session.key.split(":")[1] : undefined;
  const agentList = config?.agents?.list;
  const agent =
    (Array.isArray(agentList)
      ? agentList.find((candidate) => candidate?.id === agentId)
      : undefined) ?? (agentId === undefined ? undefined : config?.agents?.entries?.[agentId]);
  const agentCap =
    positiveSafeInteger(agent?.contextTokens) ??
    positiveSafeInteger(config?.agents?.defaults?.contextTokens);
  const window =
    declared ?? positiveSafeInteger(session?.contextTokens) ?? positiveSafeInteger(fallback);
  return window && agentCap ? Math.min(window, agentCap) : window;
}

type PinkieSystemPromptReport = {
  source?: unknown;
  generatedAt?: unknown;
  systemPrompt?: { projectContextChars?: unknown; nonProjectContextChars?: unknown };
  skills?: { promptChars?: unknown; entries?: unknown };
  tools?: { schemaChars?: unknown; listChars?: unknown; entries?: unknown };
  injectedWorkspaceFiles?: unknown;
};

/**
 * Per-category sizes of what the last run sent, from the session's own systemPromptReport.
 * Characters only; the page turns them into an estimate. Skills sit inside the non-project part
 * of the system prompt.
 */
export function contextBreakdown(report: unknown): PinkieContextBreakdown | undefined {
  const value = report as PinkieSystemPromptReport | null | undefined;
  if (value?.source !== "run") {
    return undefined;
  }
  const count = (raw: unknown) => (finiteNumber(raw) && raw > 0 ? Math.floor(raw) : 0);
  const skills = count(value.skills?.promptChars);
  const nonProject = count(value.systemPrompt?.nonProjectContextChars);
  const files = Array.isArray(value.injectedWorkspaceFiles) ? value.injectedWorkspaceFiles : [];
  return {
    rules: Math.max(0, nonProject - skills),
    files: count(value.systemPrompt?.projectContextChars),
    skills,
    tools: count(value.tools?.schemaChars) + count(value.tools?.listChars),
    toolCount: Array.isArray(value.tools?.entries) ? value.tools.entries.length : 0,
    skillCount: Array.isArray(value.skills?.entries) ? value.skills.entries.length : 0,
    fileCount: files.filter((file) => !(file as { missing?: unknown } | null)?.missing).length,
    at: count(value.generatedAt),
  };
}

/**
 * Size of what every request carries besides the conversation (system prompt and tool
 * definitions), from the last run's report. Compaction only measures the conversation, so
 * without this the context meter fell to a few percent and jumped back on the next message.
 */
export function contextOverheadTokens(report: unknown): number {
  const value = report as PinkieSystemPromptReport | null | undefined;
  if (value?.source !== "run") {
    return 0;
  }
  const count = (raw: unknown) => (finiteNumber(raw) && raw > 0 ? raw : 0);
  return Math.ceil(
    (count(value.systemPrompt?.projectContextChars) +
      count(value.systemPrompt?.nonProjectContextChars) +
      count(value.tools?.schemaChars)) /
      4,
  );
}
