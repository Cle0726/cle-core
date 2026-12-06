// Pure content/model for the onboarding card's mode-and-capability explainer
// strip (K8-3-FRONTEND-DESIGN.md components/onboarding/). No DOM, no gateway
// access, no third-party brand names.
//
// This is a short list of plain-language capability notes shown under the
// quick-prompt chips on first entry, e.g. what "放手程度" (autonomy level)
// controls, or that attachments are supported. Each note is a pure data
// record; the thin Lit view is responsible only for iterating and rendering
// them, so the content and its ordering stay unit-testable without a DOM.

export interface CapabilityNote {
  readonly id: string;
  /** Short heading, e.g. "放手程度". */
  readonly title: string;
  /** One sentence of plain-language explanation. */
  readonly description: string;
}

/**
 * The default capability notes shown on first entry. Order is the display
 * order; callers that need a different order or subset should filter/reorder
 * this array rather than hand-writing a new one, so the canonical Chinese
 * copy stays in one place.
 */
export const DEFAULT_CAPABILITY_NOTES: readonly CapabilityNote[] = [
  {
    id: "autonomy",
    title: "放手程度",
    description: "决定遇到需要确认的操作时，是先问你一声，还是自行决定继续。",
  },
  {
    id: "attachments",
    title: "附件",
    description: "可以把文件拖进输入框，一起作为这轮对话的参考内容。",
  },
  {
    id: "queue",
    title: "排队与插话",
    description: "运行中还能继续输入，新内容会先进队列，也能随时立即插话。",
  },
  {
    id: "stop",
    title: "随时停止",
    description: "运行中按 Esc 可以停止当前这轮；空闲时连按两次会清空输入框。",
  },
];

/** Finds a capability note by id, or `null` if none matches. */
export function findCapabilityNote(
  notes: readonly CapabilityNote[],
  id: string,
): CapabilityNote | null {
  return notes.find((note) => note.id === id) ?? null;
}
