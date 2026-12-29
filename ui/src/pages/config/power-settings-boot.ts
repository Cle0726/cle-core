// Native boot for 进阶调节, ported from super-pinkie's ui/injections/laolao-power-settings.js
// (K6 settings family). The 轻量模式 switch and the everyday rows are up front,
// the rest folds under 「更多设置」. The level / group / row descriptions and the summary
// helpers live in ./power-settings-model.ts; this module only owns the DOM wiring.
// Reads and writes only through window.PinkieTuning, the existing motion switch
// (window.__pinkieMotion), the 轻量模式 switch (window.Pinkie.lite) and the
// 小碧琪 氛围 preference, so nothing here can disagree with another switch.
// Nothing looks at the hardware.
//
// Coexistence with the legacy injection (cle-core#540 / #552):
// - `__pinkiePowerNative` is defined synchronously so a guarded legacy script steps aside.
// - If an unguarded legacy script already published `__pinkiePower`, this install stays inert.

import { putPageIcon } from "../../lib/icons-page-tools.ts";
import {
  customLine,
  POWER_BASIC_GROUP,
  POWER_GROUPS,
  POWER_LEVELS,
  powerSummary,
  type PowerGroup,
  type PowerLevel,
  type PowerLevelId,
  type PowerSummary,
} from "./power-settings-model.ts";

const NATIVE_FLAG = "__pinkiePowerNative";
const POWER_KEY = "__pinkiePower";
const MOTION_KEY = "__pinkieMotion";
const BUDDY_KEY = "__pinkieBuddy";

const BUDDY_PREF_KEY = "pinkie-buddy-prefs-v1";
const RAIL_POLL_MS = 1500;
const SAY_MS = 2400;

// 绝对路径：在 /settings/… 这类地址下 ./ 会找错地方（404）
const art = (name: string): string => `/laolao-pinkie-${name}.png`;
// 页头头像：唠嗑模式的小图标（碧琪和两只气球），模式菜单用的就是它。
const AVATAR = "/laolao-mode-chat-sm.png";

export interface PinkieTuningLike {
  level: string;
  auto?: boolean;
  easing?: Record<string, unknown> | null;
  overrides: Record<string, unknown>;
  DEFAULTS: Record<string, unknown>;
  OPTIONS: Record<string, readonly unknown[]>;
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  setLevel(id: PowerLevelId): void;
  setAuto(on: boolean): void;
  reset(): void;
}

export interface PinkieMotionSwitchLike {
  reduce?: boolean;
  set?: (reduce: boolean) => void;
}

export interface PinkieBuddyPrefsLike {
  ambient?: unknown;
  [key: string]: unknown;
}

export interface PinkieBuddyLike {
  prefs?: PinkieBuddyPrefsLike | null;
  ambient?: { sync?: () => void } | null;
}

export interface PinkieLiteSwitchLike {
  readonly on: boolean;
  set: (on: boolean) => void;
}

export interface DomWatchPollLike {
  poll?: (callback: () => void, intervalMs: number) => unknown;
}

export interface PinkiePowerApi {
  open(): void;
  close(): void;
  summary(): PowerSummary;
  readonly isOpen: boolean;
  readonly GROUPS: readonly PowerGroup[];
  readonly LEVELS: readonly PowerLevel[];
}

export interface PowerSettingsBootRoot {
  document?: Document;
  localStorage?: Storage;
  PinkieTuning?: PinkieTuningLike | null;
  Pinkie?: { domWatch?: DomWatchPollLike | null; lite?: PinkieLiteSwitchLike | null } | null;
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
  dispatchEvent(event: Event): boolean;
  [NATIVE_FLAG]?: boolean;
  [POWER_KEY]?: PinkiePowerApi;
  [MOTION_KEY]?: PinkieMotionSwitchLike | null;
  [BUDDY_KEY]?: PinkieBuddyLike | null;
}

export interface PowerSettingsBootHandle {
  readonly api: PinkiePowerApi | null;
  dispose(): void;
}

interface PollStopLike {
  stop?: () => void;
  cancel?: () => void;
  dispose?: () => void;
}

type SegmentEntry<V> = readonly [value: V, label: string];
type SegmentPair<V> = readonly [value: V, node: HTMLButtonElement];

const TUNING_EVENTS = [
  "pinkie:tuning-change",
  "pinkie:motion-change",
  "pinkie:ease-change",
  "pinkie:lite-change",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cancelPoll(handle: unknown): void {
  if (typeof handle === "function") {
    (handle as () => void)();
    return;
  }
  if (typeof handle === "number") {
    clearInterval(handle);
    return;
  }
  if (handle && typeof handle === "object") {
    const like = handle as PollStopLike;
    const stop = like.stop ?? like.cancel ?? like.dispose;
    if (typeof stop === "function") {
      stop.call(handle);
    }
  }
}

function activate(root: PowerSettingsBootRoot, doc: Document): PowerSettingsBootHandle | null {
  if (root[POWER_KEY] !== undefined) {
    // An unguarded legacy laolao-power-settings.js already owns the dialog.
    return null;
  }

  const T = (): PinkieTuningLike | null => root.PinkieTuning ?? null;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    parent: HTMLElement | null,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    if (parent) {
      parent.append(node);
    }
    return node;
  };

  const raf = (callback: () => void): void => {
    if (typeof root.requestAnimationFrame === "function") {
      root.requestAnimationFrame(() => callback());
    } else {
      setTimeout(callback, 0);
    }
  };

  const readBuddyPrefs = (): PinkieBuddyPrefsLike => {
    try {
      const parsed: unknown = JSON.parse(root.localStorage?.getItem(BUDDY_PREF_KEY) || "{}");
      return { ambient: true, ...(isRecord(parsed) ? parsed : {}) };
    } catch {
      return { ambient: true };
    }
  };

  const setAmbient = (on: boolean): void => {
    const buddy = root[BUDDY_KEY];
    const live = buddy?.prefs;
    if (live) {
      live.ambient = on;
    }
    const next = { ...readBuddyPrefs(), ...live, ambient: on };
    try {
      root.localStorage?.setItem(BUDDY_PREF_KEY, JSON.stringify(next));
    } catch {
      // Storage can be unavailable (private mode / quota); the live prefs still apply.
    }
    buddy?.ambient?.sync?.();
  };

  const ambientOn = (): boolean => {
    const live = root[BUDDY_KEY]?.prefs;
    return live ? live.ambient !== false : readBuddyPrefs().ambient !== false;
  };

  let disposed = false;
  let sheetRoot: HTMLDivElement | null = null;
  let dialog: HTMLElement | null = null;
  let lastFocus: Element | null = null;
  let listening = false;
  let sayTimer: ReturnType<typeof setTimeout> | undefined;
  let pollHandle: unknown;
  const refs: {
    levels: Map<PowerLevelId, HTMLButtonElement>;
    rows: Array<(tuning: PinkieTuningLike) => void>;
    status: HTMLParagraphElement | null;
    custom: HTMLParagraphElement | null;
    levelNote: HTMLParagraphElement | null;
  } = { levels: new Map(), rows: [], status: null, custom: null, levelNote: null };

  const lite = (): PinkieLiteSwitchLike | null => root.Pinkie?.lite ?? null;
  const liteOn = (): boolean => Boolean(lite()?.on);

  function segment<V>(
    parent: HTMLElement,
    entries: ReadonlyArray<SegmentEntry<V>>,
    onPick: (value: V) => void,
  ): Array<SegmentPair<V>> {
    const group = el("div", "pinkie-power__seg", parent);
    group.setAttribute("role", "radiogroup");
    return entries.map(([value, label]) => {
      const b = el("button", "pinkie-power__opt", group);
      b.type = "button";
      b.setAttribute("role", "radio");
      el("span", "pinkie-power__opt-label", b, label);
      b.addEventListener("click", () => onPick(value));
      return [value, b] as const;
    });
  }

  function press<V>(pairs: ReadonlyArray<SegmentPair<V>>, current: V): void {
    for (const [value, node] of pairs) {
      const on = value === current;
      node.classList.toggle("is-on", on);
      node.setAttribute("aria-checked", String(on));
    }
  }

  function buildLite(parent: HTMLElement): void {
    if (!lite()) {
      return;
    }
    const box = el("div", "pinkie-power__lite", parent);
    const copy = el("div", "pinkie-power__row-copy", box);
    el("span", "pinkie-power__row-title", copy, "轻量模式").id = "pinkie-power-lite-title";
    el(
      "span",
      "pinkie-power__row-hint",
      copy,
      "电脑卡时打开：关掉壁纸、毛玻璃、装饰和动效，像普通编程软件。思考动画照常。",
    );
    const toggle = el("button", "pinkie-power__switch", box);
    toggle.type = "button";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-labelledby", "pinkie-power-lite-title");
    toggle.addEventListener("click", () => {
      const next = !liteOn();
      lite()?.set(next);
      say(next ? "轻量模式已打开" : "轻量模式已关掉");
      sync();
    });
    refs.rows.push(() => {
      toggle.setAttribute("aria-checked", String(liteOn()));
    });
  }

  function buildCard(group: PowerGroup, parent: HTMLElement, tuning: PinkieTuningLike): void {
    const card = el("section", `pinkie-power__card pinkie-power__card--${group.id}`, parent);
    const head = el("header", "pinkie-power__card-head", card);
    const icon = el("span", "pinkie-power__card-icon", head);
    putPageIcon(icon, group.id);
    icon.setAttribute("aria-hidden", "true");
    el("h3", "pinkie-power__card-title", head, group.title);
    for (const spec of group.rows) {
      const row = el("div", "pinkie-power__row", card);
      if (spec.kind === "key") {
        row.dataset.key = spec.key;
      }
      const copy = el("div", "pinkie-power__row-copy", row);
      const titleLine = el("span", "pinkie-power__row-title", copy, spec.title);
      const dot = el("span", "pinkie-power__changed", titleLine, "已改");
      const hint = el("span", "pinkie-power__row-hint", copy, spec.hint);
      const control = el("div", "pinkie-power__row-control", row);
      switch (spec.kind) {
        case "auto": {
          const pairs = segment<boolean>(
            control,
            [
              [true, "开"],
              [false, "关"],
            ],
            (value) => {
              T()?.setAuto(value);
              say(value ? "卡顿时会自动降低画质" : "不再自动调整");
              sync();
            },
          );
          const live = el("span", "pinkie-power__row-hint pinkie-power__auto-live", copy, "");
          refs.rows.push((t) => {
            press(pairs, t.auto === true);
            dot.hidden = t.auto === true;
            const easing = t.auto === true && Object.keys(t.easing ?? {}).length > 0;
            live.textContent = easing ? "现在掉帧了，正在降低画质，缓过来就恢复。" : "";
            live.hidden = !easing;
          });
          break;
        }
        case "motion": {
          const pairs = segment<boolean>(
            control,
            [
              [false, "完整特效"],
              [true, "减少动效"],
            ],
            (value) => {
              root[MOTION_KEY]?.set?.(value);
              say(value ? "已减少动效" : "已恢复完整特效");
              sync();
            },
          );
          refs.rows.push(() => {
            const reduce = Boolean(root[MOTION_KEY]?.reduce);
            press(pairs, reduce);
            dot.hidden = !reduce;
          });
          break;
        }
        case "ambient": {
          const pairs = segment<boolean>(
            control,
            [
              [true, "开"],
              [false, "关"],
            ],
            (value) => {
              setAmbient(value);
              say(value ? "背景氛围已打开" : "背景氛围已关掉");
              sync();
            },
          );
          refs.rows.push(() => {
            // 轻量模式 stops the canvas without touching the saved preference.
            const liteActive = liteOn();
            const on = ambientOn();
            press(pairs, on && !liteActive);
            for (const [, node] of pairs) {
              node.disabled = liteActive;
            }
            hint.textContent = liteActive ? "轻量模式开着，背景氛围先停了。" : spec.hint;
            dot.hidden = on;
          });
          break;
        }
        case "key": {
          const keyRow = spec;
          const def = tuning.DEFAULTS[keyRow.key];
          const pairs = segment<unknown>(
            control,
            (tuning.OPTIONS[keyRow.key] ?? []).map(
              (value): SegmentEntry<unknown> => [value, keyRow.label(value)],
            ),
            (value) => {
              T()?.set(keyRow.key, value);
              say(`${keyRow.title}：${keyRow.label(value)}`);
              sync();
            },
          );
          for (const [value, node] of pairs) {
            if (value === def) {
              node.dataset.default = "";
              node.title = "默认";
            }
          }
          refs.rows.push((t) => {
            press(pairs, t.get(keyRow.key));
            dot.hidden = !Object.hasOwn(t.overrides, keyRow.key);
          });
          break;
        }
      }
    }
  }

  function build(tuning: PinkieTuningLike): HTMLDivElement {
    const sheet = el("div", "pinkie-power", doc.body);
    sheet.id = "pinkie-power";
    sheet.hidden = true;
    sheet.addEventListener("click", (event) => {
      if (event.target === sheet) {
        close();
      }
    });
    const sheetDialog = el("section", "pinkie-power__sheet", sheet);
    sheetDialog.setAttribute("role", "dialog");
    sheetDialog.setAttribute("aria-modal", "true");
    sheetDialog.setAttribute("aria-labelledby", "pinkie-power-title");
    sheetDialog.tabIndex = -1;
    sheetRoot = sheet;
    dialog = sheetDialog;

    const hero = el("header", "pinkie-power__hero", sheetDialog);
    const avatar = el("img", "pinkie-power__avatar", hero);
    avatar.src = AVATAR;
    avatar.alt = "";
    avatar.draggable = false;
    const heroCopy = el("div", "pinkie-power__hero-copy", hero);
    el("h2", "pinkie-power__title", heroCopy, "进阶调节").id = "pinkie-power-title";
    el("p", "pinkie-power__sub", heroCopy, "画面多精细、记录读多快，在这里调。");
    const closeBtn = el("button", "pinkie-power__close", hero, "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭进阶调节");
    closeBtn.addEventListener("click", close);

    const body = el("div", "pinkie-power__body", sheetDialog);
    buildLite(body);

    const levelWrap = el("div", "pinkie-power__levels", body);
    levelWrap.setAttribute("role", "radiogroup");
    levelWrap.setAttribute("aria-label", "总档位");
    for (const [index, level] of POWER_LEVELS.entries()) {
      const b = el("button", `pinkie-power__level pinkie-power__level--${level.id}`, levelWrap);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.level = level.id;
      // 一颗、两颗、三颗星：档位越高越亮。
      const stars = el("span", "pinkie-power__stars", b);
      stars.setAttribute("aria-hidden", "true");
      for (let n = 0; n <= index; n += 1) {
        el("i", "", stars);
      }
      const name = el("span", "pinkie-power__level-head", b);
      el("span", "pinkie-power__level-title", name, level.title);
      if (level.badge) {
        el("span", "pinkie-power__badge", name, level.badge);
      }
      b.addEventListener("click", () => {
        T()?.setLevel(level.id);
        say(`已切到「${level.title}」`);
        sync();
      });
      refs.levels.set(level.id, b);
    }
    refs.levelNote = el("p", "pinkie-power__level-line", body, "");
    refs.custom = el("p", "pinkie-power__custom", body, "");

    const more = el("button", "pinkie-power__more", null);
    more.type = "button";
    more.setAttribute("aria-expanded", "false");
    more.setAttribute("aria-controls", "pinkie-power-more");
    el("span", "pinkie-power__more-title", more, "更多设置");
    el("span", "pinkie-power__more-hint", more, "画面、聊天记录、预加载");
    const moreBody = el("div", "pinkie-power__more-body", null);
    moreBody.id = "pinkie-power-more";
    moreBody.hidden = true;
    more.addEventListener("click", () => {
      moreBody.hidden = !moreBody.hidden;
      more.setAttribute("aria-expanded", String(!moreBody.hidden));
    });

    for (const group of POWER_GROUPS) {
      buildCard(group, group.id === POWER_BASIC_GROUP ? body : moreBody, tuning);
    }
    body.append(more, moreBody);

    const foot = el("footer", "pinkie-power__foot", sheetDialog);
    const note = el(
      "p",
      "pinkie-power__note",
      foot,
      "改了当场生效。聊天记录调小时，已经显示出来的旧消息下次打开聊天再收起。",
    );
    note.setAttribute("role", "note");
    refs.status = el("p", "pinkie-power__status", foot, "");
    refs.status.setAttribute("aria-live", "polite");
    const actions = el("div", "pinkie-power__actions", foot);
    const reset = el("button", "pinkie-power__reset", actions, "恢复默认");
    reset.type = "button";
    reset.addEventListener("click", () => {
      T()?.reset();
      lite()?.set(false);
      root[MOTION_KEY]?.set?.(false);
      setAmbient(true);
      say("已恢复默认");
      sync();
    });
    const done = el("button", "pinkie-power__done", actions, "好了");
    done.type = "button";
    done.addEventListener("click", close);

    sheet.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const focusables = Array.from(
        sheetDialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])"),
      );
      if (!focusables.length) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && (doc.activeElement === first || doc.activeElement === sheetDialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    for (const type of TUNING_EVENTS) {
      root.addEventListener(type, sync);
    }
    listening = true;
    return sheet;
  }

  function say(text: string): void {
    const status = refs.status;
    if (!status) {
      return;
    }
    status.textContent = text;
    status.classList.add("is-shown");
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => status.classList.remove("is-shown"), SAY_MS);
  }

  function sync(): void {
    const t = T();
    const custom = refs.custom;
    if (!sheetRoot || !t || !custom) {
      return;
    }
    const changed = Object.keys(t.overrides).length;
    for (const [id, node] of refs.levels) {
      const on = id === t.level;
      node.classList.toggle("is-on", on);
      node.setAttribute("aria-checked", String(on));
    }
    custom.textContent = customLine(t.level, changed);
    custom.hidden = !changed;
    if (refs.levelNote) {
      refs.levelNote.textContent = POWER_LEVELS.find((level) => level.id === t.level)?.line ?? "";
    }
    for (const update of refs.rows) {
      update(t);
    }
    root.dispatchEvent(
      new CustomEvent<PowerSummary>("pinkie:power-summary", { detail: summary() }),
    );
  }

  function summary(): PowerSummary {
    return powerSummary(T());
  }

  function open(): void {
    const tuning = T();
    if (disposed || !doc.body || !tuning) {
      return;
    }
    const sheet = sheetRoot ?? build(tuning);
    const sheetDialog = dialog;
    lastFocus = doc.activeElement;
    sheet.hidden = false;
    doc.documentElement.setAttribute("data-pinkie-power-open", "");
    sync();
    raf(() => {
      if (disposed) {
        return;
      }
      sheet.classList.add("is-open");
      sheetDialog?.focus({ preventScroll: true });
    });
  }

  function close(): void {
    if (!sheetRoot || sheetRoot.hidden) {
      return;
    }
    sheetRoot.classList.remove("is-open");
    sheetRoot.hidden = true;
    doc.documentElement.removeAttribute("data-pinkie-power-open");
    const target = lastFocus as { focus?: (options?: FocusOptions) => void } | null;
    try {
      target?.focus?.({ preventScroll: true });
    } catch {
      // The previously focused node may be gone; nothing to restore.
    }
  }

  // ── Entry: a button in the workspace rail, under 派对空间 / 灵感圆桌 ──────────
  // Same shape as those entries (art + vertical label, horizontal when the rail
  // is expanded). Polled like them, never a subtree MutationObserver.
  const mountRail = (): void => {
    if (disposed) {
      return;
    }
    const rail = doc.querySelector(".chat-workspace-rail");
    let entry = doc.getElementById("pinkie-power-entry");
    if (!rail) {
      entry?.remove();
      return;
    }
    const roundtable = doc.getElementById("pinkie-roundtable-entry");
    const anchor = roundtable?.parentElement === rail ? roundtable : null;
    if (entry?.parentElement === rail) {
      if (anchor && entry.previousElementSibling !== anchor) {
        anchor.after(entry);
      }
      return;
    }
    entry?.remove();
    const button = el("button", "", null);
    button.id = "pinkie-power-entry";
    button.type = "button";
    button.title = "进阶调节：特效、聊天记录、渲染";
    button.setAttribute("aria-label", "打开进阶调节");
    const entryArt = el("img", "", button);
    entryArt.src = art("status-done");
    entryArt.alt = "";
    entryArt.draggable = false;
    el("span", "", button, "进阶调节");
    button.addEventListener("click", open);
    entry = button;
    if (anchor) {
      anchor.after(entry);
    } else {
      rail.append(entry);
    }
  };

  const api: PinkiePowerApi = Object.freeze({
    open,
    close,
    summary,
    get isOpen() {
      return Boolean(sheetRoot && !sheetRoot.hidden);
    },
    GROUPS: POWER_GROUPS,
    LEVELS: POWER_LEVELS,
  });

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    cancelPoll(pollHandle);
    pollHandle = undefined;
    clearTimeout(sayTimer);
    sayTimer = undefined;
    if (listening) {
      for (const type of TUNING_EVENTS) {
        root.removeEventListener(type, sync);
      }
      listening = false;
    }
    if (sheetRoot && !sheetRoot.hidden) {
      doc.documentElement.removeAttribute("data-pinkie-power-open");
    }
    sheetRoot?.remove();
    sheetRoot = null;
    dialog = null;
    lastFocus = null;
    doc.getElementById("pinkie-power-entry")?.remove();
    refs.levels.clear();
    refs.rows.length = 0;
    refs.status = null;
    refs.custom = null;
    refs.levelNote = null;
    if (root[POWER_KEY] === api) {
      Reflect.deleteProperty(root, POWER_KEY);
    }
  }

  pollHandle = root.Pinkie?.domWatch?.poll?.(mountRail, RAIL_POLL_MS);
  mountRail();
  root[POWER_KEY] = api;

  return { api, dispose };
}

export function installPowerSettings(
  root: PowerSettingsBootRoot = globalThis as unknown as PowerSettingsBootRoot,
): PowerSettingsBootHandle | null {
  const doc = root.document;
  if (!doc) {
    return null;
  }
  if (!Object.hasOwn(root, NATIVE_FLAG)) {
    // Synchronous, before DOMContentLoaded: a guarded legacy script steps aside.
    Object.defineProperty(root, NATIVE_FLAG, {
      value: true,
      configurable: true,
      enumerable: false,
      writable: false,
    });
  }
  if (doc.readyState === "loading") {
    let active: PowerSettingsBootHandle | null = null;
    let cancelled = false;
    const onReady = (): void => {
      if (cancelled) {
        return;
      }
      active = activate(root, doc);
    };
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
    return {
      get api() {
        return active?.api ?? null;
      },
      dispose() {
        cancelled = true;
        doc.removeEventListener("DOMContentLoaded", onReady);
        active?.dispose();
        active = null;
      },
    };
  }
  return activate(root, doc);
}
