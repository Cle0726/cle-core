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
  empty: "这个仓库里没有找到技能。",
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
} {
  return {
    token: typeof result?.token === "string" ? result.token : "",
    files: Array.isArray(result?.files) ? result.files : [],
    skills: Array.isArray(result?.skills) ? result.skills : [],
  };
}

export function pickedSkillNames(
  skills: readonly SkillInstallSkill[],
  checked: Readonly<Record<string, boolean>>,
): string[] {
  return skills.filter((skill) => checked[skill.name] !== false).map((skill) => skill.name);
}

export function isScriptFile(file: SkillInstallFile): boolean {
  return file.isScript === true;
}

export function installedMessage(installed: readonly string[]): string {
  return `已安装：${installed.join("、")}`;
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
