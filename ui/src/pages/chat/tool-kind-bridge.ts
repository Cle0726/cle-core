// Keep DOM lookup separate from the shared, pure classifier. Consumers include
// the image strip, command output and stage; a wrong call id leaks another row's result.
import {
  KINDS,
  ING,
  DONE,
  GIT_ING,
  IMAGE_EXT,
  ofCommand,
  gitSub,
  refine,
  ing,
  done,
  runKind,
  baseName,
  isImagePath,
} from "./tool-kind.ts";

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value !== null && typeof value === "object" ? (value as Fields) : {};
}

function partType(part: Fields): string {
  return String(part.type ?? "")
    .toLowerCase()
    .replace(/[\s_-]/g, "");
}

function isToolCall(part: Fields): boolean {
  return (
    ["toolcall", "tooluse"].includes(partType(part)) ||
    (typeof part.name === "string" &&
      (part.arguments != null || part.args != null || part.input != null))
  );
}

export function rowCallId(row: Element | null | undefined): string {
  const host = row?.closest<HTMLElement>("[data-message-id]");
  const id = host?.dataset.messageId ?? "";
  const standalone = /^tool:[^:]+:([^:]+)/.exec(id);
  if (standalone) {
    return standalone[1] ?? "";
  }
  const match =
    /^(msg:.+?):timeline:(tool|result):(?:(fallback):)?(\d+)(?::timeline:(?:tool|result):(?:fallback:)?\d+)*$/.exec(
      id,
    );
  if (!host || !match) {
    return "";
  }

  // Detached previews without a pane are resolvable only in a single-pane document.
  let pane = host.closest("openclaw-chat-pane");
  if (!pane) {
    const panes = host.ownerDocument.querySelectorAll("openclaw-chat-pane");
    pane = panes.length === 1 ? (panes[0] ?? null) : null;
  }
  const messages = fields(fields(pane).state).chatMessages;
  if (!Array.isArray(messages)) {
    return "";
  }
  const rows = (messages as unknown[]).map(fields);
  const assistants = rows.filter(
    (message) => String(message.role ?? "").toLowerCase() === "assistant",
  );
  const source = match[1] ?? "";
  const explicit = source.slice(4);
  const byId = assistants.filter((m) => m.id === explicit || m.messageId === explicit);
  if (byId.length > 1) {
    return "";
  }
  let message: Fields | undefined = byId[0];
  if (!message) {
    const keyed = /^msg:assistant:(\d+):(\d+)$/.exec(source);
    if (!keyed) {
      return "";
    }
    const indexed = rows[Number(keyed[2])];
    const candidates = assistants.filter((m) => String(m.timestamp) === keyed[1]);
    message =
      indexed && candidates.includes(indexed)
        ? indexed
        : candidates.length === 1
          ? candidates[0]
          : undefined;
  }
  if (!message) {
    return "";
  }
  const content = Array.isArray(message.content) ? (message.content as unknown[]).map(fields) : [];
  const index = Number(match[4]);
  const part = content[index] ?? {};
  if (match[3]) {
    if (index !== 0 || content.some((p) => isToolCall(p) || partType(p) === "toolresult")) {
      return "";
    }
  } else if (match[2] === "tool" ? !isToolCall(part) : partType(part) !== "toolresult") {
    return "";
  }
  const partId = match[3]
    ? undefined
    : part.callId || part.toolCallId || part.tool_call_id || part.id;
  return String(
    partId ||
      message.toolCallId ||
      message.tool_call_id ||
      message.toolUseId ||
      message.tool_use_id ||
      "",
  );
}

const toolKind = Object.freeze({
  KINDS,
  ING,
  DONE,
  GIT_ING,
  IMAGE_EXT,
  ofCommand,
  gitSub,
  refine,
  ing,
  done,
  runKind,
  baseName,
  isImagePath,
  rowCallId,
});

// Honor an earlier legacy owner. If the legacy injection loads later its
// compatible assignment remains valid; neither implementation installs a watcher.
export function installToolKind(target: object): void {
  if (!Reflect.get(target, "__pinkieToolKind")) {
    Reflect.set(target, "__pinkieToolKind", toolKind);
  }
}
