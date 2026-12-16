/**
 * K6-20 startup-home-data: pure greeting tables, time-bucket resolution,
 * festival weighting, launch-mode decision rules, and recent-session formatting
 * migrated from `laolao-startup-home.js`.
 *
 * UI copy only: nothing in these tables is added to chat history or prompts.
 * Zero DOM access and zero module-load side effects.
 */

export type CompanionMode = "chat" | "project" | "thinking" | "learning" | "unrestricted";

export type StartupHomeMode = CompanionMode | "metre";

export type TimeBucket = "morning" | "noon" | "afternoon" | "evening" | "night";

export type FestivalInfo = {
  readonly name: string;
  readonly first?: boolean;
};

export type StoredFestivalDay = {
  readonly day: string;
  readonly name: string;
  readonly greeted: boolean;
};

export type StartupHomeLinesTable = Readonly<
  Record<CompanionMode, Readonly<Record<TimeBucket, readonly string[]>>>
>;

export type StartupHomeFestivalLinesTable = Readonly<Record<CompanionMode, string>>;

export type StartupHomeLaunchDecisionInput = {
  readonly pathname: string;
  readonly docked: boolean;
  readonly seen: boolean;
  readonly switching: boolean;
  readonly navType?: string;
};

export type StartupHomeLaunchKind =
  | "cold-launch"
  | "mode-switch"
  | "skipped-path"
  | "skipped-docked"
  | "skipped-repeat"
  | "skipped-reload";

export type StartupHomeLaunchDecision = {
  readonly active: boolean;
  readonly kind: StartupHomeLaunchKind;
};

export type RecentSessionRaw = {
  readonly key?: string;
  readonly label?: string;
  readonly derivedTitle?: string;
  readonly title?: string;
  readonly displayName?: string;
  readonly name?: string;
  readonly updatedAt?: number | string;
  readonly archived?: boolean;
};

export type BlankSessionCandidate = {
  readonly key?: string;
  readonly label?: string;
  readonly archived?: boolean;
  readonly hasActiveRun?: boolean;
  readonly lastMessagePreview?: string;
  readonly parentSessionKey?: string;
  readonly spawnedBy?: string;
  readonly updatedAt?: number | string;
};

export const COMPANION_MODES: readonly CompanionMode[] = Object.freeze([
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
]);

export const FESTIVAL_WEIGHT = 3;

export const STARTUP_HOME_ONCE_KEY = "laolao:startup-home-seen";
export const STARTUP_HOME_SKIP_SPLASH_KEY = "laolao:skip-entry-splash";
export const STARTUP_HOME_MODE_HANDOFF_KEY = "laolao:mode-handoff";
export const STARTUP_HOME_FESTIVAL_KEY = "laolao:startup-home-festival";

export const STARTUP_HOME_MODE_NAMES: Readonly<Record<CompanionMode, string>> = Object.freeze({
  chat: "唠嗑模式",
  project: "项目模式",
  thinking: "想法模式",
  learning: "学习模式",
  unrestricted: "无限制模式",
});

export const STARTUP_HOME_LINES: StartupHomeLinesTable = Object.freeze({
  chat: Object.freeze({
    morning: Object.freeze([
      "晨光刚落上窗台，早安",
      "新的一天还没写下一个字，想从哪句聊起？",
      "早安，咖啡的香气和碧琪，都已经在了",
    ]),
    noon: Object.freeze([
      "日头正高，影子缩成小小一团，歇一会儿吧",
      "午间的风走得很慢，适合说些不着急的话",
      "吃过饭了吗？这一刻留给闲聊就好",
    ]),
    afternoon: Object.freeze([
      "阳光斜进来一半，刚好够聊完一壶茶",
      "下午的时光有点黏，碧琪陪你慢慢把它搅开",
      "窗外的云走得很慢，你也不必着急",
    ]),
    evening: Object.freeze([
      "天色一点点暗下来，今天的事，说给碧琪听听？",
      "灯亮起来了，辛苦了一整天",
      "晚风把白天吹远了，现在只剩你和碧琪",
    ]),
    night: Object.freeze([
      "夜深了，连星星都放轻了声音，你还醒着吗？",
      "这么静的夜，适合说些白天说不出口的话",
      "月亮在值夜班，碧琪也在，想聊点什么？",
    ]),
  }),
  project: Object.freeze({
    morning: Object.freeze([
      "早，晨光正好，今天先把哪块砖砌上？",
      "图纸已经铺开，你一句话，碧琪就动手",
      "清早的头脑最锋利，开工吧",
    ]),
    noon: Object.freeze([
      "日到中天，进度也该过半了，想让碧琪盯哪一处？",
      "先去吃饭吧，键盘交给碧琪守着",
    ]),
    afternoon: Object.freeze([
      "下午的光很稳，正适合把最难啃的那块啃下来",
      "趁这段安静，把卡住的地方理一理？",
    ]),
    evening: Object.freeze([
      "夕阳落进进度表里，今天要收哪几个尾？",
      "灯下的活儿最见功夫，剩下的交给碧琪",
    ]),
    night: Object.freeze(["夜深了，你还在，那碧琪也在", "整座城都睡了，只有你的项目还亮着灯"]),
  }),
  thinking: Object.freeze({
    morning: Object.freeze([
      "清晨的念头最干净，趁它还没被日子揉皱",
      "早安，今天的第一个想法，想安放在哪里？",
    ]),
    noon: Object.freeze([
      "正午没有影子，想法也最透明，说来听听？",
      "一边发呆一边想事，是午间最好的奢侈",
    ]),
    afternoon: Object.freeze([
      "云在天上慢慢改着形状，你的想法也可以",
      "下午适合把一个念头翻过来，看看它的背面",
    ]),
    evening: Object.freeze([
      "黄昏是白天和夜晚之间的缝，好想法常从那里漏出来",
      "天暗下来，脑子反倒亮了，在想什么呢？",
    ]),
    night: Object.freeze([
      "深夜的灵感像萤火，趁它还亮着说给碧琪",
      "睡不着的夜里，想法会自己长出翅膀",
    ]),
  }),
  learning: Object.freeze({
    morning: Object.freeze([
      "晨读的声音最好听，翻开今天的第一页吧",
      "早安，脑子像刚擦净的黑板，正好写点新东西",
      "晨光正好，要开始今天的学习了吗？",
    ]),
    noon: Object.freeze(["吃饱了，要不要把上午学的在心里过一遍？", "午睡之前，想温习哪一节？"]),
    afternoon: Object.freeze([
      "下午适合做题，一道一道，像踩着台阶往上走",
      "上次停下的地方，碧琪还替你夹着书签呢",
    ]),
    evening: Object.freeze([
      "灯下读书，是一天里最安静的事，今天学到哪儿了？",
      "白天学过的东西，正等着你在晚上再看它一眼",
    ]),
    night: Object.freeze([
      "夜深了，还在学呀，碧琪陪着，可别熬太晚",
      "把今天学的轻轻合上吧，明天它会比今天更牢",
    ]),
  }),
  unrestricted: Object.freeze({
    morning: Object.freeze(["早上好！现在可以畅所欲言啦～", "早安，今天这里没有门，也没有锁"]),
    noon: Object.freeze(["正午的光照到每个角落，这里也没有什么要藏的"]),
    afternoon: Object.freeze(["下午好，话想怎么说就怎么说，碧琪都接得住"]),
    evening: Object.freeze(["天黑了，规矩也下班了，想聊点什么？"]),
    night: Object.freeze(["夜深啦，这会儿最适合说真心话", "深夜里没有旁人，只有你和碧琪"]),
  }),
});

/**
 * 节日 / 放假当天：每个模式一句节日问候，{f} 换成节日名。
 * 当天第一次打开就是它，之后它被选中的机会是普通问候的 3 倍。
 */
export const STARTUP_HOME_FESTIVAL_LINES: StartupHomeFestivalLinesTable = Object.freeze({
  chat: "今天是{f}，忙完这一段，留一点时间给自己和身边的人",
  project: "今天是{f}，活儿挑最要紧的做，剩下的留给明天",
  thinking: "今天是{f}，节日里冒出来的念头，也值得好好记下",
  learning: "今天是{f}，学一会儿，就去好好过节吧",
  unrestricted: "今天是{f}，想聊什么都行，碧琪陪你过",
});

export const lines = STARTUP_HOME_LINES;
export const festivalLines = STARTUP_HOME_FESTIVAL_LINES;

const BLANK_SESSION_LABEL_RE = /^(?:新会话(?:\s*\d+)?|New session(?:\s*\d+)?)$/i;
const DEFAULT_SESSION_TITLE_RE = /^(?:(?:.+?)\s*·\s*)?(?:新会话(?:\s*\d+)?|会话\s*\d+)$/;
const NOT_SEND_BUTTON_CLASSES = Object.freeze([
  "chat-send-btn--stop",
  "chat-send-btn--voice",
  "chat-send-btn--laolao-dictation",
  "chat-send-btn--queue",
]);

export function isCompanionMode(value: unknown): value is CompanionMode {
  return typeof value === "string" && Object.hasOwn(STARTUP_HOME_LINES, value);
}

/**
 * Metre 没有自己的问候语（首页用引导语），但它是一个真的模式：会话在 agent:metre: 下面。
 */
export function isKnownStartupMode(value: unknown): value is StartupHomeMode {
  return isCompanionMode(value) || value === "metre";
}

export function agentForMode(mode: StartupHomeMode): string {
  return mode === "chat" ? "main" : mode;
}

export function timeBucket(date: Date = new Date()): TimeBucket {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) {
    return "morning";
  }
  if (hour >= 11 && hour < 13) {
    return "noon";
  }
  if (hour >= 13 && hour < 18) {
    return "afternoon";
  }
  if (hour >= 18 && hour < 23) {
    return "evening";
  }
  return "night";
}

export function greeting(
  mode: string,
  date: Date = new Date(),
  random: () => number = Math.random,
  cache: Map<string, string> = new Map(),
  festival: FestivalInfo | null = null,
): string {
  const selected: CompanionMode = isCompanionMode(mode) ? mode : "chat";
  const bucket = timeBucket(date);
  const name = festival?.name ?? "";
  const key = `${selected}:${bucket}:${name}`;
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const choices = STARTUP_HOME_LINES[selected][bucket];
  const special = name ? STARTUP_HOME_FESTIVAL_LINES[selected].replace("{f}", name) : "";
  let chosen: string;
  if (special && festival?.first) {
    chosen = special;
  } else {
    const total = choices.length + (special ? FESTIVAL_WEIGHT : 0);
    const roll = Math.max(0, Math.min(total - 0.001, random() * total));
    chosen = roll >= choices.length ? special : (choices[Math.floor(roll)] ?? choices[0] ?? "");
  }
  cache.set(key, chosen);
  return chosen;
}

export function formatDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatRelativeWhen(at: number, now: Date = new Date()): string {
  if (!at) {
    return "";
  }
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) {
    return "";
  }
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (diff <= 0) {
    return "今天";
  }
  if (diff === 1) {
    return "昨天";
  }
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function deriveRecentSessionTitle(item: RecentSessionRaw): string {
  const values = [item.label, item.derivedTitle, item.title, item.displayName, item.name];
  const found = values.find(
    (value) =>
      typeof value === "string" &&
      Boolean(value.trim()) &&
      !value.trim().startsWith("agent:") &&
      !DEFAULT_SESSION_TITLE_RE.test(value.trim()),
  );
  if (found) {
    return found.trim();
  }
  return String(item.key ?? "").endsWith(":main") ? "主会话" : "";
}

export function isBlankDraftSession(
  item: BlankSessionCandidate | null | undefined,
  agent: string,
): boolean {
  return (
    typeof item?.key === "string" &&
    item.key.startsWith(`agent:${agent}:dashboard:`) &&
    !item.archived &&
    !item.hasActiveRun &&
    !item.lastMessagePreview &&
    !item.parentSessionKey &&
    !item.spawnedBy &&
    BLANK_SESSION_LABEL_RE.test(String(item.label ?? "").trim())
  );
}

/**
 * Cold launch shows the startup home once per window.
 * A mode switch shows the new mode's home too; docked workspace launches,
 * non-/chat paths, refreshes, and repeat visits skip it.
 */
export function decideStartupHomeLaunch(
  input: StartupHomeLaunchDecisionInput,
): StartupHomeLaunchDecision {
  if (!/^\/chat\/?$/.test(input.pathname)) {
    return { active: false, kind: "skipped-path" };
  }
  if (input.docked) {
    return { active: false, kind: "skipped-docked" };
  }
  if (input.switching) {
    return { active: true, kind: "mode-switch" };
  }
  if (input.seen) {
    return { active: false, kind: "skipped-repeat" };
  }
  if (input.navType === "reload" || input.navType === "back_forward") {
    return { active: false, kind: "skipped-reload" };
  }
  return { active: true, kind: "cold-launch" };
}

export function isStartupSendButton(node: Element | null | undefined): boolean {
  if (!node?.classList?.contains("chat-send-btn")) {
    return false;
  }
  return !NOT_SEND_BUTTON_CLASSES.some((name) => node.classList.contains(name));
}

export function isImeComposingKeyEvent(event: KeyboardEvent): boolean {
  return Boolean(
    event.isComposing || event.key === "Process" || Reflect.get(event, "keyCode") === 229,
  );
}
