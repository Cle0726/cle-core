// apps/metre-web/src/components/permissions/perm-policy.ts
// K8-3-FRONTEND-DESIGN.md §3.2 L240-241（放手程度与允许清单行）承接：
//   - laolao-metre-perm.js:61-75 的 exec.approvals.get/set，带 baseHash 乐观锁，最多重试 3 次，
//     只改 agents.metre 的三档（自动 / 问我 / 不跑命令）；
//   - laolao-metre-engine.js 的外部引擎 4 档放手程度（full-access / auto / auto-accept-edits /
//     approval-required），按 maxRuntimeMode 封顶——例如 Antigravity 适配器目前只接了
//     full-access，绝不能把其他三档摆出来给用户选，那是假的，点了也不会有真的效果，
//     要给出中文说明而不是静默隐藏。
// 纯逻辑：不碰 DOM，只通过注入的 ExecApprovalsGateway 读写，方便 Vitest 直接 mock。

export type SecurityMode = "full" | "allowlist" | "deny";
export type AskMode = "off" | "on-miss" | "always";

export interface AllowlistEntry {
  readonly id?: string;
  readonly pattern: string;
  readonly argPattern?: string;
}

export interface ExecApprovalsAgentConfig {
  security?: SecurityMode;
  ask?: AskMode;
  allowlist?: AllowlistEntry[];
}

export interface ExecApprovalsFile {
  version: number;
  defaults?: { security?: SecurityMode; ask?: AskMode };
  agents?: Record<string, ExecApprovalsAgentConfig>;
}

export interface ExecApprovalsSnapshot {
  readonly file: ExecApprovalsFile;
  readonly hash?: string;
}

export interface ExecApprovalsGateway {
  get(): Promise<ExecApprovalsSnapshot>;
  set(args: { file: ExecApprovalsFile; baseHash?: string }): Promise<ExecApprovalsSnapshot>;
}

export const AGENT_ID = "metre";
export const MAX_BASE_HASH_RETRIES = 3;

const BASE_HASH_CONFLICT_RE = /changed since last load|base hash/i;

export class BaseHashConflictError extends Error {
  constructor(message = "保存冲突：有人刚改过，已重试 3 次仍未写入") {
    super(message);
    this.name = "BaseHashConflictError";
  }
}

function isBaseHashConflict(error: unknown): boolean {
  const message = String((error as { message?: unknown } | null | undefined)?.message ?? error ?? "");
  return BASE_HASH_CONFLICT_RE.test(message);
}

function cloneFile(file: ExecApprovalsFile | undefined): ExecApprovalsFile {
  return structuredClone(file ?? { version: 1 });
}

/**
 * exec.approvals.get/set 的 baseHash 乐观锁重试：每次都重新 get 最新文件，
 * 用 mutate() 算出要写回的内容，set 失败且确认是 baseHash 冲突就重试，
 * 最多 maxRetries 次（默认 3，和 laolao-metre-perm.js / laolao-metre-allow.js 的旧实现一致）。
 * 非冲突错误直接向上抛出；重试次数耗尽后抛 BaseHashConflictError，不会无限重试。
 */
export async function withBaseHashRetry(
  gateway: ExecApprovalsGateway,
  mutate: (file: ExecApprovalsFile) => ExecApprovalsFile,
  maxRetries: number = MAX_BASE_HASH_RETRIES,
): Promise<ExecApprovalsSnapshot> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const snapshot = await gateway.get();
    const nextFile = mutate(cloneFile(snapshot.file));
    try {
      return await gateway.set({ file: nextFile, baseHash: snapshot.hash });
    } catch (error) {
      lastError = error;
      if (!isBaseHashConflict(error)) {
        throw error;
      }
    }
  }
  throw lastError instanceof Error ? new BaseHashConflictError(lastError.message) : new BaseHashConflictError();
}

// ---------- 内置会话放手程度：自动 / 问我 / 不跑命令三档 ----------

export type ApprovalLevelId = "auto" | "ask" | "off";

export interface ApprovalLevelDef {
  readonly id: ApprovalLevelId;
  readonly name: string;
  readonly hint: string;
  readonly security: SecurityMode;
  readonly ask: AskMode;
}

export const APPROVAL_LEVELS: readonly ApprovalLevelDef[] = [
  { id: "auto", name: "自动", hint: "命令直接跑（默认，和 Metre 一直以来一样）", security: "full", ask: "off" },
  { id: "ask", name: "问我", hint: "不在允许清单里的命令，先弹出来问你", security: "allowlist", ask: "on-miss" },
  { id: "off", name: "不跑命令", hint: "可以看、可以写方案，不跑任何命令", security: "deny", ask: "off" },
];

function agentConfigOf(file: ExecApprovalsFile | null | undefined): { security: SecurityMode; ask: AskMode } {
  const agent = file?.agents?.[AGENT_ID] ?? {};
  const defaults = file?.defaults ?? {};
  return {
    security: agent.security ?? defaults.security ?? "full",
    ask: agent.ask ?? defaults.ask ?? "off",
  };
}

/** 当前文件对应哪一档；三档都对不上时返回 'custom'（和旧 levelOf() 行为一致）。 */
export function approvalLevelOf(file: ExecApprovalsFile | null | undefined): ApprovalLevelId | "custom" {
  const { security, ask } = agentConfigOf(file);
  return APPROVAL_LEVELS.find((level) => level.security === security && level.ask === ask)?.id ?? "custom";
}

export async function loadApprovalLevel(gateway: ExecApprovalsGateway): Promise<ApprovalLevelId | "custom"> {
  const snapshot = await gateway.get();
  return approvalLevelOf(snapshot.file);
}

/** 切到某一档；baseHash 冲突按 withBaseHashRetry 的规矩重试，只改 security/ask，不动其它字段。 */
export async function setApprovalLevel(gateway: ExecApprovalsGateway, levelId: ApprovalLevelId): Promise<ApprovalLevelId> {
  const level = APPROVAL_LEVELS.find((candidate) => candidate.id === levelId);
  if (!level) {
    throw new Error("没有这一档：" + levelId);
  }
  await withBaseHashRetry(gateway, (file) => {
    const agents: Record<string, ExecApprovalsAgentConfig> = { ...file.agents };
    agents[AGENT_ID] = { ...agents[AGENT_ID], security: level.security, ask: level.ask };
    return { ...file, agents };
  });
  return level.id;
}

// ---------- 外部引擎 RuntimePolicy：按 maxRuntimeMode 封顶 ----------
//
// laolao-metre-engine.js 的外部引擎放手程度有 4 档，从「放得开」到「管得严」排列。
// 有的引擎适配器（例如 Antigravity）目前只实现了第一档，maxRuntimeMode 就是引擎自报的
// 「我最多支持到哪一档」。封顶规则：只保留排在 maxRuntimeMode 及更靠前（更放得开）的档位，
// 绝不展示超出引擎实际能力的虚假选项——那些选项点了不会有真的「每步都问」效果。

export type RuntimeModeId = "full-access" | "auto" | "auto-accept-edits" | "approval-required";

export interface RuntimeModeDef {
  readonly id: RuntimeModeId;
  readonly name: string;
}

/** 从放得开到管得严的顺序；封顶取的是这个顺序里 maxRuntimeMode 及之前的档位。 */
export const RUNTIME_MODE_ORDER: readonly RuntimeModeId[] = [
  "full-access",
  "auto",
  "auto-accept-edits",
  "approval-required",
];

export const RUNTIME_MODE_NAMES: Readonly<Record<RuntimeModeId, string>> = {
  "full-access": "全放手",
  auto: "自己判断",
  "auto-accept-edits": "改文件不问",
  "approval-required": "每步都问",
};

export interface RuntimePolicy {
  /** 引擎适配器实际支持到哪一档；超出这个档位的选项必须被过滤掉。 */
  readonly maxRuntimeMode: RuntimeModeId;
}

/** Antigravity 现在的适配器只接了 full-access；导出常量方便调用侧直接引用、不用现查目录。 */
export const ANTIGRAVITY_RUNTIME_POLICY: RuntimePolicy = { maxRuntimeMode: "full-access" };

/**
 * 按 maxRuntimeMode 封顶，返回这个引擎真正可选的档位列表（已按放得开→管得严排序）。
 * UI 只应该渲染这个函数返回的档位，不要自己再去读全量 RUNTIME_MODE_ORDER。
 */
export function availableRuntimeModes(policy: RuntimePolicy): RuntimeModeDef[] {
  const capIndex = RUNTIME_MODE_ORDER.indexOf(policy.maxRuntimeMode);
  const safeCapIndex = capIndex === -1 ? 0 : capIndex;
  return RUNTIME_MODE_ORDER.slice(0, safeCapIndex + 1).map((id) => ({ id, name: RUNTIME_MODE_NAMES[id] }));
}

export function isRuntimeModeAllowed(policy: RuntimePolicy, modeId: RuntimeModeId): boolean {
  return availableRuntimeModes(policy).some((mode) => mode.id === modeId);
}

/** 给封顶之后的菜单配一句中文说明，解释为什么某些档位看不到。 */
export function runtimeModeCapNote(policy: RuntimePolicy): string {
  if (policy.maxRuntimeMode === "full-access") {
    return "这个引擎目前只支持全放手，其他放手程度暂时选不了。";
  }
  return "这个引擎最多支持到「" + RUNTIME_MODE_NAMES[policy.maxRuntimeMode] + "」，更严格的档位暂时选不了。";
}
