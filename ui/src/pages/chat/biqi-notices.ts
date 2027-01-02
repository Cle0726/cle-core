/**
 * K6-15b: pure translator for "必奇提示" (laolao-biqi-notices.js, 303 lines).
 *
 * Rewrites raw gateway/error text into the Pinkie-voice notices (or the plain
 * Metre voice) exactly as the injection did, but with no DOM. The runtime
 * controller owns scoping, "原文" toggles, duplicate banners and the deferred
 * observer flush; the host owns rendering.
 *
 * The rule table and every message string are copied verbatim from the
 * injection so behaviour can be diffed line by line.
 */

type RuleReply = string | ((match: RegExpMatchArray) => string);

/** One rule as a pattern/reply tuple; order is priority (most specific first). */
export type BiqiNoticeRule = readonly [pattern: RegExp, reply: RuleReply];

/** The 28 rules, in priority order (most specific first), copied verbatim. */
export const BIQI_NOTICE_RULES: readonly BiqiNoticeRule[] = [
  [
    /session file changed while embedded prompt lock was released|EmbeddedAttemptSessionTakeoverError/i,
    "碧琪刚才写这段对话的时候，另一个任务也在改它，两边撞了一下，这条没回出来。再发一次就好～",
  ],
  [/Previous run is still shutting down/i, "上一轮碧琪还在收拾桌子，等两秒再发给我吧。"],
  [/Gateway is restarting/i, "碧琪的后台正在重启，几秒钟就回来，稍等再发～"],
  [/Rate-limited — ready in ~(\d+)\s*s/i, (m) => `模型那边要碧琪先歇 ${m[1]} 秒，马上就能继续。`],
  [
    /Rate-limited — ready in ~(\d+)\s*min/i,
    (m) => `模型那边要碧琪先歇大约 ${m[1]} 分钟，之后再继续。`,
  ],
  [
    /auth[_ ]?unavailable|no auth available|no (?:available )?account|account unavailable|暂无账号|subscription.{0,32}usage limit/i,
    "这个模型现在用不了：模型那边没有可用的账号，等也不会好。在输入框右下角换一个模型再发吧。",
  ],
  [
    /All models are temporarily rate-limited|rate.?limit|too many requests|\b429\b/i,
    "模型那边排队的人太多了，碧琪被请到队尾。过一会儿再试就好。",
  ],
  [
    /insufficient[_ ]?(quota|balance|credit)|quota exceeded|billing|payment required|\b402\b|余额不足/i,
    "这个模型的额度用完啦。换一个模型，或者给它充点能量再来。",
  ],
  [
    /invalid[_ ]?api[_ ]?key|incorrect api key|unauthori[sz]ed|authentication|\b401\b|api key/i,
    "模型的钥匙对不上（密钥错了或过期了）。去设置里换一把新钥匙吧。",
  ],
  [
    /forbidden|permission denied by (the )?provider|\b403\b|not allowed to access/i,
    "模型那边不让碧琪进门，这个账号可能没开通这个模型。",
  ],
  [
    /context[_ ]?(length|window)|maximum context|too many tokens|prompt is too long|token limit|context_length_exceeded/i,
    "这段对话太长啦，碧琪一口装不下。先整理一下（容量圈里的「手动整理」）再继续吧。",
  ],
  [
    /model[_ ]?not[_ ]?found|model (?:was |is )?not found|selected model was not found|unknown model|does not exist|no such model/i,
    "找不到这个模型，可能名字变了。换一个模型试试。",
  ],
  [
    /overloaded|\b529\b|\b503\b|service unavailable|server is busy|capacity/i,
    "模型那边太忙了，喘不过气。稍等一会儿再试。",
  ],
  [
    /timed? ?out|timeout|ETIMEDOUT|deadline exceeded/i,
    "模型太久没回话，碧琪等不及先停下了。再发一次试试。",
  ],
  [
    /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|network ?error|getaddrinfo|connection (reset|refused|closed)/i,
    "网络断了一下，碧琪没够着模型。看看网络或代理，再发一次。",
  ],
  [
    /disconnected|not connected|websocket|gateway closed|connection lost|\b1006\b/i,
    "碧琪和后台断开了一下，正在重新连。",
  ],
  [
    /content[_ ]?(policy|filter)|safety|flagged|moderation|refus/i,
    "模型那边不肯接这段内容。换个说法再试试。",
  ],
  [/aborted|cancell?ed|stopped by user/i, "这一轮已经停下啦。"],
  [
    /File too large\. Maximum size is (\d+)\s*MB/i,
    (m) => `文件太大啦，碧琪最多只能抱 ${m[1]} MB 的。`,
  ],
  [/ENOSPC|no space left/i, "电脑的磁盘满了，碧琪放不下新东西了。清理一点空间再来。"],
  [/EACCES|EPERM|permission denied|operation not permitted/i, "碧琪没有权限动这个文件或文件夹。"],
  [
    /Missing session key|session.*not found|unknown session/i,
    "这段对话碧琪找不着了，新开一个对话试试。",
  ],
  [/ENOENT|no such file|not found/i, "碧琪没找到要用的文件，可能被移走或删掉了。"],
  [
    /requires gateway scope|invalid gateway scope|pairing required|device.*(not paired|unpaired)|token mismatch/i,
    "这个窗口和碧琪的后台还没认好亲，重新连接一下就好。",
  ],
  [/Agent couldn't generate a response/i, "碧琪这次没能憋出回答，再发一次试试。"],
  [/The agent run failed before producing a reply/i, "这次模型调用失败，碧琪暂时没能完成回复。"],
  [
    /invalid request|bad request|\b400\b|invalid_argument|unsupported/i,
    "模型不认这次的请求格式，换个模型或者再试一次。",
  ],
  [/\b5\d\d\b|internal (server )?error/i, "模型那边自己出了点故障，过一会儿再试。"],
];

/** Plain (Metre) replies, index-aligned with {@link BIQI_NOTICE_RULES}. */
export const BIQI_PLAIN_REPLIES: readonly RuleReply[] = [
  "这条没发出去：另一个任务同时在改这段对话。再发一次。",
  "上一轮还在收尾，等两秒再发。",
  "后台正在重启，几秒后再发。",
  (m) => `模型限流，约 ${m[1]} 秒后可以继续。`,
  (m) => `模型限流，约 ${m[1]} 分钟后可以继续。`,
  "这个模型现在用不了：没有可用的账号，等也不会好。在输入框下面换一个模型再发。",
  "模型限流，过一会儿再试。",
  "这个模型的额度用完了。换一个模型，或者充值后再试。",
  "模型密钥不对或已过期。到设置里换一个密钥。",
  "模型拒绝访问：这个账号可能没开通这个模型。",
  "对话太长，超过了模型的上下文。先整理上下文（容量圈里的「现在整理上下文」）再继续。",
  "找不到这个模型，可能改名了。换一个模型。",
  "模型服务繁忙，稍后再试。",
  "模型超时没有回复，这一轮已停下。再发一次。",
  "网络连不上模型。检查网络或代理后再发。",
  "和后台的连接断了，正在重连。",
  "模型拒绝处理这段内容。换个说法再试。",
  "这一轮已停下。",
  (m) => `文件太大，最多 ${m[1]} MB。`,
  "磁盘满了，写不进去。清理空间后再试。",
  "没有权限读写这个文件或文件夹。",
  "找不到这段对话，新开一个对话试试。",
  "找不到要用的文件，可能被移走或删掉了。",
  "这个窗口还没和后台配对，重新连接一下。",
  "这次没有生成回答，再发一次。",
  "这次模型调用失败，没有完成回复。",
  "模型不接受这次的请求格式，换个模型或再试一次。",
  "模型服务出错，过一会儿再试。",
];

const CJK = /[㐀-鿿]/;
const LATIN_WORD = /[A-Za-z]{3,}/;

export interface BiqiTranslateOptions {
  /** "metre" uses the plain voice; anything else uses the Pinkie voice. */
  mode?: string;
  /** Fall back to the generic "something went wrong" line (error boxes only). */
  fallback?: boolean;
}

export interface BiqiTranslateResult {
  /** The Pinkie/plain sentence, or null when the text should be left alone. */
  text: string | null;
  /** Cleaned original (log tail and leading ⚠️/❌ stripped). */
  raw: string;
}

/** Strips a trailing `Logs: openclaw logs --follow` line and leading warning marks. */
export function cleanNoticeText(raw: unknown): string {
  return String(raw || "")
    .replace(/\s*Logs:\s*openclaw logs --follow\s*$/i, "")
    .replace(/^\s*(?:⚠️|⚠|❌)\s*/, "")
    .trim();
}

function replyText(reply: RuleReply, match: RegExpMatchArray): string {
  return typeof reply === "function" ? reply(match) : reply;
}

/**
 * Matches raw gateway tool-execution failure notices such as
 * `⚠️ 🛠️ Exec failed: \`...\`` or `Exec failed (id, code 1)`.
 * These are internal tool step failures (often embedding Chinese file paths)
 * that break Pinkie immersion when shown raw or pinned as top error banners.
 */
export const BIQI_TOOL_FAILURE_PATTERN =
  /^(?:(?:⚠️|⚠|❌)\s*)?(?:(?:🛠️|🔧|📊|📖|📝|🔍|🔎|⚙️)\s*[A-Za-z][A-Za-z0-9 _-]{0,40}\s+failed(?:\s*[:(]|$)|Exec failed(?:\s*[:(]|$))/iu;

/** True when a notice is a raw gateway tool-execution failure warning. */
export function isBiqiToolFailureNotice(raw: unknown): boolean {
  return BIQI_TOOL_FAILURE_PATTERN.test(cleanNoticeText(raw));
}

/**
 * Port of the injection's `translate(raw, { fallback })`. Returns the rewritten
 * text, or null when the notice is already Chinese or unrecognisable.
 */
export function translateBiqiNotice(
  raw: unknown,
  options: BiqiTranslateOptions = {},
): string | null {
  const text = cleanNoticeText(raw);
  if (!text) {
    return null;
  }
  const metre = options.mode === "metre";
  if (isBiqiToolFailureNotice(text)) {
    return metre
      ? "刚才有一步工具调用没有成功。"
      : "碧琪刚才用工具时碰了点小状况，换个法子试试就好。";
  }
  const hasCjk = CJK.test(text);
  const leadingLatin = LATIN_WORD.test(text.replace(/[㐀-鿿].*/s, ""));
  if (hasCjk && !leadingLatin) {
    return null;
  }
  const beforeReply = /^Agent failed before reply:/i.test(text);
  for (let i = 0; i < BIQI_NOTICE_RULES.length; i++) {
    const [pattern, reply] = BIQI_NOTICE_RULES[i];
    const match = text.match(pattern);
    if (!match) {
      continue;
    }
    return replyText(metre ? BIQI_PLAIN_REPLIES[i] : reply, match);
  }
  if (beforeReply) {
    return metre
      ? "还没开始回复就出错了。再发一次；还不行就点「原文」看具体原因。"
      : "碧琪还没来得及回话就卡住了。再发一次试试；还不行就点「原文」看看具体原因。";
  }
  if (options.fallback === false || (hasCjk && !leadingLatin) || !LATIN_WORD.test(text)) {
    return null;
  }
  return metre
    ? "这一步出错了，没有做完。点「原文」看具体信息。"
    : "碧琪这里碰到一点小状况，没能做完。点「原文」能看到具体信息。";
}

/**
 * Pattern the injection used to decide a model-failure banner duplicates the
 * in-chat failure card (so the banner is hidden when `chatShowsFailure`).
 */
export const BIQI_MODEL_FAILURE_PATTERN =
  /model (?:was |is )?not found|auth[_ ]?unavailable|no auth available|no (?:available )?account|account unavailable|usage limit|rate.?limit|too many requests|insufficient[_ ]?(?:quota|balance|credit)|quota exceeded|billing|payment required|overloaded|service unavailable|server is busy|The agent run failed before producing a reply|Agent failed before reply|\b(?:402|429|5\d\d)\b|timed? ?out|timeout/i;

/** The failure card text the injection matched before hiding a redundant banner. */
export const BIQI_FAILURE_CARD_PATTERN = /^\s*这次(?:回复没能完成|没连上模型)/;

/** True when the banner text is a model failure (mirrors `MODEL_FAILURE.test`). */
export function isBiqiModelFailure(text: unknown): boolean {
  return BIQI_MODEL_FAILURE_PATTERN.test(String(text || ""));
}

/** True when the last assistant bubble is the in-chat failure card. */
export function isBiqiFailureCardText(text: unknown): boolean {
  return BIQI_FAILURE_CARD_PATTERN.test(String(text || ""));
}

/** A chat system bubble is only rewritten when it starts with ⚠️ (as in `handleBubble`). */
export function isBiqiWarningBubble(rawText: unknown): boolean {
  return /^\s*⚠️/.test(String(rawText || ""));
}

/** `Agent failed before reply:` bubbles use fallback; nothing else may. */
export function isBiqiAgentFailedBubble(rawText: unknown): boolean {
  return /^\s*⚠️\s*Agent failed before reply:/i.test(String(rawText || ""));
}
