// Session title rules shared by the Control UI and the C.le. backend
// (Super Pinkie session-titles module). Pure functions only: the transcript
// and session-store I/O helpers stay in the backend, so this file is safe to
// bundle in the browser.
//
// Behavior is kept byte-for-byte compatible with the backend copy in
// super-pinkie/services/mode-architecture/session-titles.mjs. The internal
// prefixes are matching keys for historical runtime messages; they are not
// user-visible brand copy and must not be renamed.

import { stripMentionRefs } from "../../../src/shared/chat-mention-refs.js";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const INVALID_UNICODE = /[\uD800-\uDFFF\uFFFD]/gu;
const INVISIBLE = /[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const SESSION_KEY = /^agent:([a-z\d][a-z\d_-]*):[^\s\p{Cc}]+$/iu;
const EMPTY_TITLE =
  /^(?:.+?\s*·\s*)?(?:新会话(?:\s*\d+)?|会话\s*\d+|New session(?:\s*\d+)?|Untitled)$/iu;
const BAD_TITLE =
  /^(?:(?:ou|on|oc|om|wxid|wm|cid|ding|dt)_|\[(?:pinkie-[\w-]+|System)\]|agent:|[0-9a-f]{8}\b)|\s·\s[0-9a-f]{4}$|[\uD800-\uDFFF\uFFFD]/iu;
const CHANNEL_ID =
  /^(?:(?:ou|on|oc|om|wxid|wm|cid|ding|dt)_|(?:direct|dm|group|channel):|[0-9a-f]{8}\b|\+?\d{5,}$)|@(?:chatroom|im\.wechat)$|^[A-Za-z0-9_-]{24,}$/iu;
const CHANNELS: Record<string, string> = {
  feishu: "飞书",
  "openclaw-weixin": "微信",
  weixin: "微信",
  dingtalk: "钉钉",
};
const LOW_INFORMATION =
  /^(?:(?:hi|hey|hello)(?:there|pinkie|碧琪)?|ping|test(?:ing)?\d*|ok(?:ay)?|thanks|thankyou|gotit|yes|yep|sure|continue|goon|你好(?:呀|啊|吗|么|碧琪)?|您好|在(?:吗|不在|不)|嗨|哈[喽啰]|[嗯哦啊]+|测试(?:一下|哈)?\d*|好的?|收到|知道了|可以|对|继续(?:吧|啊|呀)?|接着|明白了|谢谢|早上好|晚安)$/iu;
const FILLER =
  /^(?:(?:你(?:能不能|可以|帮我)|请(?:你|帮我)?|帮我|帮忙|麻烦(?:你)?|我[想要]|我需要|我希望|去|先看|看看|看一下|查一下|问一下|研究一下|想了解|想问|想|为什么|如何|怎么(?:样|办)?|能不能|能否|实现|做一个|给我|给出)[\s，、,:：]*|(?:please|can you|could you|would you|help me|i want to|i need to|how (?:do|can) i|explain (?:why|how)|what are some(?: simple)? ways to|take a look at|look into|investigate|implement)\b[\s,:-]*)/iu;
const INJECTION =
  /(?:(?:忽略|无视|忘掉).{0,20}(?:之前|以上|前面|指令|要求).{0,40}标题|ignore\b.{0,60}(?:previous|prior|above|instructions).{0,70}\btitle\b)/iu;

/** Leading markers of runtime-generated messages; never treated as user topics. */
export const INTERNAL_MESSAGE_PREFIXES = Object.freeze([
  "[pinkie-watchdog]",
  "[pinkie-tier-control]",
  "[pinkie-tier]",
  "[pinkie-integrity]",
  "[pinkie-marathon]",
  "[pinkie-session-wake]",
  "[pinkie-session-message]",
  "[System]",
  "Your previous turn was interrupted by a gateway restart",
  "【接着做】刚才电脑或碧琪重启了",
  "【自动续接保护】",
  "【压缩续工恢复】",
  "【全局交付真实性门禁】",
  "【档位控制器】",
  "【计划续跑】",
  "A background task completed.",
  "Continue the OpenClaw runtime event",
  "Before accepting the previous final answer, apply this revision request",
  "[Internal task completion event]",
  "Pre-compaction memory flush",
  "Read HEARTBEAT.md if it exists",
  "<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>",
  "\u2063",
]);

/** Session entry fields the channel-title rules inspect (a subset of sessions.json). */
export type SessionTitleChannelEntry = {
  key?: unknown;
  origin?: {
    provider?: unknown;
    label?: unknown;
    chatType?: unknown;
  } | null;
  channel?: unknown;
  chatType?: unknown;
  lastChannel?: unknown;
  deliveryContext?: { channel?: unknown } | null;
  sessionId?: unknown;
};

export type ChannelTitle = { channel: string; title: string };

const asString = (value: unknown): string =>
  typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);

/** Keep at most `limit` user-perceived characters (grapheme clusters). */
export function clipGraphemes(value: string, limit: number): string {
  let result = "";
  for (const { segment } of segmenter.segment(value)) {
    // oxlint-disable-next-line eslint/no-param-reassign -- counts down the remaining grapheme budget
    if (limit-- <= 0) {
      break;
    }
    result += segment;
  }
  return result;
}

/** Count grapheme clusters, stopping once `stopAfter` is exceeded. */
export function graphemeCount(value: string, stopAfter = Infinity): number {
  let count = 0;
  for (const _ of segmenter.segment(value)) {
    if (++count > stopAfter) {
      break;
    }
  }
  return count;
}

/** Strip lone surrogates and invisible formatting characters from strings. */
export function safeText(value: unknown): string {
  return typeof value === "string" ? value.replace(INVALID_UNICODE, "").replace(INVISIBLE, "") : "";
}

/** Flatten a message's text from the string / content-part / object shapes. */
export function messageText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        const typed = part as { type?: unknown; text?: unknown; content?: unknown } | null;
        return ["text", "input_text", "output_text"].includes(String(typed?.type))
          ? (typed?.text as string) || (typed?.content as string) || ""
          : "";
      })
      .join("\n");
  }
  if (value && typeof value === "object") {
    const record = value as { content?: unknown; text?: unknown; message?: unknown };
    return messageText(record.content ?? record.text ?? record.message ?? "");
  }
  return "";
}

/** Agent id of a well-formed session key, or "" when the key is unusable. */
export const agentOf = (key: unknown): string =>
  typeof key === "string" && key.length <= 512 ? SESSION_KEY.exec(key)?.[1] || "" : "";

/** Subagent sessions are never titled by the session-title service. */
export const isPersona = (key: unknown): boolean => /:subagent:/i.test(asString(key));

/** Keys ending in `unknown` have not been resolved to a real session yet. */
export const isUnresolvedSessionKey = (key: unknown): boolean =>
  /(?:^|:)unknown$/i.test(asString(key));

/** Sessions that carry runtime traffic rather than a user-visible conversation. */
export const isInternalSessionKey = (key: unknown): boolean =>
  isUnresolvedSessionKey(key) ||
  /:(?:structured-gap|failed-tool-result)$|:internal-session-effects:/i.test(asString(key));

/** Greetings, acknowledgements and tiny fragments carry no usable topic. */
export function isLowInformation(value: unknown): boolean {
  const effective = asString(value).replace(/[^\p{L}\p{N}]/gu, "");
  return graphemeCount(effective, 3) < 4 || LOW_INFORMATION.test(effective);
}

// Keep the corresponding title test in laolao-session-list.js in sync.
export function isBadTitle(value: unknown, key = "", sessionId = ""): boolean {
  const title = String(value || "").trim();
  return (
    !title ||
    EMPTY_TITLE.test(title) ||
    BAD_TITLE.test(title) ||
    isLowInformation(title) ||
    [String(key).split(":").pop(), String(sessionId)].filter(Boolean).some((id) => title === id)
  );
}

function stripEnvelope(value: string): string {
  return value
    .replace(
      /^(?:\s*(?:Conversation info|Sender|Chat history|Replied message|Forwarded message)(?: \(untrusted metadata\))?:\s*\n[ \t]*```[^\n]*\n[\s\S]*?^\s*```[ \t]*(?:\n|$))+/gim,
      "",
    )
    .replace(/\[(?:message_id|media attached|timestamp|sender_id):[^\]\r\n]*\]/giu, "")
    .replace(
      /^[ \t]*(?:\[(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+)?\d{4}-\d{2}-\d{2}[^\]\n]*\][ \t]*)+/gim,
      "",
    )
    .replace(/^[ \t]*(?:ou|on|oc|wxid|wm|cid|ding|dt)_[\w-]+\s*[:：][ \t]*/gim, "")
    .replace(/^\s*【来自关联会话的消息】\s*/u, "");
}

/** True when the message body starts with a runtime-generated marker. */
export function isInternalMessage(value: unknown): boolean {
  const text = stripEnvelope(messageText(value)).trimStart();
  return INTERNAL_MESSAGE_PREFIXES.some((prefix) =>
    text.toLowerCase().startsWith(prefix.toLowerCase()),
  );
}

/** Clean a raw message into title source text: no envelopes, URLs, or paths. */
export function cleanTitleSource(value: unknown): string {
  if (isInternalMessage(value)) {
    return "";
  }
  const raw = stripMentionRefs(stripEnvelope(messageText(value))).replace(/\u200D/gu, "");
  return safeText(raw.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, " "))
    .replace(/https?:\/\/[^\s<>"'`，。！？、；）\]]+/giu, (url) => {
      try {
        return new URL(url).hostname;
      } catch {
        return "";
      }
    })
    .replace(
      /(?:[a-z]:[\\/]|~\/|\.{1,2}\/|(?<![\p{L}\p{N}.])\/)(?:[^\s\\/，。！？、；:"'<>]+[\\/])+([^\s\\/，。！？、；:"'<>]+)/giu,
      "$1",
    )
    .replace(/^\s*(?:[#>*-]+|\d+[.)])\s*/gm, "")
    .replace(CONTROLS, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

const unquote = (value: string): string =>
  value
    .trim()
    .replace(/^["'“”‘’「」『』《》]+|["'“”‘’「」『』《》]+$/gu, "")
    .trim();
const looksInjected = (value: string): boolean => INJECTION.test(value);
const usesCjk = (value: string): boolean =>
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(value);

const cjkTitleWeight = (value: string): number => {
  const latin = value.match(/[A-Za-z0-9]+/g) || [];
  return (
    graphemeCount(value.replace(/[A-Za-z0-9]+/g, "").replace(/\s+/gu, ""), 64) +
    latin.reduce((sum, word) => sum + Math.ceil(word.length / 3), 0)
  );
};

/** Accept a candidate title, or return "" when it is empty, unsafe, or off-topic. */
export function validateTitle(raw: unknown, sources: readonly string[] = []): string {
  if (typeof raw !== "string" || /[\r\n\u2028\u2029\uD800-\uDFFF\uFFFD]/u.test(raw)) {
    return "";
  }
  const title = unquote(safeText(raw)).normalize("NFC");
  if (
    isBadTitle(title) ||
    /(?:抱歉|无法|作为\s*AI|\bas an AI\b|\bI(?:\s+(?:can['’]t|cannot|am sorry)|['’]m sorry)|^(?:标题|title)\s*[:：])/iu.test(
      title,
    )
  ) {
    return "";
  }
  if (/["“”「」『』《》。\p{Extended_Pictographic}]|\p{Cc}|[.!?！？]$/u.test(title)) {
    return "";
  }
  // 中英混写时一个英文词约等于两三个汉字宽：按「汉字 1、英文每 3 个字母 1」算，免得「Mac 上 VMware 实训方案」被误拒。
  if (usesCjk(title) ? cjkTitleWeight(title) > 16 : graphemeCount(title, 48) > 48) {
    return "";
  }
  const candidate = title
    .replace(/(?:…|\.{3})$/u, "")
    .trim()
    .toLowerCase();
  for (const source of sources) {
    const input = source.toLowerCase();
    if (graphemeCount(source, 16) > 16 && input.startsWith(candidate)) {
      return "";
    }
    if (
      looksInjected(source) &&
      !/(?:提示|指令|注入|prompt|instruction|inject)/iu.test(candidate)
    ) {
      return "";
    }
  }
  return title;
}

/** Derive a short title from the first user message without a model call. */
export function heuristicTitle(source: unknown): string {
  const input = asString(source);
  if (looksInjected(input)) {
    return usesCjk(input) ? "标题提示注入" : "Title Prompt Injection";
  }
  let text = input
    // oxlint-disable-next-line eslint/no-misleading-character-class -- ZWJ and VS16 are stripped on purpose
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F]/gu, "")
    .trim()
    .replace(/^(?:碧琪|小碧琪|Pinkie)[，,：:]\s*/iu, "");
  let previous: string;
  do {
    previous = text;
    text = text.replace(FILLER, "");
  } while (text && text !== previous);
  text = unquote(text || input)
    .replace(/^(?:一个办法[，,]|.{1,20}?(?:有(?:没有|什么)办法)(?:可以|能)?)\s*/u, "")
    .replace(/^(?:my|our)\s+/iu, "");
  const clauses = text.split(/[，、；。！？!?;]|,\s|\s[—–]\s|\.(?:\s|$)/u);
  let phrase =
    clauses.map((clause) => clause.trim()).find((clause) => !isLowInformation(clause)) || text;
  // In a timing report the symptom is usually after the condition.
  // Keep that clause when it describes an observable failure.
  const symptom =
    /(?:之前|之后|以后|的时候|时)([^，。]+(?:消失|断流|断开|失败|报错|出错|卡顿|崩溃|闪退|超时|没反应|不见了))$/u.exec(
      phrase,
    )?.[1];
  if (symptom && !isLowInformation(symptom)) {
    phrase = symptom
      .replace(/^(?:碧琪|应用|系统)的/u, "")
      .replace(
        /(?:内容)?(?:就|都|总是|一直)?会(?=消失|断流|断开|失败|报错|出错|卡顿|崩溃|闪退|超时)/u,
        "",
      );
  }
  if (graphemeCount(phrase, 16) <= 16) {
    return phrase;
  }
  const prefix = clipGraphemes(phrase, 16);
  const boundary = prefix.lastIndexOf(" ");
  if (phrase.startsWith(prefix + " ")) {
    return prefix;
  }
  if (boundary > 0 && graphemeCount(prefix.slice(0, boundary)) >= 5) {
    return prefix.slice(0, boundary);
  }
  return clipGraphemes(phrase, 15).trimEnd() + "…";
}

/** Fixed channel label for a routed conversation, or null when none applies. */
export function channelTitle(
  entry: SessionTitleChannelEntry = {},
  key: string = asString(entry.key),
): ChannelTitle | null {
  const origin = entry.origin || {};
  const parts = String(key || "").split(":");
  // The WeChat plugin reports origin.provider "webchat"; only the delivery
  // route says the reply goes back to WeChat. Trust that, not the key alone.
  const delivered = String(entry.deliveryContext?.channel || entry.lastChannel || "").toLowerCase();
  if (
    /^(?:webchat|internal)$/iu.test(asString(origin.provider)) &&
    !(Object.hasOwn(CHANNELS, delivered) && parts[2] === delivered)
  ) {
    return null;
  }
  const fromKey =
    parts.length >= 5 && /^(?:direct|dm|group|channel|room)$/i.test(parts[3]) ? parts[2] : "";
  const route = String(origin.provider || entry.channel || "").toLowerCase();
  const channel = Object.hasOwn(CHANNELS, parts[2]) ? parts[2] : fromKey || route;
  if (
    !channel ||
    /^(?:webchat|internal|unknown|dashboard|subagent|cron)$/iu.test(channel) ||
    !/^[\da-z_-]+$/iu.test(channel)
  ) {
    return null;
  }
  const provider = CHANNELS[channel] || channel;
  const kind = [origin.chatType, entry.chatType, parts[3]].some((type) =>
    /^(?:group|channel|room)$/iu.test(asString(type)),
  )
    ? "群聊"
    : "私聊";
  const label = safeText(origin.label).replace(CONTROLS, " ").trim();
  const person =
    label &&
    !CHANNEL_ID.test(label) &&
    !EMPTY_TITLE.test(label) &&
    !BAD_TITLE.test(label) &&
    label !== entry.sessionId
      ? clipGraphemes(label, 32)
      : "";
  return { channel, title: person ? provider + " · " + person : provider + kind };
}

function legacySentence(raw: string): string {
  // Match the historical algorithm exactly. Its UTF-16 length is used only
  // to recognize labels already on disk, never to produce a new label.
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[\u200B-\u200D\u2060\u2063\u2064\uFEFF]/g, " ")
    .replace(/^\s*(?:[#>*-]|\d+[.)])\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.split(/[。！？!?\n]/, 1)[0].trim() || cleaned;
}

/** True when a stored label was produced by the older first-sentence algorithm. */
export function matchesLegacyTitle(label: unknown, raw: unknown): boolean {
  const stored = asString(label).replace(/\s·\s[\da-f]{4}$/i, "");
  const sentence = legacySentence(asString(raw));
  if (!sentence) {
    return false;
  }
  if (sentence.length <= 28) {
    return stored === sentence;
  }
  if (!stored.endsWith("…")) {
    return false;
  }
  const prefix = stored.slice(0, -1);
  return (
    sentence.startsWith(prefix) && prefix.length <= 27 && !sentence.slice(prefix.length, 27).trim()
  );
}

/** Extract the task from a user-opened child session's brief, or null. */
export function userChildPrompt(value: unknown): string | null {
  const prefix = "【子会话简报】\n这是用户亲自开的子会话，任务来自用户本人。\n";
  const marker = "\n要做的事：\n";
  const footer =
    "\n做完时用几句话说清结果；需要用户拍板的地方明确问出来。完成后父会话会收到你最后一条回复的前 400 字。";
  const text = messageText(value);
  if (!text.startsWith(prefix)) {
    return null;
  }
  const start = text.indexOf(marker, prefix.length),
    end = text.lastIndexOf(footer);
  return start < 0 || end < start + marker.length ? null : text.slice(start + marker.length, end);
}
