// K6-15 skill-install card pure helpers (chat/skills-page display card only;
// unrelated to the K7 backend services). No DOM, no globals, no timers.

export type SkillInstallFile = {
  path: string;
  size?: number;
  isScript?: boolean;
};

export type SkillInstallSkill = {
  name: string;
  description?: string;
  dir?: string;
  duplicateOf?: string;
};

export type SkillInstallMcp = { name: string };
export type SkillSelection = string | { name: string; dir: string };

export type SkillInstallPreview = {
  token?: string;
  files?: SkillInstallFile[];
  skills?: SkillInstallSkill[];
  warnings?: unknown[];
  mcp?: unknown[];
  mcpWarnings?: unknown[];
};

export const SKILL_INSTALL_MESSAGES = Object.freeze({
  idle: "",
  previewing: "正在预览…",
  installing: "正在安装…",
  disconnected: "还没连上碧琪，稍等一下再试。",
  empty: "这个仓库里没有找到技能或 MCP 服务。",
  pick: "请选择要安装的技能。",
  previewFailed: "预览没有完成，再试一次。",
  installFailed: "安装没有完成，再试一次。",
});

export type SkillInstallStatusState = "idle" | "busy" | "ok" | "error";

export function statusText(
  message: string,
  state: SkillInstallStatusState,
): { text: string; state: SkillInstallStatusState } {
  return { text: message || "", state };
}

/** Preview results normalize to empty arrays so the card never crashes on a partial response. */
export function normalizePreview(result: SkillInstallPreview | null | undefined): {
  token: string;
  files: SkillInstallFile[];
  skills: SkillInstallSkill[];
  mcp: SkillInstallMcp[];
  mcpWarnings: string[];
} {
  const names = new Set<string>();
  if (Array.isArray(result?.mcp)) {
    for (const item of result.mcp) {
      const name = item && typeof item === "object" && "name" in item ? item.name : undefined;
      if (typeof name === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(name)) {
        names.add(name);
      }
    }
  }
  return {
    token: typeof result?.token === "string" ? result.token : "",
    files: Array.isArray(result?.files) ? result.files : [],
    skills: Array.isArray(result?.skills) ? result.skills : [],
    mcp: [...names].map((name) => ({ name })),
    mcpWarnings: Array.isArray(result?.mcpWarnings)
      ? result.mcpWarnings.filter(
          (line): line is string => typeof line === "string" && line.length > 0,
        )
      : [],
  };
}

export function skillChoices(skills: readonly SkillInstallSkill[]) {
  const counts = new Map<string, number>();
  for (const { name } of skills) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return skills.map(({ name, dir }) => {
    if ((counts.get(name) ?? 0) < 2) {
      return { key: name, label: name, selection: name };
    }
    const selection = { name, dir: dir || "." };
    return {
      key: JSON.stringify([name, selection.dir]),
      label: `${name} · ${selection.dir}`,
      selection,
    };
  });
}

export function pickedSkillNames(
  skills: readonly SkillInstallSkill[],
  checked: Readonly<Record<string, boolean>>,
): SkillSelection[] {
  return skillChoices(skills)
    .filter(({ key }) => checked[key] !== false)
    .map(({ selection }) => selection);
}

export const mcpChoiceKey = (name: string): string => `mcp:${name}`;

export function isScriptFile(file: SkillInstallFile): boolean {
  return file.isScript === true;
}

export function installedMessage(
  installed: readonly string[],
  mcp: readonly string[] = [],
): string {
  return [
    installed.length ? `已安装：${installed.join("、")}` : "",
    mcp.length ? `已安装 MCP：${mcp.join("、")}` : "",
  ]
    .filter(Boolean)
    .join("；");
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
