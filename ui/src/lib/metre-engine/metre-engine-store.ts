/**
 * K6 metre-engine (1/3: shared state). Native port of the state half of
 * super-pinkie `ui/injections/laolao-metre-engine.js`: the engine catalog, the
 * session's engine choice (`pref`), the saved players, and the gateway calls
 * that change them. The engine menu (this PR) and the engine stage / changes
 * drawer (later PRs) all read this one store, as the injection's single
 * `state` object did.
 *
 * Every gateway call goes through `rpc`, which the boot resolves from
 * `window.__laolaoSidebar.gwRequest` at call time. Texts and timeouts are the
 * injection's, unchanged.
 */

export type Rpc = (
  method: string,
  params?: Record<string, unknown>,
  timeout?: number,
) => Promise<unknown>;

export type EngineReasoningOption = { id: string; label?: string };
export type EngineModelReasoning = {
  id: string;
  label?: string;
  defaultValue?: string;
  options: EngineReasoningOption[];
};
export type EngineModel = {
  slug: string;
  name?: string;
  isDefault?: boolean;
  out?: boolean;
  reasoning?: EngineModelReasoning;
};
export type EngineQuotaWindow = {
  id: string;
  label: string;
  scope?: string;
  usedPercent: number;
  remainingPercent: number;
  resetAt?: string | number | null;
};
export type EngineGuide = {
  link?: string;
  install?: string;
  login?: string;
  managedInstall?: boolean;
  managedSignin?: boolean;
};
export type EngineRow = {
  id: string;
  name?: string;
  state?: string;
  text?: string;
  enabled?: boolean;
  installed?: boolean;
  signedIn?: boolean;
  plan?: string;
  version?: string;
  quota?: { state?: string; text?: string; resetAt?: string | number };
  quotaWindows?: EngineQuotaWindow[];
  quotaCheckedAt?: string | null;
  quotaUnavailable?: { reason?: string; message?: string } | null;
  models?: EngineModel[];
  guide?: EngineGuide;
  setup?: { canInstall?: boolean; canAuthenticate?: boolean };
  account?: boolean;
  registry?: boolean;
};
export type EngineLevel = { id: string; name: string; hint?: string };
export type EngineCatalog = {
  engines?: EngineRow[];
  levels?: EngineLevel[];
  enabled?: boolean;
  running?: boolean;
  error?: string;
  /** "live" once the engine service answered (not a cached / fallback list). */
  source?: string;
  accountEngines?: Array<{ id: string; name: string }>;
};
export type EnginePref = {
  engine?: string;
  model?: string;
  modelOptions?: Record<string, string | boolean> | null;
  level?: string;
  folder?: string;
  threadId?: string;
  /** 「先出方案」 is on. */
  plan?: boolean;
  /** Work Metre handed to an engine (pinkie_engine_task) and the Metre session that sent it. */
  task?: boolean | string;
  parentKey?: string;
};
export type EngineView = {
  pref?: EnginePref;
  summary?: {
    status?: string;
    thread?: { modelOptions?: Record<string, string | boolean> };
  };
  handoff?: {
    synced?: number;
    engine?: string;
    engineName?: string;
  };
  error?: string;
};
// The stage (2/3) reads the full summary shape from metre-engine-text.ts.
export type EnginePlayer = {
  id: string;
  name: string;
  engine: string;
  model?: string;
  level: string;
  role?: string;
};
export type EngineCast = {
  players?: EnginePlayer[];
  roles?: Array<{ id: string; name: string }>;
  saved?: { name: string };
};

/** Short names of the four autonomy levels (toasts, player notes). */
export const LEVEL_SHORT: Record<string, string> = {
  "full-access": "全放手",
  auto: "自己判断",
  "auto-accept-edits": "改文件不问",
  "approval-required": "每步都问",
};
/** Chinese labels for external-engine reasoning / thinking level IDs. */
export const REASONING_ZH: Record<string, string> = {
  off: "关闭",
  none: "关闭",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最高",
  ultra: "深度",
  ultrathink: "深度",
};
export function reasoningLabel(id: unknown, fallback?: string): string {
  const key = String(id || "")
    .trim()
    .toLowerCase();
  return REASONING_ZH[key] || fallback || String(id || "");
}
/** The engines the engine service supports, in engines-bridge.mjs ENGINES order. */
export const ENGINE_NAMES: Record<string, string> = {
  metre: "Metre",
  claudeAgent: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  cursor: "Cursor",
  opencode: "OpenCode",
  grok: "Grok Build",
  kiro: "Kiro",
  pi: "Pi",
  fx: "fx",
  muse: "Muse Code",
};
export const ENGINE_ORDER = Object.keys(ENGINE_NAMES).filter((id) => id !== "metre");

const PLAN_ZH_EXACT: Record<string, string> = {
  "chatgpt plus subscription": "ChatGPT Plus 订阅",
  "chatgpt pro subscription": "ChatGPT Pro 订阅",
  "chatgpt team subscription": "ChatGPT Team 订阅",
  "chatgpt business subscription": "ChatGPT Business 订阅",
  "claude pro": "Claude Pro",
  "claude max": "Claude Max",
  "claude team": "Claude Team",
  "cursor pro": "Cursor Pro",
  "cursor business": "Cursor Business",
  "custom api endpoint": "自定义接口",
  "api key": "API 密钥",
};
/** Plan names in Chinese (user 11-30); unknown names stay as the vendor wrote them. */
export function planZh(text: unknown): string {
  const raw = String(text || "");
  const exact = PLAN_ZH_EXACT[raw.trim().toLowerCase()];
  return (
    exact ||
    raw
      .replace(/\bSubscription\b/i, "订阅")
      .replace(/\bCustom API endpoint\b/i, "自定义接口")
      .replace(/\bAPI [Kk]ey\b/, "API 密钥")
  );
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const esc = (text: unknown): string =>
  String(text ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);

const pad = (n: number) => String(n).padStart(2, "0");
/** 「今天 09:05」 / 「12 月 8 日 09:05」; empty for a missing or bad time. */
export function when(at: unknown, now: Date = new Date()): string {
  const d = at ? new Date(at as string | number) : null;
  if (!d || Number.isNaN(d.getTime())) {
    return "";
  }
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === now.toDateString()
    ? `今天 ${clock}`
    : `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${clock}`;
}

/** Opened, installed and signed in (quota may still be out). */
export const setUp = (row: EngineRow | null | undefined): boolean =>
  Boolean(
    row && (row.state ? row.state === "ready" : row.enabled && row.installed && row.signedIn),
  );
/** Set up and with quota left. */
export const ready = (row: EngineRow | null | undefined): boolean =>
  setUp(row) && row?.quota?.state !== "out";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface EngineStoreDeps {
  rpc: Rpc;
  toast: (text: string) => void;
  /** The Metre session in the address bar (`agent:metre:*`), or "". */
  sessionKey: () => string;
  /** `Pinkie.metreEngineUpstream.modelLabel`, resolved at call time. */
  modelLabel?: (slug: string) => string | undefined;
  /** Label for the built-in self engine ("Metre" or "碧琪"). */
  selfName?: () => string;
  now?: () => number;
}

export interface EngineStore {
  key: string;
  view: EngineView | null;
  catalog: EngineCatalog | null;
  catalogAt: number;
  cast: EngineCast | null;
  enabling: boolean;
  readonly rpc: Rpc;
  toast(text: string): void;
  sessionKey(): string;
  loadCatalog(force?: boolean): Promise<EngineCatalog>;
  /** Merges a gateway result into the catalog (account / registry / turnOn replies). */
  mergeCatalog(patch: unknown): void;
  engineRow(id: string | undefined): EngineRow | null;
  nameOf(id: string | undefined): string;
  modelLabel(slug: string | undefined): string;
  modelName(engine: string, slug: string | undefined): string;
  reasoningFor(engine: string | undefined, slug: string | undefined): EngineModelReasoning | null;
  currentReasoningValue(engine?: string, slug?: string): string;
  pref(): EnginePref;
  engineNote(row: EngineRow | null): string;
  /** Re-reads the session view (the engine choice). A polling refresh paints
   * after its catalog has arrived, so it suppresses the intermediate notice. */
  loadView(options?: { notify?: boolean }): Promise<void>;
  choose(patch: EnginePref): Promise<void>;
  enableEngines(): Promise<void>;
  /** Called after anything that changes what is drawn. */
  onChange(listener: (reason: "view" | "catalog" | "enabling" | "engine") => void): () => void;
}

export function createEngineStore(deps: EngineStoreDeps): EngineStore {
  const now = deps.now ?? Date.now;
  const listeners = new Set<(reason: "view" | "catalog" | "enabling" | "engine") => void>();
  const emit = (reason: "view" | "catalog" | "enabling" | "engine") => {
    for (const listener of listeners) {
      listener(reason);
    }
  };

  let sessionGeneration = 0;
  function sessionGuard(key: string) {
    const generation = sessionGeneration;
    return () =>
      generation === sessionGeneration &&
      deps.sessionKey() === key &&
      (!store.key || store.key === key);
  }

  const store: EngineStore = {
    key: "",
    view: null,
    catalog: null,
    catalogAt: 0,
    cast: null,
    enabling: false,
    rpc: deps.rpc,
    toast: deps.toast,
    sessionKey: deps.sessionKey,

    async loadCatalog(force = false) {
      if (!force && store.catalog && now() - store.catalogAt < 15000) {
        return store.catalog;
      }
      try {
        store.catalog = (await deps.rpc(
          "pinkie.engines.catalog",
          { refresh: force },
          force ? 30000 : 15000,
        )) as EngineCatalog;
        store.catalogAt = now();
      } catch (error) {
        store.catalog = store.catalog || { engines: [], levels: [], error: errorText(error) };
      }
      return store.catalog;
    },

    mergeCatalog(patch) {
      store.catalog = { ...store.catalog, ...(patch as EngineCatalog) };
      store.catalogAt = now();
    },

    engineRow(id) {
      return (store.catalog?.engines || []).find((row) => row.id === id) || null;
    },

    // Added accounts (「Claude Code · 工作号」) use the name the engine service reports.
    nameOf(id) {
      return store.engineRow(id)?.name || ENGINE_NAMES[id ?? ""] || String(id || "");
    },

    modelLabel(slug) {
      return deps.modelLabel?.(String(slug || "")) || String(slug || "");
    },

    modelName(engine, slug) {
      const name = (store.engineRow(engine)?.models || []).find((m) => m.slug === slug)?.name;
      return name && name !== slug ? name : store.modelLabel(slug);
    },

    reasoningFor(engine, slug) {
      if (!engine || !slug) {
        return null;
      }
      const model = (store.engineRow(engine)?.models || []).find((m) => m.slug === slug);
      return model?.reasoning?.options?.length ? model.reasoning : null;
    },

    currentReasoningValue(engine = store.pref().engine, slug = store.pref().model) {
      const reasoning = store.reasoningFor(engine, slug);
      if (!reasoning) {
        return "";
      }
      const prefVal = store.pref().modelOptions?.[reasoning.id];
      if (typeof prefVal === "string" && reasoning.options.some((o) => o.id === prefVal)) {
        return prefVal;
      }
      const threadVal = store.view?.summary?.thread?.modelOptions?.[reasoning.id];
      if (typeof threadVal === "string" && reasoning.options.some((o) => o.id === threadVal)) {
        return threadVal;
      }
      return reasoning.defaultValue || reasoning.options[0]?.id || "";
    },

    pref() {
      return store.view?.pref || { engine: "metre" };
    },

    engineNote(row) {
      if (!store.catalog?.enabled && !store.catalog?.running) {
        return "外部引擎没打开";
      }
      if (!row) {
        return "还没打开";
      }
      if (row.state && row.state !== "ready") {
        return row.text || "还要设置一下";
      }
      if (row.quota?.state === "out") {
        return "额度用完了" + (row.quota.resetAt ? ` · ${when(row.quota.resetAt)} 恢复` : "");
      }
      const parts = [
        row.plan ? planZh(row.plan) : "",
        row.quota?.text,
        row.version ? "v" + row.version : "",
        row.text,
      ].filter(Boolean);
      return parts.join(" · ") || "可以用";
    },

    async loadView({ notify = true } = {}) {
      const key = deps.sessionKey();
      if (key !== store.key) {
        sessionGeneration += 1;
        store.key = key;
        store.view = null;
      }
      if (!key) {
        if (notify) {
          emit("view");
        }
        return;
      }
      const current = sessionGuard(key);
      try {
        const view = (await deps.rpc(
          "pinkie.engines.session",
          { sessionKey: key },
          15000,
        )) as EngineView;
        if (current()) {
          store.view = view;
        }
      } catch (error) {
        if (current() && store.view) {
          store.view.error = errorText(error);
        }
      }
      if (current() && notify) {
        emit("view");
      }
    },

    async choose(patch) {
      const key = store.key || deps.sessionKey();
      if (!key) {
        return;
      }
      const current = sessionGuard(key);
      try {
        const view = (await deps.rpc(
          "pinkie.engines.choose",
          { sessionKey: key, ...patch },
          30000,
        )) as EngineView;
        if (!current()) {
          return;
        }
        store.view = view;
        if (patch.engine && patch.engine !== "metre") {
          deps.toast(`这个会话交给 ${store.nameOf(patch.engine)}`);
        }
        if (patch.engine === "metre") {
          const self = deps.selfName?.() || "Metre";
          const synced = Number(view?.handoff?.synced) || 0;
          deps.toast(
            synced > 0
              ? `已切回${self}，带入 ${synced} 条对话继续`
              : self === "Metre"
                ? "回到 Metre 自己来做"
                : `已切回${self}继续这个会话`,
          );
        }
        if (patch.level) {
          deps.toast("放手程度：" + (LEVEL_SHORT[patch.level] || patch.level));
        }
        if (patch.modelOptions && Object.keys(patch.modelOptions).length) {
          const val = Object.values(patch.modelOptions)[0];
          if (typeof val === "string") {
            deps.toast("思考等级：" + reasoningLabel(val));
          }
        }
      } catch (error) {
        if (!current()) {
          return;
        }
        deps.toast(errorText(error));
      }
      emit("view");
      if (patch.engine) {
        emit("engine");
      }
    },

    async enableEngines() {
      if (store.enabling) {
        return;
      }
      store.enabling = true;
      emit("enabling");
      try {
        await deps.rpc("pinkie.engines.enable", { on: true }, 20 * 60_000);
        await store.loadCatalog(true);
        deps.toast("外部引擎已经打开");
      } catch (error) {
        deps.toast("没能打开外部引擎：" + errorText(error));
      } finally {
        store.enabling = false;
        emit("enabling");
        void store.loadView();
      }
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}
