/* K6-22a: Study Game Client, Camp View & HUD (migrated from laolao-game-hud.js).
 * RPC client with automatic requestId for write methods, state/form/manifest caching,
 * deduplicated & coalesced award queue with ack batching, HUD bar, camp stage,
 * Boss banner, exam target countdown bar, daily commissions, today loop, and Ask Biqi box.
 * Zero module-load side effects, zero ambient global writes, zero DOM mutation watchers.
 */

import type {
  CampPlaceSpec,
  FormManifestSlot,
  FormStageController,
  FxAward,
  FxFormMeta,
  FxTarget,
  StudyGameBoss,
  StudyGameCampContext,
  StudyGameCampHandle,
  StudyGameClient,
  StudyGameFocusPayload,
  StudyGameForm,
  StudyGameHudCache,
  StudyGameHudHandle,
  StudyGameHudMountOptions,
  StudyGameHudOptions,
  StudyGameReward,
  StudyGameState,
  StudyGameTargetItem,
  StudyGameWorld,
  StudyGameWorldNode,
} from "./types.ts";

export const HUD_MODE_ART: Readonly<Record<string, string>> = {
  daily: "laolao-mode-chat-hd.png",
  learning: "laolao-mode-learning-hd.png",
  project: "laolao-mode-project-hd.png",
  thinking: "laolao-mode-thinking-hd.png",
  unrestricted: "laolao-mode-unrestricted-hd.png",
};

export const HUD_WRITE_METHOD_RE =
  /^(?:shop\.buy|gacha\.pull|forms\.awaken|quests\.claim|chest\.open|world\.regenerate|node\.start|hunt\.start|exam\.generate|exam\.start|exam\.submit|boss\.realScore)$/;

export const HUD_BACK_NAME: Readonly<Record<string, string>> = {
  gamepractice: "回题库",
  gamemap: "回地图",
  gamehunt: "回讨伐",
  gameshop: "回商店",
  gamegacha: "回扭蛋",
  gamewardrobe: "回衣橱",
  gamecodex: "回图鉴",
  gameexam: "回考场",
};

export const HUD_PAGES: Readonly<Record<string, string>> = {
  guard: "gameguard",
  practice: "gamepractice",
  map: "gamemap",
  hunt: "gamehunt",
  exam: "gameexam",
  shop: "gameshop",
  gacha: "gamegacha",
  wardrobe: "gamewardrobe",
  codex: "gamecodex",
};

export const HUD_ENTRIES: ReadonlyArray<readonly [string, string, string, string]> = [
  ["map", "地图", "ATLAS", "上岸之书"],
  ["practice", "刷题", "DRILL", "真题题库"],
  ["hunt", "讨伐", "HUNT", "错题怪"],
  ["exam", "考场", "EXAM", "模拟考"],
  ["shop", "商店", "SHOP", "每日刷新"],
  ["gacha", "扭蛋", "GACHA", "两个池子"],
  ["wardrobe", "衣橱", "FORMS", "形态觉醒"],
  ["codex", "图鉴", "CODEX", "收藏"],
];

export const HUD_GLYPH_SVG: Readonly<Record<string, string>> = {
  stars:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.5 6.6 7 .4-5.5 4.4 1.9 6.8L12 17l-5.9 3.8 1.9-6.8L2.5 9.6l7-.4z" fill="currentColor" opacity=".18"/><path d="M12 2.6l2.5 6.6 7 .4-5.5 4.4 1.9 6.8L12 17l-5.9 3.8 1.9-6.8L2.5 9.6l7-.4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 2.6V17M2.5 9.6L12 12l9.5-2.4M6.1 20.8L12 12l5.9 8.8" fill="none" stroke="currentColor" stroke-width=".7" opacity=".55"/></svg>',
  seals:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l8.7 5v10L12 22l-8.7-5V7z" fill="currentColor" opacity=".18"/><path d="M12 2l8.7 5v10L12 22l-8.7-5V7z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8 9h8v6H8z" fill="none" stroke="currentColor" stroke-width="1"/><path d="M12 9v6M8 12h8" stroke="currentColor" stroke-width=".7" opacity=".6"/></svg>',
  shards:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l5 7-5 13-5-13z" fill="currentColor" opacity=".18"/><path d="M12 2l5 7-5 13-5-13zM7 9h10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 2v20" stroke="currentColor" stroke-width=".7" opacity=".55"/></svg>',
};

export const HUD_AMBIENT_COUNT: Readonly<Record<string, number>> = {
  party: 10,
  pen: 7,
  blueprint: 1,
  lattice: 12,
  prism: 2,
  lens: 2,
  chart: 14,
  orbit: 3,
  dragon: 14,
  carpet: 14,
  rose: 10,
  aegis: 1,
  piping: 12,
  ribbon: 9,
  zodiac: 16,
  scroll: 4,
  spotlight: 2,
  datamosh: 6,
  smokeclone: 4,
  lantern: 7,
  firstsnow: 18,
  aurora: 3,
  mortarboard: 10,
  goldseal: 14,
};

export const HUD_AWARD_ORDER: Readonly<Record<string, number>> = {
  small: 0,
  medium: 1,
  big: 2,
  cinematic: 3,
};

const PLAYED_STORAGE_KEY = "pinkie.game.played";

export function formatGameNumber(n: unknown): string {
  return (Number(n) || 0).toLocaleString("en-US");
}

export function plainAwardText(text: unknown): string {
  const map: Record<string, string> = { "⭐": "星星", "🟡": "金印", "💎": "碎片" };
  return String(text ?? "").replace(/\s*(⭐|🟡|💎)/gu, (m) => ` ${map[m.trim()] ?? ""}`);
}

export function formatRewardText(r: StudyGameReward | number | null | undefined): string {
  if (!r) {
    return "";
  }
  if (typeof r === "number") {
    return `+${r} 星`;
  }
  const parts: string[] = [];
  if (r.stars) {
    parts.push(`+${r.stars} 星`);
  }
  if (r.seals) {
    parts.push(`+${r.seals} 金印`);
  }
  if (r.shards) {
    parts.push(`+${r.shards} 碎片`);
  }
  return parts.join(" ");
}

/**
 * Picks the most vivid usable swatch from a 3-color palette and darkens it until
 * WCAG contrast against white reaches >= 4.5:1 for the primary "出发" button.
 */
export function computeGoInk(pal: readonly string[]): string {
  const hexToHsl = (hexStr: string | undefined): [number, number, number] | null => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hexStr || "").trim());
    if (!m || !m[1]) {
      return null;
    }
    const n = Number.parseInt(m[1], 16);
    const r = (n >> 16) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const l = (mx + mn) / 2;
    const d = mx - mn;
    if (!d) {
      return [0, 0, l];
    }
    const s2 = d / (1 - Math.abs(2 * l - 1));
    const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s2, l];
  };
  const hslToRgb = ([h, s2, l]: [number, number, number]): [number, number, number] => {
    const c = (1 - Math.abs(2 * l - 1)) * s2;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    const [r, g, b]: [number, number, number] =
      h < 60
        ? [c, x, 0]
        : h < 120
          ? [x, c, 0]
          : h < 180
            ? [0, c, x]
            : h < 240
              ? [0, x, c]
              : h < 300
                ? [x, 0, c]
                : [c, 0, x];
    return [r + m, g + m, b + m];
  };
  const relLum = (rgb: [number, number, number]): number => {
    const toLin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2]);
  };
  const ordered = [pal[1], pal[0], pal[2]]
    .map(hexToHsl)
    .filter((v): v is [number, number, number] => v !== null);
  const picked =
    ordered.find((c) => c[1] >= 0.35 && c[2] > 0.12 && c[2] < 0.93) ||
    ordered.find((c) => c[1] >= 0.2 && c[2] > 0.08) ||
    null;
  if (!picked) {
    return "";
  }
  const c: [number, number, number] = [
    picked[0],
    Math.min(Math.max(picked[1], 0.5), 0.8),
    Math.min(picked[2], 0.5),
  ];
  while (c[2] > 0.12 && 1.05 / (relLum(hslToRgb(c)) + 0.05) < 4.5) {
    c[2] -= 0.02;
  }
  return (
    "#" +
    hslToRgb(c)
      .map((v) =>
        Math.round(Math.max(0, Math.min(1, v)) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

export function getBeijingHour(overrideHour?: number, now = new Date()): number {
  if (typeof overrideHour === "number" && Number.isFinite(overrideHour)) {
    return overrideHour;
  }
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Shanghai",
      hour: "numeric",
      hourCycle: "h23",
    }).format(now),
  );
}

export function renderPaperHillsSvg(night: boolean): string {
  const lamps = night
    ? [140, 610, 880]
        .map((x, i) => `<circle cx="${x}" cy="${[300, 286, 262][i] ?? 280}" r="2.2"/>`)
        .join("")
    : "";
  return `<svg class="pkg-hills" viewBox="0 0 1000 560" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs><filter id="pkg-cut" x="-5%" y="-20%" width="110%" height="140%"><feDropShadow dx="0" dy="-3" stdDeviation="5" flood-color="${night ? "#000" : "#5a2846"}" flood-opacity="${night ? 0.55 : 0.16}"/></filter></defs>
      <path class="h1" filter="url(#pkg-cut)" d="M0 330 C90 290 160 250 250 268 C340 286 380 230 470 222 C560 214 610 270 700 262 C800 252 860 212 1000 236 L1000 560 L0 560Z"/>
      <path class="h2" filter="url(#pkg-cut)" d="M0 392 C120 360 210 380 300 352 C390 324 470 352 560 344 C670 334 740 300 830 318 C900 332 950 350 1000 344 L1000 560 L0 560Z"/>
      <path class="h3" filter="url(#pkg-cut)" d="M0 452 C110 430 220 446 330 432 C450 416 560 438 680 428 C790 418 880 432 1000 422 L1000 560 L0 560Z"/>
      <g class="pkg-lamps">${lamps}</g>
    </svg>`;
}

export function mergeAndSortAwards(awards: readonly FxAward[], seen: Set<string>): FxAward[] {
  const fresh = (Array.isArray(awards) ? awards : []).filter((a) =>
    Boolean(a && a.id && !seen.has(a.id)),
  );
  if (!fresh.length) {
    return [];
  }
  for (const a of fresh) {
    if (a.id) {
      seen.add(a.id);
    }
  }
  const list: FxAward[] = [];
  const merged: Record<string, FxAward> = {};
  for (const a of fresh) {
    const cur =
      ["stars", "seals", "shards"].includes(a.kind) &&
      (a.fx === "small" || a.fx === "medium" || !a.fx)
        ? `${a.kind}${a.itemId || ""}`
        : null;
    if (cur && merged[cur]) {
      const m = merged[cur];
      m.amount = (m.amount || 0) + (a.amount || 0);
      if (a.id) {
        m.ids = [...(m.ids || []), a.id];
      }
      if (a.reason && !(m.reason || "").includes(a.reason)) {
        m.reason = m.reason ? `${m.reason} · ${a.reason}` : a.reason;
      }
      if (a.fx === "medium") {
        m.fx = "medium";
      }
      continue;
    }
    const copy: FxAward = {
      ...a,
      ids: a.id ? [a.id] : [],
      reason: a.reason || "",
    };
    if (cur) {
      merged[cur] = copy;
    }
    list.push(copy);
  }
  list.sort((a, b) => (HUD_AWARD_ORDER[a.fx || ""] || 0) - (HUD_AWARD_ORDER[b.fx || ""] || 0));
  return list;
}

export function pickNextWorldNode(
  world: StudyGameWorld | null | undefined,
): StudyGameWorldNode | null {
  const nodes: StudyGameWorldNode[] = (world?.regions || []).flatMap((r) =>
    (r.nodes || []).map((n) => Object.assign({}, n, { regionName: r.name, regionOrder: r.order })),
  );
  const done = new Set(
    nodes.filter((n) => n.state === "lit" || n.state === "gold").map((n) => n.id),
  );
  const ready = (n: StudyGameWorldNode) =>
    (n.deps || []).every((id) => done.has(id) || !nodes.some((m) => m.id === id));
  const sorted = nodes
    .slice()
    .toSorted((a, b) => (a.regionOrder || 0) - (b.regionOrder || 0) || a.order - b.order);
  return (
    sorted.find((n) => (n.due || 0) > 0) ||
    sorted.find((n) => n.state === "explored" && ready(n)) ||
    sorted.find((n) => n.state === "fog" && ready(n)) ||
    sorted.find((n) => n.state !== "gold") ||
    null
  );
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

export function createStudyGameHud(options: StudyGameHudOptions = {}): StudyGameClient {
  const doc = options.document ?? (typeof document !== "undefined" ? document : undefined);
  const winRef = options.window ?? (typeof window !== "undefined" ? window : undefined);
  const fetchFn = options.fetch ?? (typeof fetch === "function" ? fetch : undefined);
  const sessStorage =
    options.sessionStorage ?? (typeof sessionStorage !== "undefined" ? sessionStorage : undefined);
  const baseUrl =
    options.baseUrl ??
    (winRef?.location?.href ? new URL(".", winRef.location.href).href : "http://localhost/");
  const artBaseUrl = options.artBaseUrl ?? `${baseUrl}study-game/`;

  const getDesk = () => options.getDesk?.() ?? options.desk ?? null;
  const getFx = () => options.getFx?.() ?? options.fx ?? null;
  const getSig = () => options.getSig?.() ?? options.sig ?? null;
  const getFormStage = () => options.getFormStage?.() ?? options.formStage ?? null;

  const cache: StudyGameHudCache = {
    state: null,
    forms: null,
    manifest: null,
    campPlace: null,
    at: 0,
  };
  const listeners = new Set<(state: StudyGameState | null) => void>();
  const seen = new Set<string>();
  const activeFormStages = new WeakMap<HTMLElement, FormStageController>();
  const cleanups: Array<() => void> = [];

  let stateJob: Promise<StudyGameState> | null = null;
  let pendingJob: Promise<void> | null = null;
  let ackIds: string[] = [];
  let ackTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<void> = Promise.resolve();

  try {
    const raw = JSON.parse(sessStorage?.getItem(PLAYED_STORAGE_KEY) || "[]") as unknown;
    if (Array.isArray(raw)) {
      for (const id of raw) {
        if (typeof id === "string") {
          seen.add(id);
        }
      }
    }
  } catch {
    // Private browsing or unavailable storage.
  }

  function rememberSeen(): void {
    try {
      sessStorage?.setItem(PLAYED_STORAGE_KEY, JSON.stringify([...seen].slice(-300)));
    } catch {
      // Ignore storage write errors.
    }
  }

  function makeEl<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | null,
  ): HTMLElementTagNameMap[K] {
    if (!doc) {
      throw new Error("StudyGameHud requires a document");
    }
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  }

  async function call<T = unknown>(
    name: string,
    params: Record<string, unknown> = {},
    timeout?: number,
  ): Promise<T> {
    const d = getDesk();
    if (!d?.request) {
      throw new Error("学习台正在连接");
    }
    const body =
      HUD_WRITE_METHOD_RE.test(name) && !params.requestId
        ? { ...params, requestId: makeUuid() }
        : params;
    return (await d.request(`pinkie.learning.game.${name}`, body, timeout)) as T;
  }

  function emit(): void {
    for (const fn of listeners) {
      try {
        fn(cache.state);
      } catch {
        // Individual subscriber failures must not disrupt other listeners.
      }
    }
    winRef?.dispatchEvent(new CustomEvent("pinkie:game-state", { detail: cache.state }));
  }

  function refresh(): Promise<StudyGameState> {
    if (stateJob) {
      return stateJob;
    }
    stateJob = call<StudyGameState>("state")
      .then((s) => {
        cache.state = s;
        cache.at = Date.now();
        emit();
        return s;
      })
      .finally(() => {
        stateJob = null;
      });
    return stateJob;
  }

  async function state(maxAge = 4000): Promise<StudyGameState> {
    if (cache.state && Date.now() - cache.at < maxAge) {
      return cache.state;
    }
    return refresh();
  }

  let formsRequested = 0;
  let formsApplied = 0;
  async function forms(force = false): Promise<StudyGameForm[]> {
    if (cache.forms && !force) {
      return cache.forms;
    }
    const token = ++formsRequested;
    const r = await call<{ forms?: StudyGameForm[] }>("forms.list");
    // Prefer the newest successful read, even when a later refresh failed.
    if (token < formsApplied && cache.forms) {
      return cache.forms;
    }
    formsApplied = token;
    cache.forms = r?.forms || [];
    return cache.forms;
  }

  function formOf(id: string | undefined | null): StudyGameForm | null {
    if (!id) {
      return null;
    }
    return (cache.forms || []).find((f) => f.id === id) || null;
  }

  function equippedForm(): StudyGameForm | null {
    return formOf(cache.state?.form?.equipped) || (cache.forms || [])[0] || null;
  }

  async function manifest(): Promise<Record<string, FormManifestSlot>> {
    if (cache.manifest) {
      return cache.manifest;
    }
    if (!fetchFn) {
      cache.manifest = {};
      return cache.manifest;
    }
    try {
      const r = await fetchFn(`${artBaseUrl}manifest.json`, { cache: "no-cache" });
      if (r.ok) {
        const parsed = (await r.json()) as { slots?: Record<string, FormManifestSlot> };
        cache.manifest = parsed.slots || {};
      } else {
        cache.manifest = {};
      }
    } catch {
      cache.manifest = {};
    }
    return cache.manifest;
  }

  async function campPlace(): Promise<CampPlaceSpec | null> {
    if (cache.campPlace) {
      return cache.campPlace;
    }
    if (!fetchFn) {
      return null;
    }
    try {
      const r = await fetchFn(`${artBaseUrl}camp-place.json`, { cache: "no-cache" });
      cache.campPlace = r.ok ? ((await r.json()) as CampPlaceSpec) : null;
    } catch {
      cache.campPlace = null;
    }
    return cache.campPlace;
  }

  function art(slot: string): string | null {
    const m = cache.manifest || {};
    const entry = m[slot];
    if (entry?.file) {
      const rel = `study-game/${entry.file}`;
      return baseUrl + (options.resolveAsset ? options.resolveAsset(rel) : rel);
    }
    const match = /^form\/([^/]+)\/(portrait|ult|icon)$/.exec(slot);
    if (match && match[1] && HUD_MODE_ART[match[1]] && match[2] !== "ult") {
      return baseUrl + HUD_MODE_ART[match[1]];
    }
    return null;
  }

  const backTarget = () => getDesk()?.pane?.()?.state?.gameStack?.at(-1) || "today";
  const backLabel = () => {
    const target = backTarget();
    return getDesk()?.backName?.(target) || HUD_BACK_NAME[target] || "回营地";
  };
  const goBack = () => {
    getDesk()?.go?.(backTarget());
  };

  const portrait = (id: string) => art(`form/${id}/portrait`) || `${baseUrl}${HUD_MODE_ART.daily}`;
  const ultArt = (id: string) => art(`form/${id}/ult`) || art(`form/${id}/portrait`) || null;
  const avatarArt = (id: string) => art(`form/${id}/avatar`);
  const iconArt = (id: string) =>
    avatarArt(id) ||
    art(`form/${id}/icon`) ||
    art(`form/${id}/portrait`) ||
    `${baseUrl}${HUD_MODE_ART.daily}`;

  function fxForm(form: StudyGameForm | null | undefined): FxFormMeta | null {
    return form
      ? {
          id: form.id,
          name: form.name,
          palette: form.palette,
          particle: form.particle,
          hit: form.hit,
          ult: form.ult,
          sig: form.sig,
          sound: form.sound,
        }
      : null;
  }

  function flushAck(): void {
    const ids = ackIds;
    ackIds = [];
    ackTimer = null;
    if (ids.length) {
      void call("awards.ack", { ids }).catch(() => {
        ackIds.push(...ids);
      });
    }
  }

  function ack(id: string): void {
    ackIds.push(id);
    if (ackTimer) {
      clearTimeout(ackTimer);
    }
    ackTimer = setTimeout(flushAck, 400);
  }

  function bump(a: FxAward): void {
    const s = cache.state;
    if (!s) {
      return;
    }
    if (a.kind === "stars") {
      s.wallet.stars += a.amount || 0;
    } else if (a.kind === "seals") {
      s.wallet.seals += a.amount || 0;
    } else if (a.kind === "shards") {
      s.wallet.shards.any = (s.wallet.shards.any || 0) + (a.amount || 0);
    } else {
      return;
    }
    emit();
  }

  function play(awards: readonly FxAward[], opts: { from?: FxTarget } = {}): Promise<void> {
    const list = mergeAndSortAwards(awards, seen);
    if (!list.length) {
      return queue;
    }
    rememberSeen();
    queue = queue.then(async () => {
      if (!cache.forms) {
        await forms().catch(() => []);
      }
      for (const a of list) {
        const form = equippedForm();
        const own =
          a.kind === "form" || a.kind === "awaken" || a.kind === "levelup"
            ? formOf(a.itemId) || form
            : form;
        try {
          const engine = getFx();
          if (engine && !doc?.hidden) {
            await engine.playAward(a, {
              from: opts.from,
              form: fxForm(own),
              palette: own?.palette,
              kicker: own?.name,
              art:
                a.kind === "form" || a.kind === "awaken"
                  ? ultArt(own?.id || "daily") || portrait(own?.id || "daily")
                  : undefined,
              particle: own?.particle,
            });
          }
          bump(a);
        } catch {
          // Individual award playback errors must not block acks.
        }
        const ackList = a.ids?.length ? a.ids : a.id ? [a.id] : [];
        for (const id of ackList) {
          ack(id);
        }
      }
      void refresh().catch(() => undefined);
    });
    return queue;
  }

  function pending(): Promise<void> {
    if (pendingJob) {
      return pendingJob;
    }
    pendingJob = call<{ awards?: FxAward[] }>("awards.pending")
      .then((r) => play(r?.awards || []))
      .catch(() => undefined)
      .finally(() => {
        pendingJob = null;
      });
    return pendingJob;
  }

  /* ───────────────────────── Widgets ───────────────────────── */

  function glyph(kind: string): HTMLSpanElement {
    const s = makeEl("span", "pkg-glyph");
    s.dataset.kind = kind;
    s.innerHTML = HUD_GLYPH_SVG[kind] || "";
    return s;
  }

  function bonusText(text: string | undefined | null, cls = ""): HTMLSpanElement {
    const node = makeEl("span", cls);
    const kindMap: Record<string, string> = { "⭐": "stars", "🟡": "seals", "💎": "shards" };
    for (const part of String(text || "").split(/(⭐|🟡|💎)/u)) {
      if (!part) {
        continue;
      }
      const kind = kindMap[part];
      node.append(kind ? glyph(kind) : doc!.createTextNode(part));
    }
    return node;
  }

  function rollNum(node: HTMLElement, to: number): void {
    const from = Number(node.dataset.v ?? to);
    node.dataset.v = String(to);
    if (from === to || !node.isConnected) {
      node.textContent = formatGameNumber(to);
      return;
    }
    const t0 = performance.now();
    const ms = 520;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - (1 - k) ** 3;
      node.textContent = formatGameNumber(Math.round(from + (to - from) * e));
      if (k < 1) {
        setTimeout(step, 33);
      }
    };
    step();
  }

  function openGame(id: string, opts?: unknown): void {
    const d = getDesk();
    const view = HUD_PAGES[id] || id;
    winRef?.dispatchEvent(new CustomEvent("pinkie:game-open", { detail: { id, view, opts } }));
    d?.go?.(view, opts);
  }

  function hud(
    host: HTMLElement,
    { compact = false }: StudyGameHudMountOptions = {},
  ): StudyGameHudHandle {
    const bar = makeEl("div", `pkg-hud${compact ? " is-compact" : ""}`);
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "游戏状态");
    const who = makeEl("button", "pkg-who");
    who.type = "button";
    who.setAttribute("aria-label", "打开衣橱");
    const face = makeEl("img", "pkg-who__face");
    face.alt = "";
    face.decoding = "async";
    const meta = makeEl("span", "pkg-who__meta");
    const name = makeEl("b");
    const lv = makeEl("small");
    const track = makeEl("i", "pkg-who__xp");
    const fill = makeEl("i");
    track.append(fill);
    meta.append(name, lv, track);
    who.append(face, meta);
    who.addEventListener("click", () => openGame("wardrobe"));

    const purse = makeEl("div", "pkg-purse");
    const makeCell = (kind: string, label: string): HTMLElement => {
      const c = makeEl("span", "pkg-cell");
      c.dataset.gameHud = kind;
      c.title = label;
      const n = makeEl("b", "pkg-num", "0");
      c.append(glyph(kind), n, makeEl("small", "", label));
      purse.append(c);
      return n;
    };
    const nStars = makeCell("stars", "星星");
    const nSeals = makeCell("seals", "金印");
    const nShards = makeCell("shards", "碎片");
    const streak = makeEl("span", "pkg-chip pkg-streak");
    const jar = makeEl("span", "pkg-chip pkg-jar");
    const wish = makeEl("button", "pkg-wish");
    wish.type = "button";
    wish.hidden = true;
    wish.addEventListener("click", () => openGame("shop"));
    bar.append(who, purse, streak, jar, wish);
    host.append(bar);

    const paint = (s: StudyGameState | null, first = false) => {
      if (!s?.form || !s.wallet || (!first && !bar.isConnected)) {
        return;
      }
      const form = formOf(s.form.equipped);
      const lvl = s.form.levels?.[s.form.equipped] || { lv: 1, xp: 0, next: 100 };
      face.src = iconArt(s.form.equipped);
      face.classList.toggle("is-avatar", Boolean(avatarArt(s.form.equipped)));
      name.textContent = form?.name || "碧琪";
      lv.textContent = `亲密度 Lv.${lvl.lv}`;
      const prev = lvl.prev ?? 0;
      const span = Math.max(1, (lvl.next || lvl.xp || 1) - prev);
      fill.style.width = `${lvl.next ? Math.min(100, Math.max(4, ((lvl.xp - prev) / span) * 100)) : 100}%`;
      if (form?.palette?.[1]) {
        bar.style.setProperty("--pkg-form", form.palette[1]);
      }
      rollNum(nStars, s.wallet.stars);
      rollNum(nSeals, s.wallet.seals);
      rollNum(
        nShards,
        Object.values(s.wallet.shards || {}).reduce((acc, v) => acc + (Number(v) || 0), 0),
      );
      streak.textContent = `连续 ${s.today?.streak || 0} 天`;
      const sets = s.today?.jar?.sets || 0;
      const jarGoal = s.today?.jar?.goal || 2;
      jar.replaceChildren(
        makeEl("span", "", "今日"),
        makeEl("b", "pkg-num", sets >= jarGoal ? "完成" : String(sets)),
        makeEl(
          "small",
          "",
          sets > jarGoal ? ` · ${sets} 组` : sets >= jarGoal ? "" : ` / ${jarGoal} 组`,
        ),
      );
      const w = s.wishlist;
      wish.hidden = compact || !w;
      if (w) {
        const have = Math.max(0, (w.price?.stars || 0) - (w.missing?.stars || 0));
        const pct = w.price?.stars ? Math.min(100, (have / w.price.stars) * 100) : 100;
        const wishBar = makeEl("i", "pkg-wish__bar");
        wishBar.style.setProperty("--p", `${pct}%`);
        wish.replaceChildren(
          makeEl("small", "", "心愿单"),
          makeEl("b", "", w.name || w.sku || ""),
          wishBar,
          makeEl(
            "em",
            "",
            (w.missing?.stars || 0) > 0
              ? `再 ${formatGameNumber(w.missing?.stars)} 星`
              : "可以买了",
          ),
        );
      }
    };

    const sub = (s: StudyGameState | null) => paint(s, false);
    listeners.add(sub);
    if (cache.state) {
      paint(cache.state, true);
    }
    const stop = () => {
      listeners.delete(sub);
    };
    return { bar, paint, stop };
  }

  function ambient(
    host: HTMLElement,
    form: StudyGameForm | null | undefined,
    { still = false } = {},
  ): HTMLDivElement {
    host.querySelector(":scope > .pkg-amb")?.remove();
    const sig = getSig()?.of(form) || form?.sig || "party";
    const amb = makeEl("div", "pkg-amb");
    amb.dataset.amb = sig;
    amb.setAttribute("aria-hidden", "true");
    if (form?.palette) {
      const vars = ["--pkg-a", "--pkg-b", "--pkg-c"];
      vars.forEach((k, i) => {
        const col = form.palette?.[i];
        if (col) {
          amb.style.setProperty(k, col);
        }
      });
    }
    let seed = [...(form?.id || sig)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const dot = (cls: string, i: number, n: number) => {
      const d = makeEl("i", cls);
      const colorVar = ["--pkg-a", "--pkg-b", "--pkg-c"][i % 3] ?? "--pkg-a";
      d.style.cssText = `--x:${(rnd() * 100).toFixed(1)}%;--y:${(rnd() * 100).toFixed(1)}%;--s:${(0.6 + rnd() * 0.8).toFixed(2)};--d:${(9 + rnd() * 10).toFixed(1)}s;--dl:${(-rnd() * 18).toFixed(1)}s;--r:${(rnd() * 360).toFixed(0)}deg;--i:${i};--n:${n};--c:var(${colorVar})`;
      return d;
    };
    amb.append(makeEl("b", "pkg-amb__sun"), makeEl("b", "pkg-amb__sun pkg-amb__sun--2"));
    for (let i = 0; i < 14; i += 1) {
      amb.append(dot("pkg-amb__dust", i, 14));
    }
    const n = HUD_AMBIENT_COUNT[sig] || 8;
    for (let i = 0; i < n; i += 1) {
      amb.append(dot("pkg-amb__m", i, n));
    }
    const fxSettings = getFx()?.settings();
    if (
      still ||
      fxSettings?.biqi === false ||
      (fxSettings?.density ?? 1) <= 0 ||
      getDesk()?.motion?.reduced
    ) {
      amb.dataset.still = "1";
    }
    host.prepend(amb);
    return amb;
  }

  function parallax(
    stage: HTMLElement,
    layers: [HTMLElement, HTMLElement, HTMLElement],
  ): () => void {
    const [far, mid, near] = layers;
    let raf = 0;
    let nx = 0;
    let ny = 0;
    const apply = () => {
      raf = 0;
      far.style.transform = `translate3d(${nx * -6}px,${ny * -3}px,0)`;
      mid.style.transform = `translate3d(${nx * 10}px,${ny * 4}px,0)`;
      near.style.transform = `translate3d(${nx * 16}px,${ny * 8}px,0)`;
    };
    const scheduleApply = () => {
      if (!raf && winRef) {
        raf = winRef.requestAnimationFrame(apply);
      }
    };
    const onMove = (e: PointerEvent) => {
      if (stage.dataset.still) {
        return;
      }
      const r = stage.getBoundingClientRect();
      if (!r.width || !r.height) {
        return;
      }
      nx = (e.clientX - r.left) / r.width - 0.5;
      ny = (e.clientY - r.top) / r.height - 0.5;
      scheduleApply();
    };
    const onLeave = () => {
      nx = 0;
      ny = 0;
      scheduleApply();
    };
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerleave", onLeave);
    return () => {
      if (raf && winRef) {
        winRef.cancelAnimationFrame(raf);
        raf = 0;
      }
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerleave", onLeave);
    };
  }

  function toast(text: string): void {
    const d = getDesk();
    const cleaned = plainAwardText(text);
    if (d?.notice) {
      d.notice(cleaned);
      return;
    }
    const node = doc?.querySelector<HTMLElement>("#pinkie-study-desk .desk-status");
    if (node) {
      node.textContent = cleaned;
      node.classList.add("show");
      if (toastTimer) {
        clearTimeout(toastTimer);
      }
      toastTimer = setTimeout(() => node.classList.remove("show"), 3600);
    }
  }

  function targetsBar(s: StudyGameState): HTMLElement {
    const t = s.targets!;
    const bar = makeEl("section", "pkg-targets");
    bar.setAttribute("aria-label", "备考目标");
    const row = makeEl("div", "pkg-targets__row");

    const edit = (
      item: Pick<StudyGameTargetItem, "id" | "name" | "date" | "estimated">,
      isNew: boolean,
    ) => {
      const d = makeEl("dialog", "lesson-dialog pkg-target-dlg");
      d.setAttribute("aria-label", `${item.name} 考试日期`);
      const f = makeEl("form");
      f.method = "dialog";
      const input = makeEl("input");
      input.type = "date";
      input.value = item.date || "";
      input.setAttribute("aria-label", "考试日期");
      input.min = "2026-01-01";
      input.max = "2035-12-31";
      const note = makeEl(
        "p",
        "pkg-target-dlg__note",
        item.estimated || isNew
          ? "现在这个日期是按往年估的。准考证出来以后改成真的那天，碧琪会按它安排每天的量。"
          : "改了以后，倒计时和每天建议的组数跟着变。",
      );
      const act = makeEl("div", "pk-done-actions");
      const ok = makeEl("button", "pk-btn", isNew ? "加上这场" : "保存");
      ok.type = "submit";
      ok.dataset.kind = "go";
      const no = makeEl("button", "pk-link", "取消");
      no.type = "button";
      no.addEventListener("click", () => d.close?.());
      act.append(ok, no);
      f.append(makeEl("h3", "", item.name), makeEl("label", "", "考试日期"), input, note, act);
      d.append(f);
      bar.append(d);
      if (typeof d.showModal === "function") {
        d.showModal();
      }
      input.focus();
      f.addEventListener("submit", (e) => {
        e.preventDefault();
        ok.disabled = true;
        void (async () => {
          try {
            await call("target.set", { exam: item.id, name: item.name, date: input.value || null });
            d.close?.();
            const ns = await refresh();
            bar.replaceWith(targetsBar(ns));
          } catch (err: unknown) {
            ok.disabled = false;
            note.textContent = err instanceof Error ? err.message : "没存上，再试一次";
          }
        })();
      });
      d.addEventListener("close", () => d.remove(), { once: true });
    };

    for (const x of t.list) {
      const b = makeEl("button", "pkg-target");
      b.type = "button";
      b.dataset.phase = x.phase;
      if (x.id === t.focus) {
        b.dataset.focus = "1";
      }
      const n = makeEl(
        "b",
        "pkg-num",
        x.daysLeft == null ? "—" : x.daysLeft < 0 ? "✓" : String(x.daysLeft),
      );
      const unit = makeEl(
        "small",
        "",
        x.daysLeft == null ? "待定" : x.daysLeft < 0 ? "已考" : x.daysLeft === 0 ? "今天" : "天",
      );
      const cnt = makeEl("span", "pkg-target__n");
      cnt.append(n, unit);
      const txt = makeEl("span", "pkg-target__t");
      txt.append(
        makeEl("b", "", x.short || x.name),
        makeEl("em", "", `${x.label}${x.estimated ? "·估" : ""}`),
      );
      b.append(cnt, txt);
      b.title = `${x.name}${x.date ? ` · ${x.date}` : ""}${x.estimated ? "（预估日）" : ""} · 点一下改日期`;
      b.setAttribute("aria-label", b.title);
      b.addEventListener("click", () => edit(x, false));
      row.append(b);
    }

    if (t.addable?.length) {
      const add = makeEl("button", "pkg-target is-add");
      add.type = "button";
      const tSpan = makeEl("span", "pkg-target__t", "");
      tSpan.append(
        makeEl("b", "", "加一场"),
        makeEl("em", "", t.addable.map((a) => a.name.replace("英语", "")).join(" / ")),
      );
      add.append(makeEl("span", "pkg-target__n", "＋"), tSpan);
      add.setAttribute("aria-label", "加一场考试");
      add.addEventListener("click", () => {
        const menu = makeEl("dialog", "lesson-dialog pkg-target-dlg");
        menu.setAttribute("aria-label", "加一场考试");
        menu.append(makeEl("h3", "", "还要准备哪一场"));
        for (const a of t.addable || []) {
          const o = makeEl("button", "pk-btn", a.name);
          o.type = "button";
          o.addEventListener("click", () => {
            menu.close?.();
            edit({ ...a, estimated: true }, true);
          });
          menu.append(o);
        }
        const no = makeEl("button", "pk-link", "取消");
        no.type = "button";
        no.addEventListener("click", () => menu.close?.());
        menu.append(no);
        bar.append(menu);
        if (typeof menu.showModal === "function") {
          menu.showModal();
        }
        menu.addEventListener("close", () => menu.remove(), { once: true });
      });
      row.append(add);
    }

    bar.append(row);
    const focusTarget = t.list.find((x) => x.id === t.focus);
    if (focusTarget) {
      const sets = s.today?.jar?.sets || 0;
      const goal = t.goal ?? 2;
      const days = focusTarget.daysLeft ?? 0;
      const line =
        focusTarget.phase === "final"
          ? `${focusTarget.name}还有 ${days} 天。这一周不加量，每天 ${goal} 组保持手感，早点睡。`
          : focusTarget.phase === "day"
            ? `今天考${focusTarget.name}。带好准考证，碧琪在这儿等你回来。`
            : !focusTarget.playable
              ? `最近的一场是${focusTarget.name}（${days} 天）。它的关卡还在做，现在先用学习台的课和生词本准备。`
              : focusTarget.phase === "sprint"
                ? `${focusTarget.name}进入冲刺期：每天 ${goal} 组真题，今天做了 ${sets} 组。`
                : `${focusTarget.name}还有 ${days} 天，${focusTarget.label}：每天 ${goal} 组，今天做了 ${sets} 组。`;
      bar.append(makeEl("p", "pkg-targets__line", line));
    }
    return bar;
  }

  function bossBanner(boss: StudyGameBoss | undefined): HTMLButtonElement {
    const b = makeEl("button", "pkg-boss");
    b.type = "button";
    b.dataset.phase = boss?.phase || "normal";
    b.setAttribute("aria-label", "打开考场");
    const pic = makeEl("div", "pkg-boss__art");
    const src =
      art(
        boss?.phase === "broken" || boss?.phase === "done"
          ? "boss/babel/broken"
          : boss?.phase === "hurt"
            ? "boss/babel/hurt"
            : "boss/babel/full",
      ) || art("boss/babel/full");
    if (src) {
      const i = makeEl("img");
      i.src = src;
      i.alt = "";
      i.decoding = "async";
      pic.append(i);
    }
    const copy = makeEl("div", "pkg-boss__copy");
    const days = Math.max(0, boss?.daysLeft ?? 0);
    const gap = boss?.gap ?? Math.max(0, (boss?.safeLine || 70) - (boss?.bestPredicted || 0));
    copy.append(makeEl("small", "pkg-kicker", "BOSS · 第一卷终章"));
    copy.append(makeEl("h3", "", boss?.name || "巴别兽"));
    const stat = makeEl("p", "pkg-boss__stat");
    const dd = makeEl("span");
    dd.append(makeEl("b", "pkg-num", String(days)), doc!.createTextNode(" 天"));
    const gg = makeEl("span");
    if (boss?.phase === "broken" || boss?.phase === "done" || gap <= 0) {
      gg.textContent = "已破防，安心上考场";
    } else {
      gg.append(
        doc!.createTextNode("还差 "),
        makeEl("b", "pkg-num", String(gap)),
        doc!.createTextNode(" 分到稳过线"),
      );
    }
    stat.append(dd, makeEl("i", "pkg-dot"), gg);
    copy.append(stat);
    const hp = makeEl("div", "pkg-hp");
    hp.setAttribute("role", "meter");
    hp.setAttribute("aria-label", "巴别兽剩余血量");
    hp.setAttribute("aria-valuemin", "0");
    hp.setAttribute("aria-valuemax", "100");
    const pct = Math.max(0, Math.min(100, boss?.hpPercent ?? 100));
    hp.setAttribute("aria-valuenow", String(pct));
    hp.style.setProperty("--hp", `${pct}%`);
    hp.append(makeEl("i", "pkg-hp__fill"), makeEl("i", "pkg-hp__tick"));
    copy.append(
      hp,
      makeEl(
        "small",
        "pkg-boss__note",
        boss?.bestPredicted
          ? `预估 ${boss.bestPredicted} 分 · 稳过 ${boss.safeLine || 70}`
          : `还没考过 · 及格 ${boss?.passLine || 60} · 稳过 ${boss?.safeLine || 70}`,
      ),
    );
    b.append(pic, copy);
    b.addEventListener("click", () => openGame("exam"));
    return b;
  }

  function paintQuests(host: HTMLElement, s: StudyGameState): void {
    host.replaceChildren();
    const head = makeEl("header", "pkg-sec");
    head.append(makeEl("small", "pkg-kicker", "COMMISSIONS"), makeEl("h3", "", "碧琪的委托"));
    const list = s.today?.quests || [];
    const doneCount = list.filter((q) => q.done).length;
    head.append(makeEl("span", "pkg-sec__meta", `${doneCount} / ${list.length || 3}`));
    host.append(head);
    const rows = makeEl("div", "pkg-qlist");
    for (const q of list) {
      const row = makeEl("article", "pkg-q");
      row.dataset.done = String(Boolean(q.done));
      row.dataset.claimed = String(Boolean(q.claimed));
      const count = q.target?.count || 1;
      const prog = Math.min(count, q.progress || 0);
      const txt = makeEl("div", "pkg-q__text");
      txt.append(makeEl("b", "", q.title || "委托"), makeEl("span", "", q.text || ""));
      const bar = makeEl("i", "pkg-q__bar");
      bar.style.setProperty("--p", `${(prog / count) * 100}%`);
      const meta = makeEl("div", "pkg-q__meta");
      meta.append(
        makeEl("span", "pkg-num", `${prog}/${count}`),
        makeEl("em", "", formatRewardText(q.reward)),
      );
      row.append(txt, bar, meta);
      if (q.done && !q.claimed) {
        const claim = makeEl("button", "pkg-btn pkg-q__claim", "领取");
        claim.type = "button";
        claim.addEventListener("click", () => {
          claim.disabled = true;
          void (async () => {
            try {
              const r = await call<{ awards?: FxAward[] }>("quests.claim", { questId: q.id });
              await play(r?.awards || [], { from: claim });
              const ns = await refresh();
              if (host.isConnected) {
                paintQuests(host, ns);
              }
            } catch (e: unknown) {
              claim.disabled = false;
              const msg = e instanceof Error ? e.message.slice(0, 12) : "";
              claim.textContent = msg || "再试一次";
            }
          })();
        });
        row.append(claim);
      } else if (q.claimed) {
        row.append(makeEl("span", "pkg-q__stamp", "已领"));
      }
      rows.append(row);
    }
    if (!list.length) {
      rows.append(makeEl("p", "pkg-empty", "委托还在写，稍等一下。"));
    }
    host.append(rows);
    if (s.today?.chestReady) {
      const chest = makeEl("button", "pkg-chest");
      chest.type = "button";
      chest.append(
        makeEl("small", "pkg-kicker", "CHEST"),
        makeEl("b", "", "三件委托都完成了，打开宝箱"),
      );
      chest.addEventListener("click", () => {
        chest.disabled = true;
        void (async () => {
          try {
            const r = await call<{ awards?: FxAward[] }>("chest.open");
            await play(r?.awards || [], { from: chest });
            const ns = await refresh();
            if (host.isConnected) {
              paintQuests(host, ns);
            }
          } catch {
            chest.disabled = false;
          }
        })();
      });
      host.append(chest);
    }
  }

  async function loadToday(
    host: HTMLElement,
    ctx: StudyGameCampContext,
    s: StudyGameState,
  ): Promise<void> {
    const d = getDesk();
    let data: { focus?: StudyGameFocusPayload } | null = null;
    try {
      data = (await d?.request?.("pinkie.learning.desk.today", {})) as {
        focus?: StudyGameFocusPayload;
      } | null;
    } catch {
      // Learning backend may be unavailable.
    }
    if (!host.isConnected) {
      return;
    }
    const local = ctx.local?.();
    if (local) {
      local.today = data || local.today;
    }
    const loop = s?.today?.loop || {};
    const head = makeEl("header", "pkg-sec");
    head.append(makeEl("small", "pkg-kicker", "TODAY"), makeEl("h3", "", "今日"));
    host.append(head);
    const list = makeEl("ol", "pkg-tlist pkg-loop");
    host.append(list);
    const rows: HTMLButtonElement[] = [];

    const addRow = (spec: {
      id: string;
      step: string;
      title: string;
      meta: string;
      done: boolean;
      idle?: boolean;
      run: (e: MouseEvent) => void;
    }) => {
      const li = makeEl("li", "pkg-loop__li");
      const b = makeEl("button", "pkg-trow");
      b.type = "button";
      b.dataset.step = spec.id;
      b.dataset.done = String(Boolean(spec.done));
      if (spec.idle) {
        b.dataset.idle = "1";
      }
      const n = makeEl("i", "pkg-loop__n", spec.done || spec.idle ? "" : String(rows.length + 1));
      const txt = makeEl("span", "pkg-loop__t");
      txt.append(makeEl("small", "", spec.step), makeEl("b", "", spec.title));
      b.append(n, txt, makeEl("em", "", spec.meta || ""));
      b.addEventListener("click", spec.run);
      li.append(b);
      list.append(li);
      rows.push(b);
      return b;
    };

    const focus = data?.focus;
    const learnFocus = focus && (focus.kind === "learn" || focus.kind === "lesson") ? focus : null;
    addRow({
      id: "learn",
      step: "学",
      title: String(learnFocus?.title || focus?.title || "上一节课").replace(
        /^\s*学\s*[·・:：]\s*/,
        "",
      ),
      meta: loop.lessons
        ? `今天上了 ${loop.lessons} 节`
        : learnFocus?.kind === "lesson"
          ? "上次没讲完"
          : "碧琪替你挑的考点",
      done: (loop.lessons || 0) > 0,
      run: () => {
        if (focus?.payload?.practiceInChat) {
          void d?.askBiqi?.(
            `请围绕「${focus.title || "这个考点"}」出一道理解练习题，一次只出一题。`,
          );
        } else if (learnFocus && options.lesson?.openFocus) {
          options.lesson.openFocus(learnFocus);
        } else if (focus) {
          d?.startSet?.(focus.payload || {});
        } else {
          openGame("map");
        }
      },
    });

    const sg = loop.suggest;
    addRow({
      id: "real",
      step: "练 · 真题",
      title: sg
        ? sg.name === "未分类"
          ? sg.groupName || "刷真题"
          : sg.name || "刷真题"
        : "刷真题",
      meta: loop.realSets
        ? `做了 ${loop.realSets} 组 · 答对 ${loop.realCorrect || 0}`
        : sg?.reason === "lesson"
          ? "刚讲完的考点 · 8 题"
          : sg?.reason === "weak"
            ? `弱项${sg.acc != null ? ` · 正确率 ${sg.acc}%` : ""} · 8 题`
            : "真题题库",
      done: (loop.realSets || 0) > 0,
      run: (e) => {
        if (sg && options.practice) {
          options.practice.startPoint(sg.point, {
            nodeId: sg.nodeId || "",
            from: e.currentTarget as Element,
          });
        } else {
          openGame("practice");
        }
      },
    });

    addRow({
      id: "vocab",
      step: "背",
      title: "生词",
      meta: loop.words ? `背了 ${loop.words} 个` : "打开生词复习",
      done: (loop.words || 0) > 0,
      run: () => d?.go?.("vocab", { review: true }),
    });

    addRow({
      id: "notes",
      step: "背",
      title: "笔记回顾",
      meta: loop.notes ? `回顾了 ${loop.notes} 条` : "今天最多 10 条",
      done: (loop.notes || 0) > 0,
      run: () => d?.go?.("notes", { view: "review" }),
    });

    const huntIdle = !loop.huntDue && !((loop.huntWins || 0) > 0);
    addRow({
      id: "hunt",
      step: "讨伐",
      title: "到期的错题怪",
      meta: loop.huntDue
        ? `${loop.huntDue} 只到期`
        : loop.huntWins
          ? `打赢 ${loop.huntWins} 只`
          : "今天没有到期的",
      done: (loop.huntWins || 0) > 0 && !loop.huntDue,
      idle: huntIdle,
      run: () => openGame("hunt"),
    });

    if (loop.weekend) {
      addRow({
        id: "exam",
        step: "周末",
        title: "整套模考",
        meta: loop.examWeek ? "这周考过了" : "120 分钟 · 历年真题",
        done: Boolean(loop.examWeek),
        run: () => openGame("exam"),
      });
    }

    const next = rows.find((r) => r.dataset.done !== "true" && r.dataset.idle !== "1");
    if (next) {
      next.dataset.next = "1";
    }
  }

  async function startNode(
    node: StudyGameWorldNode,
    mode: string,
    from?: HTMLButtonElement | null,
  ): Promise<unknown> {
    const d = getDesk();
    if (from) {
      from.disabled = true;
    }
    try {
      const r = await call<{
        flow?: string;
        payload?: { k?: unknown; i?: unknown; source?: unknown; scope?: unknown };
      }>("node.start", { nodeId: node.id, mode });
      if (r?.flow === "lesson" && options.lesson?.open) {
        options.lesson.open({ k: r.payload?.k, i: r.payload?.i });
      } else if (r?.flow === "lesson") {
        d?.go?.("today");
      } else if (r?.flow === "drill") {
        const here = d?.pane?.()?.view;
        options.drill?.start({
          source: r.payload?.source,
          scope: r.payload?.scope,
          returnTo: here === "today" ? "today" : "gamemap",
          node: node.id,
        });
      } else if (r?.flow === "guard") {
        openGame("guard", { node, payload: r.payload });
      }
      return r;
    } catch (e: unknown) {
      toast(e instanceof Error ? e.message : "没打开");
      return undefined;
    } finally {
      if (from) {
        from.disabled = false;
      }
    }
  }

  async function planGo(
    go: HTMLButtonElement,
    sub: HTMLElement,
    title: HTMLElement,
    ctx: StudyGameCampContext,
    s: StudyGameState,
  ): Promise<void> {
    const d = getDesk();
    let world: StudyGameWorld | null = null;
    try {
      world = await call<StudyGameWorld>("world", { exam: s.boss?.exam || "pretco-b" });
    } catch {
      // World map may not be ready yet.
    }
    const next = pickNextWorldNode(world);
    if (!go.isConnected) {
      return;
    }
    if (next) {
      const mode = next.kind === "guard" ? "guard" : next.state === "fog" ? "learn" : "drill";
      title.textContent = "出发";
      sub.textContent = `${next.regionName || ""} · ${next.name}`;
      if (mode === "drill" && options.practice) {
        const sg = await call<{
          point?: string;
          reason?: string;
          name?: string;
          groupName?: string;
        }>("practice.suggest", { nodeId: next.id }).catch(() => null);
        if (!go.isConnected) {
          return;
        }
        if (sg?.point && sg.reason === "node") {
          go.dataset.mode = "real";
          sub.textContent = `练真题 · ${sg.name === "未分类" ? sg.groupName || "混练" : sg.name || "混练"}`;
          const point = sg.point;
          go.addEventListener("click", () =>
            options.practice?.startPoint(point, { nodeId: next.id, from: go }),
          );
          return;
        }
      }
      go.dataset.mode = mode;
      go.addEventListener("click", () => {
        void startNode(next, mode, go);
      });
      return;
    }
    const focus = ctx.local?.()?.today?.focus;
    sub.textContent =
      world?.status === "generating"
        ? "碧琪在规划路线 · 先做今天这一组"
        : focus?.title || "先做今天这一组";
    go.addEventListener("click", () => {
      if (
        focus &&
        (focus.kind === "learn" || focus.kind === "lesson") &&
        options.lesson?.openFocus
      ) {
        options.lesson.openFocus(focus);
      } else {
        d?.startSet?.(focus?.payload || {});
      }
    });
  }

  function askBox(ctx: StudyGameCampContext): HTMLDivElement {
    const d = getDesk();
    const ask = makeEl("form", "pkg-ask");
    const input = makeEl("input");
    input.placeholder = "问碧琪，或者说「出 3 道阅读题」";
    input.setAttribute("aria-label", "问碧琪");
    const send = makeEl("button", "pkg-ask__send");
    send.type = "submit";
    send.disabled = true;
    send.setAttribute("aria-label", "发送");
    send.append(d?.icon?.("arrow-up", { size: "sm" }) || "↑");
    const err = makeEl("p", "pkg-ask__err");
    err.setAttribute("role", "alert");
    err.hidden = true;
    ask.append(input, send);
    input.addEventListener("input", () => {
      send.disabled = !input.value.trim();
      err.hidden = true;
    });
    ask.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!input.value.trim() || ask.classList.contains("sending")) {
        return;
      }
      ask.classList.add("sending");
      send.disabled = true;
      void (async () => {
        try {
          const text = options.handbook?.withRefs?.(input.value, ask) ?? input.value;
          await d?.askBiqi?.(text);
          input.value = "";
        } catch (error: unknown) {
          const msg = error instanceof Error ? error.message : "连接断了";
          err.textContent = `没发出去：${msg}。文字还在，再按一次发送。`;
          err.hidden = false;
        } finally {
          ask.classList.remove("sending");
          send.disabled = !input.value.trim();
        }
      })();
    });
    const wrap = makeEl("div", "pkg-askwrap");
    wrap.append(ask, err);
    const local = ctx.local?.();
    if (local?.focusAsk) {
      local.focusAsk = false;
      setTimeout(() => input.focus(), 60);
    }
    return wrap;
  }

  async function mountCamp(
    host: HTMLElement,
    ctx: StudyGameCampContext = {},
  ): Promise<StudyGameCampHandle | void> {
    host.classList.add("pkg-camp");
    host.setAttribute("aria-busy", "true");
    const builtin = ctx.pane?.builtin;
    const fallback = () => {
      host.classList.remove("pkg-camp");
      host.replaceChildren();
      host.removeAttribute("aria-busy");
      builtin?.mountToday?.(host);
    };
    let s: StudyGameState;
    try {
      [s] = await Promise.all([refresh(), forms(), manifest(), campPlace()]);
    } catch {
      if (host.isConnected) {
        fallback();
      }
      return;
    }
    if (!host.isConnected) {
      return;
    }
    host.replaceChildren();
    host.setAttribute("aria-busy", "false");
    const local = ctx.local?.() || {};
    const tab = local.campTab === "journal" ? "journal" : "camp";
    host.dataset.tab = tab;

    const campCleanups: Array<() => void> = [];
    const top = makeEl("header", "pkg-camp__top");
    const hudHandle = hud(top);
    campCleanups.push(() => hudHandle.stop());

    const seg = makeEl("div", "pkg-seg");
    seg.setAttribute("role", "tablist");
    seg.setAttribute("aria-label", "营地分区");
    const tabBtn = (id: string, label: string) => {
      const b = makeEl("button", "", label);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(id === tab));
      b.addEventListener("click", () => {
        if (host.dataset.tab === id) {
          return;
        }
        local.campTab = id;
        if (ctx.go) {
          ctx.go("today");
        } else {
          getDesk()?.refresh?.();
        }
      });
      seg.append(b);
      return b;
    };
    tabBtn("camp", "营地");
    tabBtn("journal", "手账");
    top.append(seg);
    host.append(top);

    const body = makeEl("div", "pkg-camp__body");
    host.append(body);
    if (tab === "journal") {
      body.classList.add("pkg-journal");
      const sheet = makeEl("div", "pkg-journal__page");
      body.append(sheet);
      builtin?.mountToday?.(sheet);
      return {
        unmount() {
          for (const fn of campCleanups.splice(0)) {
            fn();
          }
        },
      };
    }

    const form = equippedForm();
    const v2 = s.form?.v2note;
    if (v2) {
      const conv = (v2.converted || []).map(
        ([a, b]) => `${formOf(a)?.name || a} → ${formOf(b)?.name || b}`,
      );
      const back = [
        v2.refund?.stars ? `${formatGameNumber(v2.refund.stars)} 星星` : "",
        v2.refund?.seals ? `${v2.refund.seals} 金印` : "",
      ]
        .filter(Boolean)
        .join("、");
      toast(
        `碧琪形态换新了。${conv.length ? `你的旧形态换成了：${conv.join("，")}。` : ""}${back ? `没有对应新形态的已按原价退还 ${back}。` : ""}`,
      );
      void call("forms.v2seen").catch(() => undefined);
    }
    const v3 = s.form?.v3note;
    if (v3?.returned?.length) {
      toast(
        `${v3.returned.map((id) => formOf(id)?.name || id).join("、")}按新画风回来了，已经放回你的衣橱。`,
      );
      void call("forms.v2seen").catch(() => undefined);
    }
    if (form?.palette) {
      host.style.setProperty("--pkg-a", form.palette[0] || "");
      host.style.setProperty("--pkg-b", form.palette[1] || "");
      host.style.setProperty("--pkg-c", form.palette[2] || "");
      const goColor = computeGoInk(form.palette);
      if (goColor) {
        host.style.setProperty("--pkg-go", goColor);
      } else {
        host.style.removeProperty("--pkg-go");
      }
    }

    const hour = options.beijingHour ? options.beijingHour() : getBeijingHour();
    const night = hour >= 18 || hour < 5;

    const stage = makeEl("section", "pkg-stage");
    stage.dataset.time = night ? "night" : "day";
    stage.setAttribute("aria-label", "营地");
    const sky = makeEl("div", "pkg-stage__sky");
    const bgArt = art(night ? "camp/night" : "camp/day");
    if (bgArt) {
      sky.style.backgroundImage = `url("${bgArt}")`;
      sky.classList.add("has-art");
    }
    const layers = makeEl("div", "pkg-stage__layers");
    layers.innerHTML = renderPaperHillsSvg(night);
    const glowEl = makeEl("div", "pkg-stage__glow");
    const figure = makeEl("figure", "pkg-stage__figure");
    const img = makeEl("img", "pkg-stage__biqi");
    img.alt = form?.name || "碧琪";
    img.decoding = "async";
    img.src = portrait(form?.id || "daily");
    const shadow = makeEl("i", "pkg-stage__shadow");
    figure.append(shadow, img);
    const plinth = makeEl("div", "pkg-stage__plinth");
    const copy = makeEl("div", "pkg-stage__copy");
    const hello = s.quiet
      ? "考前，稳住。"
      : hour < 5
        ? "夜深了。"
        : hour < 12
          ? "早上好。"
          : hour < 18
            ? "下午好。"
            : "晚上好。";
    const head = makeEl("div", "pkg-stage__head");
    head.append(
      makeEl("small", "pkg-kicker", `CAMP · ${s.season?.name ? `${s.season.name}季` : "营地"}`),
      makeEl("h2", "pkg-hello", hello),
    );
    const line = makeEl("p", "pkg-line", "…");
    head.append(line);
    void call<{ text?: string }>("line", { event: "camp", context: { hour, quiet: s.quiet } })
      .then((r) => {
        if (r?.text) {
          line.textContent = r.text;
        }
      })
      .catch(() => {
        line.textContent = "先做一小组，我陪你。";
      });

    const go = makeEl("button", "pkg-go");
    go.type = "button";
    const goText = makeEl("span", "pkg-go__text");
    const goKick = makeEl("small", "", "NEXT");
    const goTitle = makeEl("b", "", "出发");
    const goSub = makeEl("em", "", "正在找路线上的下一站…");
    goText.append(goKick, goTitle, goSub);
    go.append(goText, makeEl("i", "pkg-go__rule"));
    copy.append(go);

    const FS = getFormStage();
    const still = getFx()?.settings().biqi === false || Boolean(ctx.motion?.reduced);
    const place = cache.campPlace;
    const liveForm = Boolean(form && FS?.has(form.id) && place && bgArt);
    if (liveForm && form && FS && bgArt) {
      stage.classList.add("is-live", "is-camp");
      const slot = (cache.manifest || {})[night ? "camp/night" : "camp/day"] || {};
      const live = makeEl("div", "pkg-stage__live");
      stage.append(live, makeEl("i", "pkg-stage__scrim"), head, copy);
      activeFormStages.get(host)?.destroy();
      const ctl = FS.mount(live, form.id, {
        mode: "camp",
        still,
        night,
        place,
        background: bgArt,
        scene: { w: slot.w || 1536, h: slot.h || 1024 },
      });
      activeFormStages.set(host, ctl);
      campCleanups.push(() => {
        ctl.destroy();
        activeFormStages.delete(host);
      });
    } else {
      stage.append(sky, layers, glowEl, plinth, figure, head, copy);
      const amb = ambient(stage, form, { still });
      glowEl.after(amb);
    }

    if (form) {
      const tag = makeEl("div", "pkg-stage__tag");
      tag.append(
        makeEl("small", "", form.series === "mode" ? "MODE FORM" : `${form.rarity || ""} FORM`),
        makeEl("b", "", form.name),
        bonusText(form.bonus?.text),
      );
      stage.append(tag);
    }
    const left = makeEl("div", "pkg-left");
    left.append(stage);
    body.append(left);
    if (!liveForm) {
      campCleanups.push(parallax(stage, [layers, figure, glowEl]));
    }
    if (still) {
      stage.dataset.still = "1";
    }

    const side = makeEl("div", "pkg-side");
    body.append(side);
    side.append(bossBanner(s.boss));
    if (s.targets?.list?.length) {
      side.append(targetsBar(s));
    }
    const quests = makeEl("section", "pkg-quests");
    quests.setAttribute("aria-label", "今日委托");
    side.append(quests);
    paintQuests(quests, s);
    const today = makeEl("section", "pkg-today");
    today.setAttribute("aria-label", "今日");
    side.append(today);

    const entries = makeEl("nav", "pkg-entries");
    entries.setAttribute("aria-label", "去哪儿");
    for (const [id, zh, en, sub] of HUD_ENTRIES) {
      const b = makeEl("button", "pkg-entry");
      b.type = "button";
      b.dataset.entry = id;
      const badge =
        id === "hunt" && s.monsters?.due
          ? `${s.monsters.due} 只到期`
          : id === "shop" && s.season?.limitedSkus?.length && !s.quiet
            ? `${s.season.name || ""}限定`
            : "";
      b.append(
        makeEl("small", "", en),
        makeEl("b", "", zh),
        badge
          ? makeEl("em", "pkg-entry__sub is-hot", badge)
          : makeEl("span", "pkg-entry__sub", sub),
      );
      if (badge) {
        b.dataset.hot = "1";
      }
      if (id === "map") {
        const cv = options.loadout?.current?.("cover");
        const book = makeEl("i", "pkg-entry__book");
        if (cv?.css) {
          book.style.background = cv.css;
          if (cv.name) {
            book.dataset.cover = cv.name;
          }
        }
        book.append(makeEl("i", "pkg-entry__spine"), makeEl("i", "pkg-entry__label"));
        b.append(book);
      }
      b.style.setProperty("--e", String(entries.children.length));
      b.addEventListener("click", () => openGame(id));
      entries.append(b);
    }
    left.append(entries);
    copy.append(askBox(ctx));

    void loadToday(today, ctx, s).catch(() => undefined);
    void planGo(go, goSub, goTitle, ctx, s).catch(() => {
      goSub.textContent = "先做今天这一组";
    });
    host.querySelectorAll<HTMLElement>(".pkg-rv").forEach((n, i) => {
      n.style.setProperty("--i", String(i));
    });
    void pending();

    return {
      unmount() {
        for (const fn of campCleanups.splice(0)) {
          fn();
        }
      },
    };
  }

  function register(): boolean {
    const d = getDesk();
    if (!d?.registerView) {
      return false;
    }
    d.registerView("today", { title: "营地", mount: (host, ctx) => mountCamp(host, ctx) });
    return true;
  }

  if (options.attachWindowListeners !== false) {
    if (doc) {
      const onVis = () => {
        if (!doc.hidden && doc.getElementById("pinkie-study-desk")) {
          void pending();
        }
      };
      doc.addEventListener("visibilitychange", onVis);
      cleanups.push(() => doc.removeEventListener("visibilitychange", onVis));
    }
    if (winRef) {
      const onDeskChanged = () => {
        void refresh().catch(() => undefined);
      };
      winRef.addEventListener("pinkie:desk-changed", onDeskChanged);
      cleanups.push(() => winRef.removeEventListener("pinkie:desk-changed", onDeskChanged));
    }
  }

  function destroy(): void {
    if (ackTimer) {
      clearTimeout(ackTimer);
      ackTimer = null;
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    for (const fn of cleanups.splice(0)) {
      fn();
    }
    listeners.clear();
  }

  return {
    backTarget,
    backLabel,
    goBack,
    avatarArt,
    markSeen: (ids?: readonly string[]) => {
      for (const id of ids || []) {
        seen.add(id);
      }
      rememberSeen();
    },
    call,
    state,
    refresh,
    forms,
    formOf,
    equippedForm,
    manifest,
    campPlace,
    art,
    portrait,
    ultArt,
    iconArt,
    fxForm,
    ambient,
    bonusText,
    play,
    pending,
    hud,
    glyph,
    open: openGame,
    startNode,
    toast,
    plain: plainAwardText,
    on: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    get cache() {
      return cache;
    },
    rewardText: formatRewardText,
    fmt: formatGameNumber,
    mountCamp,
    register,
    destroy,
  };
}
