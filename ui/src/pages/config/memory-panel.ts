// Pure helpers migrated from super-pinkie's ui/injections/laolao-memory.js
// (K6-18 settings family). No DOM, no window globals, no timers.

export const MEMORY_MODE_LABELS = Object.freeze({
  chat: "唠嗑模式",
  project: "项目模式",
  thinking: "想法模式",
  learning: "学习模式",
  unrestricted: "无限制模式",
});

export const MEMORY_KIND_LABELS = Object.freeze({
  identity: "稳定身份",
  preference: "偏好",
  feedback: "纠正与默契",
  decision: "长期决策",
  fact: "稳定事实",
  reference: "参考位置",
});

export function modeLabel(mode: string | null | undefined): string {
  return MEMORY_MODE_LABELS[String(mode ?? "") as keyof typeof MEMORY_MODE_LABELS] || "当前模式";
}

export function kindLabel(kind: string | null | undefined): string {
  const value = String(kind ?? "");
  return MEMORY_KIND_LABELS[value as keyof typeof MEMORY_KIND_LABELS] || value;
}

/** Panel title / subtitle for the current mode. Metre uses its own wording. */
export function panelTitle(mode: string | null | undefined): { title: string; subtitle: string } {
  return mode === "metre"
    ? { title: "Metre · 长期记忆", subtitle: "只在 Metre 中保存和使用" }
    : { title: `${modeLabel(mode)} · 记忆匣`, subtitle: "物理独立保存，不会串到其他模式" };
}

/** Tags come from a free-form field; any of , ， ; ； separates them. */
export function parseTags(value: string | null | undefined): string[] {
  return String(value ?? "")
    .split(/[，,;；]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Format tags back into the editable field. */
export function formatTags(tags: readonly string[] | null | undefined): string {
  return Array.isArray(tags) ? tags.join("，") : "";
}

export type MemoryRecord = {
  id?: string;
  kind?: string;
  key?: string;
  text?: string;
  tags?: readonly string[];
  pinned?: boolean;
};

/** Build the payload for `pinkie.memory.remember`. When editing an existing
 *  record with an emptied key field, the original key is preserved. */
export function memoryPayload(
  editor: { kind: string; key: string; text: string; tags: string; pinned: boolean },
  sessionKey: string,
  editing: MemoryRecord | null = null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    sessionKey,
    id: editing?.id,
    kind: editor.kind,
    key: editor.key,
    text: editor.text,
    tags: parseTags(editor.tags),
    pinned: editor.pinned,
  };
  if (editing && !payload.key) {
    payload.key = editing.key;
  }
  return payload;
}

/** Status line after a successful memory list read. */
export function listStatus(count: number, mode: string | null | undefined): string {
  return `${count} 条记忆${mode === "project" ? " · 当前项目独立" : ""}`;
}
