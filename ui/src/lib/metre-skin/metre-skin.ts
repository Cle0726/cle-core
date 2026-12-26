/**
 * Metre skin controller — explicit-DI port of the legacy
 * `laolao-metre-skin.js` injection. Covers:
 *  - toggling "decorative" stylesheets off while Metre mode is active
 *    (and restoring them when it isn't), including stylesheets added to
 *    <head> after this module started, and a transition-fx opt-out while
 *    a mode-change animation is in flight;
 *  - repositioning a small set of popovers that must never cover the
 *    chat composer while Metre mode is active;
 *  - mirroring the current "thinking effort" level as a tempo
 *    name/BPM/period on the reasoning UI, with a short pulse cue on
 *    change;
 *  - pausing an element's native `title` tooltip while its own text is
 *    already fully visible (Metre's dense toolbar has little spare room
 *    for a native tooltip to layer on top of an already-visible label);
 *  - rewriting the "碧琪" (Pinkie) brand name and a short list of
 *    product-wide strings to "Metre" inside a scoped set of shared-UI
 *    containers (settings, workbench, link viewer, cron page, etc.),
 *    restoring the original text when Metre mode ends — including the
 *    window/tab title.
 *
 * All DOM/timer/observer access goes through `deps`; importing this
 * module has no side effects. Call `start()` to wire everything up and
 * `dispose()` to tear every listener, observer, and pending timer back
 * down. See this module's `index.ts` barrel for the legacy global name ->
 * new API mapping used in the migration report.
 */

/** The shared `Pinkie.domWatch` observer as used here; `watch` adds `subtree: true`. */
export interface DomWatchObserver {
  watch(target: Node, options?: MutationObserverInit): void;
  disconnect(): void;
}

export interface MetreSkinDeps {
  doc: Document;
  /** With its globals: the controller builds its own observers from it. */
  win: Window & typeof globalThis;
  now: () => number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  requestAnimationFrame: typeof requestAnimationFrame;
  /** `Pinkie.domWatch.createObserver`: tempo marks, word-rewrite scopes and the title. */
  createObserver?: (callback: MutationCallback) => DomWatchObserver | null | undefined;
  /** `Pinkie.domWatch.watch`: picks up word-rewrite scopes that mount late. */
  watch?: (selector: string, handler: () => void) => { disconnect(): void } | null | undefined;
}

export interface MetreSkinController {
  start: () => void;
  dispose: () => void;
  isMetreMode: () => boolean;
  /** Re-run the decorative-stylesheet pass and the popover placement pass; exposed for tests and for callers that just changed the DOM out from under an observer. */
  refresh: () => void;
  /** Existing legacy compatibility aliases. */
  readonly on: boolean | null;
  apply: () => void;
  placePops: () => void;
  syncTempo: (el: HTMLElement) => void;
  attachWords: () => void;
  detachWords: () => void;
  /** Permanently yield only the word observer to a late legacy owner. */
  yieldWords: () => void;
}

// ---------------------------------------------------------------------------
// Decorative stylesheets: disabled while Metre mode is active.
// ---------------------------------------------------------------------------

export const DECOR_STYLESHEET_PATTERN =
  /\/laolao-(?:redesign|divider|night|companion|splash|mode-transition-fx|mode-menu-fx|learning-[a-z-]+|study-desk[a-z-]*|desk-[a-z-]+|game-[a-z-]+)\.css(?:\?|$)/;

export const TRANSITION_FX_STYLESHEET_PATTERN = /\/laolao-mode-transition-fx\.css(?:\?|$)/;

const PARSER_DECOR = Symbol.for("pinkie.metre.parser-decor.v1");

export function isMetreMode(doc: Document): boolean {
  return doc.documentElement.getAttribute("data-laolao-mode") === "metre";
}

// ---------------------------------------------------------------------------
// Popover placement: keep a fixed set of popovers off the composer input.
// ---------------------------------------------------------------------------

interface PopSpec {
  sel: string;
  trig: string;
  kind: "row" | "inside";
}

const POPS: readonly PopSpec[] = [
  { sel: ".laolao-deep-think-menu", trig: ".laolao-deep-think-btn", kind: "row" },
  {
    sel: "details.chat-controls__model[open] > .chat-controls__inline-select-menu--combined",
    trig: ".chat-composer-model-control",
    kind: "row",
  },
  {
    sel: "details.laolao-context-viewer[open] > .laolao-context-viewer__popover, body > .laolao-context-viewer__popover.is-floating",
    trig: ".laolao-context-viewer > summary",
    kind: "row",
  },
  { sel: "body > .pinkie-tray", trig: ".pinkie-tray-btn", kind: "inside" },
];

const POP_GAP = 8;
const POP_EDGE = 12;

/** Where a popover of height `h` should land relative to the composer row, in `down`/`above` room terms. Exported for its own direct test coverage; the DOM wiring around it is exercised through the controller. */
export function choosePopSide(params: {
  kind: "row" | "inside";
  height: number;
  below: number;
  above: number;
}): boolean {
  const { kind, height, below, above } = params;
  if (kind === "row") {
    return height <= below || (height > above && below >= above);
  }
  return !(height <= above || above >= below);
}

// ---------------------------------------------------------------------------
// Tempo: "thinking effort" level mirrored as a metronome marking.
// ---------------------------------------------------------------------------

export interface TempoInfo {
  level: string;
  name: string;
  bpm: number;
}

const TEMPO: Record<string, readonly [string, number]> = {
  off: ["Prestissimo", 208],
  minimal: ["Presto", 184],
  low: ["Allegro", 132],
  medium: ["Moderato", 108],
  high: ["Andante", 88],
  xhigh: ["Adagio", 66],
  adaptive: ["Rubato", 0],
  max: ["Lento", 52],
  ultra: ["Grave", 40],
};

const LEVEL_OF: Record<string, string> = {
  关闭: "off",
  off: "off",
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  adaptive: "adaptive",
  max: "max",
  ultra: "ultra",
};

export function levelOf(text: string | null | undefined): string {
  const trimmed = String(text || "").trim();
  return LEVEL_OF[trimmed.toLowerCase()] || LEVEL_OF[trimmed] || "";
}

export function tempoOf(text: string | null | undefined): TempoInfo | null {
  const level = levelOf(text);
  if (!level) {
    return null;
  }
  const [name, bpm] = TEMPO[level];
  return { level, name, bpm };
}

export function tempoPeriod(tempo: TempoInfo | null): string {
  if (!tempo || tempo.level === "off") {
    return "0s";
  }
  if (!tempo.bpm) {
    return "1.90s";
  }
  const seconds = Math.max(0.75, Math.min(2.6, (60 / tempo.bpm) * 2));
  return `${seconds.toFixed(2)}s`;
}

// ---------------------------------------------------------------------------
// Title-hover suppression: don't repeat text the label already shows.
// ---------------------------------------------------------------------------

/** True if `el` (and none of its descendants) overflows, i.e. its text is already fully on screen. */
export function showsOwnText(el: Element): boolean {
  const text = String(el.textContent || "").replace(/\s+/g, "");
  if (!text) {
    return false;
  }
  const nodes = [el, ...Array.from(el.querySelectorAll("*"))];
  return !nodes.some((node) => {
    const style = (node.ownerDocument?.defaultView || window).getComputedStyle(node);
    return node.scrollWidth > node.clientWidth + 1 && style.overflowX !== "visible";
  });
}

// ---------------------------------------------------------------------------
// Word rewriting: "碧琪" (Pinkie) -> "Metre" inside a scoped set of shared UI.
// ---------------------------------------------------------------------------

const WORD_RULES: readonly [RegExp, string][] = [
  [/Super Pinkie|超[級级]碧琪/g, "Metre"],
  [/碧琪的常用设置/g, "常用设置"],
  [/碧琪工作台/g, "工作台"],
  [/碧琪的链接预览/g, "链接预览"],
  [/碧琪的?回收站/g, "回收站"],
  [/碧琪经典/g, "经典"],
  [/由碧琪自动选择/g, "自动选择"],
  [/这台碧琪/g, "这台电脑"],
  [/连接碧琪(?=[^，。]*模式)/g, "连接"],
  [/，碧琪用(?=[^，。]*模式)/g, "，用"],
  [/(还没|暂时没有)连上碧琪/g, "$1连上后台"],
  [/，碧琪照常可用/g, "，照常可用"],
  [/用哪个模式的碧琪/g, "用哪个模式"],
  [/碧琪/g, "Metre"],
  [/\bmetre模式/g, "Metre 模式"],
];

const WORD_LINKS: Record<string, string> = {
  "Configure →": "设置 →",
  "Manage →": "管理 →",
  "Browse →": "浏览 →",
  "Connect →": "连接 →",
};

const CRON_UNIT: Record<string, string> = { ms: "毫秒", s: "秒", m: "分钟", h: "小时", d: "天" };
const RELATIVE_TIME_PATTERN = /^(in <1m|just now|in (\d+)(ms|s|m|h|d)|(\d+)(ms|s|m|h|d) ago)$/;

/** Translates one of the native `/cron` page's relative-time strings (`in 5h`, `19h ago`, `in <1m`, `just now`); returns null for anything else. */
export function relativeTimeText(text: string): string | null {
  const match = RELATIVE_TIME_PATTERN.exec(text);
  if (!match) {
    return null;
  }
  if (match[1] === "in <1m") {
    return "不到 1 分钟后";
  }
  if (match[1] === "just now") {
    return "刚刚";
  }
  if (match[2]) {
    return `${match[2]} ${CRON_UNIT[match[3]]}后`;
  }
  return `${match[4]} ${CRON_UNIT[match[5]]}前`;
}

/** Translates the native `/cron` page's interval/relative-time text (`Every 30m`, trailing `(in 12m)`); returns the input unchanged when nothing matches. */
export function cronText(text: string): string {
  const trimmed = text?.trim();
  if (!trimmed) {
    return text;
  }
  const every = /^Every (\d+)(ms|s|m|h|d)$/.exec(trimmed);
  if (every) {
    return text.replace(trimmed, `每 ${every[1]} ${CRON_UNIT[every[2]]}`);
  }
  const bare = relativeTimeText(trimmed);
  if (bare) {
    return text.replace(trimmed, bare);
  }
  const paren = /^(.*)\(([^()]+)\)$/.exec(trimmed);
  if (paren) {
    const inner = relativeTimeText(paren[2]);
    if (inner) {
      return text.replace(trimmed, `${paren[1]}(${inner})`);
    }
  }
  return text;
}

const WORD_SCOPE =
  "#laolao-user-settings, #pinkie-schedules, #pinkie-connectors, #pinkie-model-setup, .pk-wb, #laolao-link-viewer, openclaw-config-page, .pinkie-shortcuts, openclaw-skills-page, openclaw-cron-page";
const WORD_ATTRS = ["title", "aria-label", "placeholder", "alt", "data-pinkie-tooltip"] as const;

/**
 * Rewrites one piece of text: a verbatim link label is swapped from its
 * fixed table first, then the "碧琪" wording rules run if the text
 * mentions the brand name or a bare "metre模式"; "她" -> "它" runs last.
 * `insideCron` additionally runs the `/cron` page's relative-time rules,
 * since that page's own markup gives no other hook to scope them to.
 */
export function rewriteWord(
  text: string | null | undefined,
  insideCron: boolean,
): string | null | undefined {
  if (text && Object.hasOwn(WORD_LINKS, text.trim())) {
    return text.replace(text.trim(), WORD_LINKS[text.trim()]);
  }
  if (!text || !/Super Pinkie|碧琪|\bmetre模式/.test(text)) {
    return insideCron && text ? cronText(text) : text;
  }
  let out = text;
  for (const [pattern, to] of WORD_RULES) {
    out = out.replace(pattern, to);
  }
  out = out.replace(/她/g, "它");
  return insideCron ? cronText(out) : out;
}

export function rewriteTitle(title: string): string {
  return title.replace(/Super Pinkie|超[級级]碧琪|碧琪/g, "Metre");
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export function createMetreSkin(deps: MetreSkinDeps): MetreSkinController {
  const { doc, win } = deps;
  const root = doc.documentElement;
  const metre = (): boolean => isMetreMode(doc);

  let started = false;
  const cleanups: Array<() => void> = [];
  const addListener = (
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void => {
    target.addEventListener(type, handler, options);
    cleanups.push(() => target.removeEventListener(type, handler, options));
  };

  // ---------- decorative stylesheets ----------
  let decorApplied: boolean | null = null;
  let parserPending = false;
  const disabledByOwner = new Set<HTMLLinkElement>();
  const keptByOwner = new Set<HTMLLinkElement>();
  function adoptParserDecor(): void {
    const owned: unknown = Reflect.get(root, PARSER_DECOR);
    if (!Array.isArray(owned)) {
      return;
    }
    Reflect.deleteProperty(root, PARSER_DECOR);
    parserPending =
      !root.hasAttribute("data-laolao-mode") && root.hasAttribute("data-laolao-splash-metre");
    // Adopt only links actually disabled by the parser. Existing legacy
    // markings and unrelated caller-disabled sheets remain externally owned.
    for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')) {
      if (
        owned.includes(link) &&
        DECOR_STYLESHEET_PATTERN.test(link.getAttribute("href") || "") &&
        link.disabled &&
        link.dataset.metreOff === "1"
      ) {
        disabledByOwner.add(link);
      }
    }
  }
  function decorMode(): boolean {
    if (root.hasAttribute("data-laolao-mode") || !root.hasAttribute("data-laolao-splash-metre")) {
      parserPending = false;
    }
    return metre() || parserPending;
  }
  function applyDecor(): void {
    const on = decorMode();
    for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')) {
      if (!DECOR_STYLESHEET_PATTERN.test(link.getAttribute("href") || "")) {
        continue;
      }
      if (on && link.dataset.metreKeep === "1") {
        continue;
      }
      if (on && !link.disabled) {
        if (link.dataset.metreOff !== "1") {
          disabledByOwner.add(link);
        }
        link.dataset.metreOff = "1";
        link.disabled = true;
      } else if (!on && link.dataset.metreOff === "1") {
        link.disabled = false;
        delete link.dataset.metreOff;
        disabledByOwner.delete(link);
      }
    }
    decorApplied = on;
  }

  function releaseTransitionKeep(): void {
    for (const link of doc.querySelectorAll<HTMLLinkElement>("link[data-metre-keep]")) {
      delete link.dataset.metreKeep;
      keptByOwner.delete(link);
    }
    applyDecor();
  }

  // ---------- popover placement ----------
  const resizeWatch: ResizeObserver | null =
    typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => queuePops()) : null;
  const resizeWatched = new WeakSet<Element>();

  function placeOne(el: HTMLElement, trigEl: Element | null, kind: "row" | "inside"): void {
    const box = doc.querySelector(".agent-chat__composer-combobox")?.getBoundingClientRect();
    const trig = trigEl?.getBoundingClientRect();
    if (!box || !trig || !trig.width) {
      return;
    }
    el.setAttribute("data-metre-pop", kind);
    if (resizeWatch && !resizeWatched.has(el)) {
      resizeWatched.add(el);
      resizeWatch.observe(el);
    }
    el.style.setProperty("--mp-top", "0px");
    el.style.setProperty("--mp-left", "0px");
    el.style.setProperty("--mp-max", "none");
    const zero = el.getBoundingClientRect();
    const w = zero.width;
    const h = zero.height;
    const rowBottom = Math.max(box.bottom, kind === "row" ? trig.bottom : box.bottom + 46);
    const below = win.innerHeight - POP_EDGE - (rowBottom + POP_GAP);
    const above = box.top - POP_GAP - POP_EDGE;
    const down = choosePopSide({ kind, height: h, below, above });
    const room = down ? below : above;
    const hh = Math.min(h, room);
    const top = down ? rowBottom + POP_GAP : box.top - POP_GAP - hh;
    let left = trig.left + trig.width / 2 > box.left + box.width / 2 ? trig.right - w : trig.left;
    left = Math.max(POP_EDGE, Math.min(left, win.innerWidth - POP_EDGE - w));
    el.style.setProperty("--mp-top", `${Math.round(top - zero.top)}px`);
    el.style.setProperty("--mp-left", `${Math.round(left - zero.left)}px`);
    el.style.setProperty("--mp-max", h > room ? `${Math.floor(room)}px` : "none");
    el.setAttribute("data-metre-pop-dir", down ? "down" : "up");
  }

  function placePops(): void {
    if (!metre()) {
      for (const el of doc.querySelectorAll<HTMLElement>("[data-metre-pop]")) {
        el.removeAttribute("data-metre-pop");
        el.removeAttribute("data-metre-pop-dir");
      }
      return;
    }
    for (const button of doc.querySelectorAll<HTMLElement>(
      '.callout__dismiss[aria-label="Dismiss error"]',
    )) {
      button.setAttribute("aria-label", "关闭");
    }
    for (const { sel, trig, kind } of POPS) {
      for (const el of doc.querySelectorAll<HTMLElement>(sel)) {
        if (el.hidden || !el.getClientRects().length) {
          continue;
        }
        placeOne(el, doc.querySelector(trig), kind);
      }
    }
  }

  let popQueued = false;
  function queuePops(): void {
    if (popQueued) {
      return;
    }
    popQueued = true;
    deps.requestAnimationFrame(() => {
      popQueued = false;
      placePops();
      deps.setTimeout(placePops, 140);
    });
  }

  // ---------- tempo ----------
  const tempoWatched = new WeakSet<Element>();
  const cueTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

  function pulseCue(node: Element | null | undefined, attr: string, ms: number): void {
    if (!node || !metre()) {
      return;
    }
    node.removeAttribute(attr);
    void (node as HTMLElement).offsetWidth;
    node.setAttribute(attr, "1");
    const existing = cueTimers.get(node);
    if (existing) {
      deps.clearTimeout(existing);
    }
    cueTimers.set(
      node,
      deps.setTimeout(() => {
        node.removeAttribute(attr);
        cueTimers.delete(node);
      }, ms),
    );
  }

  function syncTempo(el: HTMLElement): void {
    const tempo = tempoOf(el.textContent);
    const host =
      el.closest(".pinkie-effort-trigger") || el.closest(".chat-controls__reasoning-panel");
    if (!tempo) {
      el.removeAttribute("data-metre-tempo");
      (host as HTMLElement | null)?.style.removeProperty("--metre-tempo-period");
      host?.removeAttribute("data-metre-tempo-level");
      return;
    }
    const prev = el.getAttribute("data-metre-tempo");
    const meta = `${tempo.bpm ? `♩ = ${tempo.bpm}` : "♩ ≈"} · ${(el.textContent || "").trim()}`;
    if (prev !== tempo.name) {
      el.setAttribute("data-metre-tempo", tempo.name);
    }
    if (el.getAttribute("data-metre-meta") !== meta) {
      el.setAttribute("data-metre-meta", meta);
    }
    if (host) {
      const period = tempoPeriod(tempo);
      const hostEl = host as HTMLElement;
      if (hostEl.style.getPropertyValue("--metre-tempo-period") !== period) {
        hostEl.style.setProperty("--metre-tempo-period", period);
      }
      if (host.getAttribute("data-metre-tempo-level") !== tempo.level) {
        host.setAttribute("data-metre-tempo-level", tempo.level);
      }
      if (prev && prev !== tempo.name) {
        pulseCue(host, "data-metre-tempo-shift", 360);
      }
    }
  }

  function watchTempo(): void {
    if (!started) {
      return;
    }
    for (const el of doc.querySelectorAll<HTMLElement>(
      ".pinkie-reasoning-current, .pinkie-effort-trigger .pinkie-external-tier",
    )) {
      syncTempo(el);
      if (tempoWatched.has(el)) {
        continue;
      }
      const observer = deps.createObserver?.(() => syncTempo(el));
      if (observer) {
        observer.watch(el, { childList: true, characterData: true });
        tempoWatched.add(el);
        cleanups.push(() => {
          observer.disconnect();
          tempoWatched.delete(el);
        });
      }
    }
  }

  // ---------- title-hover suppression ----------
  let parked: HTMLElement | null = null;
  function onPointerOver(event: PointerEvent): void {
    if (!metre()) {
      return;
    }
    const target = event.target as Element | null;
    const el = target?.closest?.("[title]") as HTMLElement | null;
    if (!el || el === parked || el.tagName === "CANVAS" || !showsOwnText(el)) {
      return;
    }
    if (parked?.isConnected && parked.dataset.metreTitle != null) {
      parked.setAttribute("title", parked.dataset.metreTitle);
      delete parked.dataset.metreTitle;
    }
    parked = el;
    el.dataset.metreTitle = el.getAttribute("title") || "";
    el.removeAttribute("title");
  }
  function onPointerOut(event: PointerEvent): void {
    if (!parked || parked.contains(event.relatedTarget as Node | null)) {
      return;
    }
    if (parked.dataset.metreTitle != null && !parked.hasAttribute("title")) {
      parked.setAttribute("title", parked.dataset.metreTitle);
    }
    delete parked.dataset.metreTitle;
    parked = null;
  }

  // ---------- word rewriting ----------
  const rewrittenTexts = new Map<Node, { original: string | null; rewritten: string | null }>();
  const rewrittenAttrs = new Map<
    Element,
    Record<string, { original: string | null; rewritten: string | null }>
  >();
  let ownsWords = true;
  const wordWatched = new Map<Node, { disconnect(): void } | null | undefined>();

  function insideCron(el: Element | null | undefined): boolean {
    return Boolean(el?.closest("openclaw-cron-page"));
  }

  function rewriteTextNode(node: Node): void {
    const value = node.nodeValue;
    const next = rewriteWord(value, insideCron(node.parentElement));
    if (next === value) {
      return;
    }
    rewrittenTexts.set(node, { original: value, rewritten: next ?? null });
    node.nodeValue = next ?? null;
  }

  function rewriteAttrsOn(el: Element): void {
    for (const name of WORD_ATTRS) {
      const value = el.getAttribute(name);
      const next = rewriteWord(value, insideCron(el));
      if (next === value) {
        continue;
      }
      const saved = rewrittenAttrs.get(el) ?? {};
      saved[name] = { original: value, rewritten: next ?? null };
      rewrittenAttrs.set(el, saved);
      if (next != null) {
        el.setAttribute(name, next);
      }
    }
  }

  function rewriteScope(scope: Element): void {
    const walker = doc.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      rewriteTextNode(node);
    }
    rewriteAttrsOn(scope);
    for (const el of scope.querySelectorAll(
      "[title],[aria-label],[placeholder],[alt],[data-pinkie-tooltip]",
    )) {
      rewriteAttrsOn(el);
    }
  }

  function onWordMutation(records: MutationRecord[]): void {
    for (const record of records) {
      if (record.type === "characterData") {
        rewriteTextNode(record.target);
      } else if (record.type === "attributes" && record.target.nodeType === 1) {
        rewriteAttrsOn(record.target as Element);
      } else {
        for (const node of record.addedNodes) {
          if (node.nodeType === 3) {
            rewriteTextNode(node);
          } else if (node.nodeType === 1) {
            rewriteScope(node as Element);
          }
        }
      }
    }
  }

  function attachWordRewriter(): void {
    if (!ownsWords || !started || !metre()) {
      return;
    }
    // Scopes that mount after the script (settings page, workbench) are picked up when they appear.
    if (!wordWatched.has(doc)) {
      wordWatched.set(
        doc,
        deps.watch?.(WORD_SCOPE, () => attachWordRewriter()),
      );
    }
    for (const scope of doc.querySelectorAll(WORD_SCOPE)) {
      if (wordWatched.has(scope)) {
        continue;
      }
      rewriteScope(scope);
      const observer = deps.createObserver?.(onWordMutation);
      observer?.watch(scope, {
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...WORD_ATTRS],
      });
      wordWatched.set(scope, observer);
    }
    attachTitleRewriter();
  }

  function detachWordRewriter(): void {
    for (const observer of wordWatched.values()) {
      observer?.disconnect();
    }
    wordWatched.clear();
    for (const [node, { original, rewritten }] of rewrittenTexts) {
      if (node.nodeValue === rewritten) {
        node.nodeValue = original;
      }
    }
    for (const [el, saved] of rewrittenAttrs) {
      for (const [name, { original, rewritten }] of Object.entries(saved)) {
        if (el.getAttribute(name) === rewritten) {
          if (original == null) {
            el.removeAttribute(name);
          } else {
            el.setAttribute(name, original);
          }
        }
      }
    }
    rewrittenTexts.clear();
    rewrittenAttrs.clear();
    detachTitleRewriter();
  }

  // ---------- window/tab title ----------
  let titleObserver: DomWatchObserver | null = null;
  function fixTitle(): void {
    const next = rewriteTitle(doc.title);
    if (next !== doc.title) {
      doc.title = next;
    }
  }
  function attachTitleRewriter(): void {
    fixTitle();
    const el = doc.querySelector("title");
    if (el && !titleObserver) {
      titleObserver = deps.createObserver?.(fixTitle) ?? null;
      titleObserver?.watch(el, { childList: true, characterData: true });
    }
  }
  function detachTitleRewriter(): void {
    titleObserver?.disconnect();
    titleObserver = null;
    if (doc.title.endsWith("Metre")) {
      doc.title = doc.title.replace(/Metre$/, "Super Pinkie");
    }
  }

  function syncWordRewriter(): void {
    if (!ownsWords) {
      return;
    }
    if (metre()) {
      attachWordRewriter();
    } else {
      detachWordRewriter();
    }
  }

  // ---------- startup splash guess ----------
  function applySplashGuess(): void {
    try {
      const url = new URL(win.location.href);
      const switching =
        url.searchParams.get("laolao-switch") === "1" ||
        win.sessionStorage?.getItem("laolao:skip-entry-splash") === "1";
      let handoff: { mode?: string } | null = null;
      try {
        handoff = JSON.parse(win.sessionStorage?.getItem("laolao:mode-handoff") || "null");
      } catch {
        // Malformed/absent handoff payload: fall through to the other guesses below.
      }
      const agent = /^agent:([a-z]+):/.exec(url.searchParams.get("session") || "")?.[1];
      const guess =
        (switching && handoff?.mode) ||
        (agent
          ? agent === "main"
            ? "chat"
            : agent
          : win.localStorage?.getItem("laolao:active-mode"));
      if (guess === "metre") {
        root.setAttribute("data-laolao-splash-metre", "");
      }
    } catch {
      // Best-effort guess only; a malformed URL or blocked storage just skips it.
    }
  }

  // ---------- lifecycle ----------
  function start(): void {
    if (started) {
      return;
    }
    started = true;

    applySplashGuess();
    adoptParserDecor();

    const modeObserver = new win.MutationObserver(() => {
      if (decorMode() !== decorApplied) {
        applyDecor();
      }
    });
    modeObserver.observe(root, {
      attributes: true,
      attributeFilter: ["data-laolao-mode", "data-laolao-splash-metre"],
    });
    cleanups.push(() => modeObserver.disconnect());

    const headObserver = new win.MutationObserver((records) => {
      if (!decorMode()) {
        return;
      }
      if (
        records.some((record) =>
          Array.from(record.addedNodes).some((node) => (node as Element).tagName === "LINK"),
        )
      ) {
        applyDecor();
      }
    });
    headObserver.observe(doc.head || root, { childList: true });
    cleanups.push(() => headObserver.disconnect());

    applyDecor();

    addListener(win, "laolao:modechange", applyDecor as EventListener);
    addListener(win, "laolao:mode-transition-start", ((event: CustomEvent<{ mode?: string }>) => {
      if (!metre() || event.detail?.mode === "metre") {
        return;
      }
      for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')) {
        if (!TRANSITION_FX_STYLESHEET_PATTERN.test(link.getAttribute("href") || "")) {
          continue;
        }
        if (link.dataset.metreKeep !== "1") {
          keptByOwner.add(link);
        }
        link.dataset.metreKeep = "1";
        if (link.dataset.metreOff === "1") {
          link.disabled = false;
          delete link.dataset.metreOff;
          disabledByOwner.delete(link);
        }
      }
    }) as EventListener);
    addListener(win, "laolao:mode-transition-finished", releaseTransitionKeep);
    addListener(win, "laolao:modechange", (() => {
      if (!metre()) {
        releaseTransitionKeep();
      }
    }) as EventListener);

    const bodyPopObserver = new win.MutationObserver(queuePops);
    const bootPops = (): void => {
      bodyPopObserver.observe(doc.body, { childList: true });
      let watchedChat: Element | null = null;
      let chatObserver: MutationObserver | null = null;
      const watchChat = (): void => {
        const chat = doc.querySelector("section.card.chat");
        if (chat && chat !== watchedChat) {
          watchedChat = chat;
          chatObserver?.disconnect();
          chatObserver = new win.MutationObserver(queuePops);
          chatObserver.observe(chat, { childList: true });
          cleanups.push(() => chatObserver?.disconnect());
        }
      };
      watchChat();
      addListener(doc, "click", watchChat, true);
      addListener(doc, "toggle", queuePops, true);
      addListener(doc, "click", queuePops, true);
      addListener(doc, "keyup", queuePops, true);
      addListener(win, "resize", queuePops);
    };
    if (doc.body) {
      bootPops();
    } else {
      addListener(doc, "DOMContentLoaded", bootPops, { once: true });
    }
    cleanups.push(() => bodyPopObserver.disconnect());
    addListener(win, "laolao:modechange", queuePops as EventListener);

    addListener(doc, "toggle", watchTempo, true);
    addListener(
      doc,
      "input",
      ((event: Event) => {
        if ((event.target as Element | null)?.matches?.(".chat-controls__reasoning-range")) {
          deps.setTimeout(watchTempo, 0);
        }
      }) as EventListener,
      true,
    );
    addListener(
      doc,
      "click",
      ((event: Event) => {
        const seg = (event.target as Element | null)?.closest?.(".pinkie-baton__seg") as
          | (HTMLButtonElement & { getAttribute: HTMLElement["getAttribute"] })
          | null;
        if (seg && !seg.disabled && seg.getAttribute("aria-checked") !== "true") {
          pulseCue(seg, "data-metre-cadence", 260);
        }
        deps.setTimeout(watchTempo, 0);
      }) as EventListener,
      true,
    );
    addListener(win, "laolao:modechange", watchTempo as EventListener);
    if (doc.readyState !== "loading") {
      deps.setTimeout(watchTempo, 0);
    } else {
      addListener(doc, "DOMContentLoaded", watchTempo, { once: true });
    }

    addListener(doc, "pointerover", onPointerOver as EventListener, true);
    addListener(doc, "pointerout", onPointerOut as EventListener, true);

    const wordModeObserver = new win.MutationObserver(syncWordRewriter);
    wordModeObserver.observe(root, { attributes: true, attributeFilter: ["data-laolao-mode"] });
    cleanups.push(() => wordModeObserver.disconnect());
    addListener(win, "laolao:modechange", syncWordRewriter as EventListener);
    if (doc.readyState === "loading") {
      addListener(doc, "DOMContentLoaded", syncWordRewriter, { once: true });
    } else {
      syncWordRewriter();
    }
  }

  function dispose(): void {
    if (!started) {
      return;
    }
    started = false;
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    if (ownsWords) {
      detachWordRewriter();
    }
    // A native owner may be torn down while Metre remains selected. Restore
    // only links this instance disabled or kept; respect any legacy markings.
    for (const link of disabledByOwner) {
      if (link.dataset.metreOff === "1") {
        link.disabled = false;
        delete link.dataset.metreOff;
      }
    }
    disabledByOwner.clear();
    parserPending = false;
    for (const link of keptByOwner) {
      if (link.dataset.metreKeep === "1") {
        delete link.dataset.metreKeep;
      }
    }
    keptByOwner.clear();
    for (const el of doc.querySelectorAll<HTMLElement>("[data-metre-pop]")) {
      el.removeAttribute("data-metre-pop");
      el.removeAttribute("data-metre-pop-dir");
    }
  }

  function refresh(): void {
    applyDecor();
    placePops();
  }

  return {
    start,
    dispose,
    isMetreMode: metre,
    refresh,
    get on() {
      return decorApplied;
    },
    apply: () => {
      if (started) {
        applyDecor();
      }
    },
    placePops: () => {
      if (started) {
        placePops();
      }
    },
    syncTempo: (el) => {
      if (started) {
        syncTempo(el);
      }
    },
    attachWords: attachWordRewriter,
    detachWords: () => {
      if (ownsWords) {
        detachWordRewriter();
      }
    },
    yieldWords: () => {
      if (ownsWords) {
        ownsWords = false;
        detachWordRewriter();
      }
    },
  };
}
