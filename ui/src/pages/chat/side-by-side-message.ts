const SIDE_BY_SIDE_CONFLICTING_ACTIONS = new Set([
  "编辑",
  "上一版",
  "下一版",
  "重新回答",
  "换个模型重新回答",
  "并排再答",
]);

export function isSideBySideConflictingAction(label: string): boolean {
  return SIDE_BY_SIDE_CONFLICTING_ACTIONS.has(label);
}

function entryId(value: unknown): string {
  if (!value || typeof value !== "object") {
    return "";
  }
  const meta = (value as { ["__openclaw"]?: { id?: unknown } })["__openclaw"];
  return typeof meta?.id === "string" ? meta.id : "";
}

export function sideBySideUserEntryForAnswer(
  history: readonly unknown[],
  answers: readonly unknown[],
): string {
  return sideBySideUserEntryFromIndex(sideBySideUserEntries(history), answers);
}

export function sideBySideUserEntries(history: readonly unknown[]): ReadonlyMap<string, string> {
  const entries = new Map<string, string>();
  let user = "";
  for (const item of history) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const role = (item as { role?: unknown }).role;
    if (role === "user") {
      user = entryId(item);
    } else if (role === "assistant") {
      const id = entryId(item);
      if (id && user) {
        entries.set(id, user);
      }
    }
  }
  return entries;
}

export function sideBySideUserEntryFromIndex(
  entries: ReadonlyMap<string, string>,
  answers: readonly unknown[],
): string {
  const answerId = answers.map(entryId).findLast(Boolean);
  return answerId ? entries.get(answerId) || "" : "";
}
