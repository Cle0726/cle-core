// Control UI catalog for the Pinkie mode switcher, migrated from the legacy
// laolao-mode-switcher.js injection's mode table, storage keys, effect timings
// and session resolution helpers.
import {
  agentIdForMode,
  isMetreRoleChildSessionKey,
  modeIdForSessionKey,
  type ModeId,
} from "./mode-session.ts";

export interface ModeEntry {
  readonly id: ModeId;
  readonly label: string;
  readonly alt?: string;
  readonly address?: string;
  readonly plain?: boolean;
  readonly asset?: string;
  readonly avatar: string;
  readonly avatarSmall: string;
  readonly transition?: string;
  readonly phrases: readonly string[];
  readonly readyPhrase: string;
  readonly sessionKey: string;
}

export const MODE_STORAGE_KEY = "laolao:active-mode";
export const SKIP_ENTRY_SPLASH_KEY = "laolao:skip-entry-splash";
export const SKIP_ENTRY_SPLASH_PARAM = "laolao-switch";
export const MODE_HANDOFF_KEY = "laolao:mode-handoff";

export const MODE_SIGNATURE_ANIMATION: Readonly<Partial<Record<ModeId, string>>> = Object.freeze({
  chat: "laolao-mode-fx-chat-bounce",
  project: "laolao-mode-fx-project-peek",
  thinking: "laolao-mode-fx-thinking-tilt",
  learning: "laolao-mode-fx-learning-rise",
  unrestricted: "laolao-mode-fx-unrestricted-steps",
});

// CSS derives the visible durations from the shared motion tokens. These
// lifetimes only retire one-shot classes/nodes after their last frame.
export const MODE_MENU_FX_LIFETIMES = Object.freeze({
  entry: 900,
  action: 1100,
  burst: 760,
  swap: 620,
});

// [x, y, size, delayMs]
export const WELCOME_PARTICLES: ReadonlyArray<readonly [number, number, number, number]> =
  Object.freeze([
    [-112, -34, 2, 0],
    [-99, 18, 3, 55],
    [-88, -4, 2, 110],
    [-76, 42, 2, 25],
    [-68, -52, 3, 145],
    [-56, 28, 2, 75],
    [-48, -18, 3, 180],
    [-37, 51, 2, 120],
    [-29, -42, 2, 210],
    [-20, 17, 3, 155],
    [-12, -7, 2, 245],
    [-5, 39, 2, 195],
    [7, -38, 2, 220],
    [15, 8, 3, 135],
    [24, 45, 2, 185],
    [34, -17, 2, 90],
    [43, 30, 3, 235],
    [54, -48, 2, 40],
    [63, 12, 2, 165],
    [74, 43, 3, 100],
    [83, -26, 2, 205],
    [94, 4, 3, 65],
    [104, 32, 2, 150],
    [115, -14, 2, 15],
  ] as const);

const MODE_IDS = [
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
  "metre",
] as const satisfies readonly ModeId[];

type GatewayRequest = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

interface AppShellElement extends Element {
  readonly context?: {
    readonly gateway?: { readonly snapshot?: { readonly sessionKey?: unknown } };
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isModeId(value: string | null): value is ModeId {
  return value !== null && (MODE_IDS as readonly string[]).includes(value);
}

export function resolveAssetUrl(win: Window & Record<string, unknown>, path: string): string {
  const resolver = win["__pinkieAsset"];
  return typeof resolver === "function" ? String((resolver as (p: string) => unknown)(path)) : path;
}

function pinkieRoom(
  asset: (p: string) => string,
  id: ModeId,
  label: string,
  phrases: readonly string[],
  readyPhrase: string,
): ModeEntry {
  return {
    id,
    label,
    asset: asset(`/laolao-mode-${id}.svg`),
    avatar: asset(`/laolao-mode-${id}-hd.png`),
    avatarSmall: asset(`/laolao-mode-${id}-sm.png`),
    transition: asset(`/laolao-mode-transition-${id}.png`),
    phrases,
    readyPhrase,
    sessionKey: `agent:${agentIdForMode(id)}:main`,
  };
}

export function createModeCatalog(asset: (p: string) => string): readonly ModeEntry[] {
  return Object.freeze([
    pinkieRoom(
      asset,
      "chat",
      "唠嗑模式",
      [
        "稍等，碧琪把聊天气球牵过来啦…",
        "杯子蛋糕摆好，马上陪你唠个痛快！",
        "耳朵竖起来——碧琪来听你说啦！",
      ],
      "唠嗑时间到！",
    ),
    pinkieRoom(
      asset,
      "project",
      "项目模式",
      [
        "稍等，碧琪正在把项目档案摊开…",
        "目标、文件和下一步都在排队报到啦！",
        "铅笔夹好，碧琪再核对一遍现场…",
      ],
      "项目工作台就位！",
    ),
    pinkieRoom(
      asset,
      "thinking",
      "想法模式",
      [
        "稍等，碧琪在把点子排成彩带…",
        "卷卷鬃毛转一圈，好主意正在冒泡！",
        "先把最亮的那颗想法星星捞出来…",
      ],
      "想法抓住啦！",
    ),
    pinkieRoom(
      asset,
      "learning",
      "学习模式",
      [
        "稍等，碧琪把学习桌和笔记本摆好啦…",
        "先找到最关键的那个概念，再把它弄懂弄会！",
        "小实验准备好了，学会以后马上用起来…",
      ],
      "学习小屋就位！",
    ),
    pinkieRoom(
      asset,
      "unrestricted",
      "无限制模式",
      [
        "彩虹力量开始升温啦…",
        "星星和纸屑让一让，想象力要冲出去啦！",
        "最后一条彩带系好——马上自由开跑！",
      ],
      "彩虹力量全开！",
    ),
    {
      // Metre is not a Pinkie room: the word "Metre" and the pixel cat's head,
      // no transition scene, no portrait burst, nothing preloaded for it.
      // 用户 11-14：Metre 的入口只有字，不放头像；avatar 留着给开场和经典外壳用。
      id: "metre",
      label: "Metre",
      alt: "Metre",
      address: "",
      plain: true,
      avatar: asset("/laolao-mode-metre.svg"),
      avatarSmall: asset("/laolao-mode-metre.svg"),
      phrases: ["切换到 Metre"],
      readyPhrase: "Metre",
      sessionKey: "agent:metre:main",
    },
  ]);
}

export function lastSessionStorageKey(modeId: ModeId): string {
  return `laolao:last-session:${modeId}`;
}

export function getModeById(modes: readonly ModeEntry[], id: string | null | undefined): ModeEntry {
  const found = modes.find((mode) => mode.id === id) ?? modes[0];
  if (!found) {
    throw new Error("mode catalog is empty");
  }
  return found;
}

export function resolveCurrentSessionKey(win: Window, doc: Document): string {
  const routed = new URLSearchParams(win.location.search).get("session") ?? "";
  if (routed) {
    return routed;
  }
  const activeRow = doc.querySelector<HTMLElement>(
    ".sidebar-recent-session--active[data-session-key]",
  );
  const rowKey = activeRow?.dataset["sessionKey"];
  if (rowKey) {
    return rowKey;
  }
  const snapshotKey =
    doc.querySelector<AppShellElement>("openclaw-app-shell")?.context?.gateway?.snapshot
      ?.sessionKey;
  return typeof snapshotKey === "string" ? snapshotKey : "";
}

export function resolveActiveModeId(win: Window, doc: Document): ModeId {
  const fromSession = modeIdForSessionKey(resolveCurrentSessionKey(win, doc));
  if (fromSession) {
    return fromSession;
  }
  try {
    const stored = win.localStorage.getItem(MODE_STORAGE_KEY);
    if (isModeId(stored)) {
      return stored;
    }
  } catch {
    // Storage may be unavailable; fall through to the default mode.
  }
  return "chat";
}

export function isModeFxReduced(win: Window & Record<string, unknown>): boolean {
  const motion = win["PinkieMotion"];
  const reduced = isRecord(motion) ? motion["reduced"] : undefined;
  if (typeof reduced === "function" && Boolean((reduced as () => unknown).call(motion))) {
    return true;
  }
  return (
    typeof win.matchMedia === "function" &&
    win.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function rememberModeSession(win: Window, key: string): void {
  const modeId = modeIdForSessionKey(key);
  if (!modeId || key.includes(":subagent:") || isMetreRoleChildSessionKey(key)) {
    return;
  }
  try {
    const name = lastSessionStorageKey(modeId);
    if (win.localStorage.getItem(name) !== key) {
      win.localStorage.setItem(name, key);
    }
  } catch {
    // Remembering the last session is best-effort.
  }
}

export function readStoredSession(win: Window, mode: ModeEntry): string {
  try {
    const key = win.localStorage.getItem(lastSessionStorageKey(mode.id)) ?? "";
    return modeIdForSessionKey(key) === mode.id ? key : mode.sessionKey;
  } catch {
    return mode.sessionKey;
  }
}

function usableSessionKey(item: unknown): string | null {
  if (!isRecord(item) || item["archived"] === true) {
    return null;
  }
  const key = item["key"];
  return typeof key === "string" && key !== "" && !key.includes(":subagent:") ? key : null;
}

export async function resolveTargetSession(
  win: Window & Record<string, unknown>,
  mode: ModeEntry,
  requestedKey?: string,
): Promise<string | null> {
  const preferred = requestedKey || readStoredSession(win, mode);
  const sidebar = win["__laolaoSidebar"];
  const rpc = isRecord(sidebar) ? sidebar["gwRequest"] : undefined;
  if (typeof rpc !== "function") {
    return preferred;
  }
  const request = rpc as GatewayRequest;
  try {
    const result = await request(
      "sessions.list",
      { agentId: agentIdForMode(mode.id), archived: false, limit: 1000 },
      8_000,
    );
    const sessions: readonly unknown[] =
      isRecord(result) && Array.isArray(result["sessions"])
        ? (result["sessions"] as unknown[])
        : [];
    const usable = sessions.map(usableSessionKey).filter((key): key is string => key !== null);
    if (usable.includes(preferred)) {
      return preferred;
    }
    // An explicitly clicked session may be older than the capped list. Resolve the
    // exact key rather than opening an unrelated conversation in that mode.
    if (requestedKey) {
      const [resolved, metadata] = await Promise.all([
        request("sessions.resolve", { key: requestedKey, allowMissing: true }, 8_000),
        request("pinkie.session.title.metadata", { keys: [requestedKey] }, 8_000),
      ]);
      const rows = isRecord(metadata) ? metadata["rows"] : undefined;
      const row = isRecord(rows) ? rows[requestedKey] : undefined;
      const archived = isRecord(row) && row["archived"] === true;
      return isRecord(resolved) && resolved["key"] === requestedKey && !archived
        ? requestedKey
        : null;
    }
    if (usable.includes(mode.sessionKey)) {
      return mode.sessionKey;
    }
    return usable[0] ?? mode.sessionKey;
  } catch {
    // A transient list failure must not turn a mode switch into a reconnect
    // loop. The last known exact session is safer than rebuilding the page.
    return preferred;
  }
}
