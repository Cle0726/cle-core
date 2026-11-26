// The gateway re-injects a finished reply as an `:assistant-media` mirror so
// its attachments reach the chat; the native reply it copies must not render
// twice. Only work sessions get this, never their subagent/cron/heartbeat lanes.
const WORK_FIRST_SESSION = /^agent:(?:main|project|thinking|learning):/;
const WORK_FIRST_EXCLUDED = /:(?:subagent|internal-session-effects|cron|heartbeat):/;
const MIRROR_WINDOW_MS = 120_000;

type Row = Record<string, unknown>;

function asRow(value: unknown): Row | null {
  return value && typeof value === "object" ? (value as Row) : null;
}

function openclawMeta(row: Row | null): Row | null {
  return asRow(row?.["__openclaw"]);
}

function deliveryText(row: Row | null): string {
  const content = row?.content;
  const raw =
    typeof content === "string"
      ? content
      : (Array.isArray(content) ? content : [])
          .map((part) => asRow(part))
          .filter((part) => part?.type === "text")
          .map((part) => String(part?.text || ""))
          .join("\n");
  return raw
    .replace(/^\s*MEDIA:[^\r\n]*$/gim, "")
    .replace(/\s+/g, "")
    .trim();
}

function isMediaMirror(row: Row | null): boolean {
  const key = row?.idempotencyKey || openclawMeta(row)?.idempotencyKey;
  return (
    row?.role === "assistant" &&
    row?.provider === "openclaw" &&
    row?.model === "gateway-injected" &&
    typeof key === "string" &&
    key.endsWith(":assistant-media")
  );
}

function replacesNativeReply(prior: Row | null, mirror: Row | null): boolean {
  if (!isMediaMirror(mirror) || prior?.role !== "assistant" || prior?.provider === "openclaw") {
    return false;
  }
  if (!/^(?:stop|end_turn)$/.test(String(prior?.stopReason || ""))) {
    return false;
  }
  const now = Number(mirror?.timestamp || openclawMeta(mirror)?.recordTimestampMs || 0);
  const before = Number(openclawMeta(prior)?.recordTimestampMs || prior?.timestamp || 0);
  if (!(now > 0 && before > 0 && now >= before && now - before < MIRROR_WINDOW_MS)) {
    return false;
  }
  const text = deliveryText(prior);
  return Boolean(text) && text === deliveryText(mirror);
}

export function workFirstDeliveryMessages<T>(
  messages: T[],
  options: { sessionKey?: unknown } | undefined,
): T[] {
  const sessionKey = String(options?.sessionKey || "");
  if (!WORK_FIRST_SESSION.test(sessionKey) || WORK_FIRST_EXCLUDED.test(sessionKey)) {
    return messages;
  }
  const output: T[] = [];
  for (const message of messages) {
    const prior = output.length > 0 ? output[output.length - 1] : undefined;
    if (replacesNativeReply(asRow(prior), asRow(message))) {
      output.pop();
    }
    output.push(message);
  }
  return output.length === messages.length ? messages : output;
}
