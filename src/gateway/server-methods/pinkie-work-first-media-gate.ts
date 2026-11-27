/**
 * C.le. (apply-work-first-media-gate): media-bearing finals and blocks skip the
 * model transcript before_message_write hook, so a draft the work-first rules
 * rejected could still reach the user through the gateway's media mirror.
 * Recheck the delivery decision with the same hook before delivering:
 * blocked -> nothing is delivered; rewritten text -> the new text is delivered
 * with the media kept; unchanged -> the payload is delivered as is.
 * Only main / project / thinking / learning sessions are gated; subagent,
 * internal-session-effects, cron and heartbeat sessions are left alone.
 */
import type { AgentMessage } from "../../agents/runtime/index.js";
import type { ReplyPayload } from "../../auto-reply/reply-payload.js";

type BeforeMessageWrite = (params: {
  message: AgentMessage;
  agentId?: string;
  sessionKey?: string;
}) => AgentMessage | null;

const GATED_SESSION = /^agent:(?:main|project|thinking|learning):/;
const UNGATED_SESSION = /:(?:subagent|internal-session-effects|cron|heartbeat):/;

function textOf(message: AgentMessage): string | undefined {
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return undefined;
  }
  return content
    .filter((part) => (part as { type?: unknown })?.type === "text")
    .map((part) => String((part as { text?: unknown }).text ?? ""))
    .join("\n");
}

export function pinkieWorkFirstMediaPayload(
  payload: ReplyPayload,
  info: { kind: string },
  sessionKey: string | undefined,
  agentId: string | undefined,
  beforeMessageWrite: BeforeMessageWrite,
): ReplyPayload | null {
  const key = String(sessionKey ?? "");
  if (
    (info?.kind !== "final" && info?.kind !== "block") ||
    !GATED_SESSION.test(key) ||
    UNGATED_SESSION.test(key)
  ) {
    return payload;
  }
  const original = String(payload?.text ?? "");
  const message = beforeMessageWrite({
    ...(agentId ? { agentId } : {}),
    sessionKey: key,
    message: {
      role: "assistant",
      stopReason: "stop",
      __pinkieDeliveryMirror: true,
      content: [{ type: "text", text: original }],
    } as unknown as AgentMessage,
  });
  if (!message) {
    return null;
  }
  const text = textOf(message);
  return typeof text === "string" && text !== original ? { ...payload, text } : payload;
}
