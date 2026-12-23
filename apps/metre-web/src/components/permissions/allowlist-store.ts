// apps/metre-web/src/components/permissions/allowlist-store.ts
// K8-3-FRONTEND-DESIGN.md §3.2 L240-241（允许清单增删改查与去重纯状态机）承接 laolao-metre-allow.js：
//   - 数据全走 exec.approvals.get/set（perm-policy.ts 的 withBaseHashRetry），只改
//     agents.metre.allowlist，其它字段（defaults、其它代理、security/ask）原样带回去；
//   - security/ask 的含义归第五批 P2「放手程度」（perm-policy.ts），这里只读来显示一句说明；
//   - 清单真正参与放行：security 是 allowlist，而且不是「每条都问」（ask === 'always' 时内核先问，
//     清单不算数）；
//   - 单独一个 * 且没有 argPattern 才是内核的 bare wildcard（放行全部）；带参数的 * 不是放行全部；
//   - pattern 去重按 trim 后的原文比较，不区分大小写由内核自己处理（Windows 不分大小写，
//     macOS/Linux 分大小写——这里不重复判断，原样传给内核）。
// 纯逻辑：不碰 DOM，方便 Vitest 直接验证状态机，不连真网关。

import {
  AGENT_ID,
  withBaseHashRetry,
  type AllowlistEntry,
  type AskMode,
  type ExecApprovalsFile,
  type ExecApprovalsGateway,
  type SecurityMode,
} from "./perm-policy.js";

export const MAX_PATTERN_LENGTH = 200;

export interface AllowlistPolicySnapshot {
  readonly security: SecurityMode;
  readonly ask: AskMode;
}

function policyOf(file: ExecApprovalsFile | null | undefined): AllowlistPolicySnapshot {
  const agent = file?.agents?.[AGENT_ID] ?? {};
  const defaults = file?.defaults ?? {};
  return {
    security: agent.security ?? defaults.security ?? "full",
    ask: agent.ask ?? defaults.ask ?? "off",
  };
}

/** 清单里的条目：过滤掉没有有效 pattern 字符串的脏数据。 */
export function entriesOf(file: ExecApprovalsFile | null | undefined): AllowlistEntry[] {
  const list = file?.agents?.[AGENT_ID]?.allowlist;
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter(
    (entry): entry is AllowlistEntry =>
      Boolean(entry) && typeof entry === "object" && typeof entry.pattern === "string" && entry.pattern.trim().length > 0,
  );
}

function normPattern(pattern: string): string {
  return String(pattern ?? "").trim();
}

export function isBareStarPattern(pattern: string): boolean {
  return normPattern(pattern) === "*";
}

/** 清单是否真正在生效：security 必须是 allowlist，且不是「每条都问」（ask !== 'always'）。 */
export function allowlistIsLive(file: ExecApprovalsFile | null | undefined): boolean {
  const { security, ask } = policyOf(file);
  return security === "allowlist" && ask !== "always";
}

/** 清单里是否有「裸 *」（无 argPattern 的单独一个 *），即放行全部命令。 */
export function hasBareStarEntry(file: ExecApprovalsFile | null | undefined): boolean {
  return entriesOf(file).some((entry) => isBareStarPattern(entry.pattern) && !entry.argPattern);
}

/** 一句话说明清单现在起不起作用（对应旧 levelNote()，只读 security/ask，不改）。 */
export function allowlistLevelNote(file: ExecApprovalsFile | null | undefined): string {
  const { security, ask } = policyOf(file);
  if (security === "deny") {
    return "放手程度现在是「不跑命令」，这份清单暂时不起作用。";
  }
  if (ask === "always") {
    return "放手程度现在是每条命令都先问你，清单暂时不起作用。";
  }
  if (!allowlistIsLive(file)) {
    return "放手程度现在是「自动」：命令都直接跑，这份清单暂时不起作用；换到「问我」才按它放行。";
  }
  if (hasBareStarEntry(file)) {
    return "清单里有「全部命令」，所以都会直接跑，不再问你。";
  }
  return ask === "off" ? "清单里的命令直接跑，清单外的不跑。" : "清单里的命令直接跑，清单外的先问你。";
}

/**
 * 校验要新增的 pattern；返回空字符串表示没问题，否则返回要显示给用户的中文原因。
 * 和旧 problem() 一致：空值、带换行、超长、与现有条目重复都挡掉。
 */
export function validateNewPattern(pattern: string, existing: readonly AllowlistEntry[]): string {
  const trimmed = normPattern(pattern);
  if (!trimmed) {
    return "先写一个命令名或路径。";
  }
  if (/[\r\n]/.test(pattern)) {
    return "一次只写一条，不要换行。";
  }
  if ([...trimmed].length > MAX_PATTERN_LENGTH) {
    return `太长了（最多 ${MAX_PATTERN_LENGTH} 个字）。`;
  }
  if (existing.some((entry) => normPattern(entry.pattern) === trimmed)) {
    return "清单里已经有这一条了。";
  }
  return "";
}

export interface AddOutcome {
  readonly added: boolean;
  /** 当输入是裸 * 且还没二次确认时为 true：UI 需要再提示一次「确认放行全部」再调用 confirmed=true 重试。 */
  readonly needsBareStarConfirm: boolean;
  readonly note: string;
}

/**
 * 新增一条允许清单项，带 baseHash 乐观锁重试（最多 3 次，复用 perm-policy.ts 的规矩）。
 * 单独一个 * 需要两步确认：第一次调用（confirmed=false）只返回 needsBareStarConfirm=true 和
 * 对应提示语，不实际写入；拿到确认后调用方按 confirmed=true 重新调用才真正写盘。
 */
export async function addAllowlistEntry(
  gateway: ExecApprovalsGateway,
  pattern: string,
  options: { confirmed?: boolean } = {},
): Promise<AddOutcome> {
  const snapshot = await gateway.get();
  const file = snapshot.file;
  const existing = entriesOf(file);
  const problem = validateNewPattern(pattern, existing);
  if (problem) {
    return { added: false, needsBareStarConfirm: false, note: problem };
  }

  const trimmed = normPattern(pattern);
  if (isBareStarPattern(trimmed) && !options.confirmed) {
    const note = allowlistIsLive(file)
      ? "单独一个 * 会放行所有命令，以后不再问你。确定的话再点一次「确认放行全部」。"
      : "单独一个 * 只有换到「问我」并且按允许清单放行时才会放行全部；现在的档位下清单不起作用。确定的话再点一次「确认放行全部」。";
    return { added: false, needsBareStarConfirm: true, note };
  }

  await withBaseHashRetry(gateway, (nextFile) => {
    const agents = { ...nextFile.agents };
    const agent = { ...agents[AGENT_ID] };
    const list = entriesOf(nextFile);
    // A concurrent edit can introduce a restricted rule after validation.
    // Recheck every fresh snapshot before reporting an unconditional grant.
    const matches = list.filter((entry) => normPattern(entry.pattern) === trimmed);
    if (matches.length > 0 && matches.every((entry) => entry.argPattern)) {
      throw new Error("已有的允许规则限制了参数，无法直接设为始终允许。请使用允许一次。");
    }
    agent.allowlist = matches.length > 0 ? list : [...list, { pattern: trimmed }];
    agents[AGENT_ID] = agent;
    return { ...nextFile, agents };
  });

  return { added: true, needsBareStarConfirm: false, note: "" };
}

/** 删除一条允许清单项；有 id 按 id 匹配，否则按 pattern 原文匹配。幂等：删不存在的条目不报错。 */
export async function removeAllowlistEntry(gateway: ExecApprovalsGateway, entry: Pick<AllowlistEntry, "id" | "pattern">): Promise<void> {
  await withBaseHashRetry(gateway, (file) => {
    const agents = { ...file.agents };
    const agent = { ...agents[AGENT_ID] };
    const list = entriesOf(file).filter((candidate) =>
      entry.id ? candidate.id !== entry.id : normPattern(candidate.pattern) !== normPattern(entry.pattern),
    );
    if (list.length) {
      agent.allowlist = list;
    } else {
      delete agent.allowlist;
    }
    agents[AGENT_ID] = agent;
    return { ...file, agents };
  });
}

export interface AllowlistSnapshotView {
  readonly entries: readonly AllowlistEntry[];
  readonly isLive: boolean;
  readonly hasBareStar: boolean;
  readonly note: string;
}

/** 组合视图：加载一次最新文件，拼出清单状态机需要的全部只读字段（供 UI 直接渲染）。 */
export async function loadAllowlistView(gateway: ExecApprovalsGateway): Promise<AllowlistSnapshotView> {
  const snapshot = await gateway.get();
  const { file } = snapshot;
  return {
    entries: entriesOf(file),
    isLive: allowlistIsLive(file),
    hasBareStar: hasBareStarEntry(file),
    note: allowlistLevelNote(file),
  };
}
