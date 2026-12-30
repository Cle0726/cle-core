/**
 * K6 immersion: typed, dependency-injected port of the legacy "only shows up
 * once the user moves" interaction layer (`immersion.js`, 176 lines):
 * typing energy, send-time text fly-away, new-message entrance, a completion
 * sheen, the buddy perking up when the pointer nears it, and a bold-text
 * repair for `**` glued to Chinese punctuation.
 *
 * Zero module-load side effects: nothing here touches `window` / `document`
 * / `location` / `performance`, and nothing registers a listener, observer,
 * or timer at import time. A host assembles a controller with
 * `createImmersion(deps)` and explicitly calls `start()` to wire everything
 * up and `dispose()` to tear it all down.
 *
 * No `MutationObserver` here: the host-supplied `deps.observe(target,
 * options, callback)` stands in for it (and for anything else the host
 * wants to use to detect DOM mutations).
 */

export type ImmersionMode = "chat" | "project" | "thinking" | "learning" | "unrestricted";

/** Exact literal set from the source: `MODES`. */
export const MODES: readonly ImmersionMode[] = Object.freeze([
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
]);

/**
 * Bold-text repair pattern, verbatim from the source `BOLD`. The source
 * reuses this single global-flagged regex across calls by resetting
 * `lastIndex` before each `test`/`matchAll`; callers here must do the same
 * (see `fixBold`), since a fresh `new RegExp(BOLD.source, "g")` per call
 * would otherwise be the safer but non-equivalent alternative.
 */
export const BOLD = /\*\*([^\s*](?:[^*\n]{0,158}?[^\s*])?)\*\*/g;

export const NEAR_PX = 70;
export const HEART_GAP_MS = 5000;
export const ENERGY_DECAY = 0.955;
export const ENERGY_FLOOR = 0.002;
export const ENERGY_PER_INPUT = 0.12;
export const ENERGY_ON_SEND = 0.6;
export const SETTLE_MS = 1200;
export const IN_CLASS_MS = 900;
export const SETTLED_CLASS_MS = 420;
export const SEND_WINDOW_MS = 2000;
export const RECONCILE_WINDOW_MS = 2500;
export const SHEEN_DELAY_MS = 260;
export const SHEEN_CLASS_MS = 1500;
export const RECENT_BOLD_LIMIT = 8;

// ---------------------------------------------------------------------------
// Pure / side-effect-free utilities
// ---------------------------------------------------------------------------

/** Reads `data-laolao-mode` off `root`, falling back to "chat" for an unrecognized or missing value. */
export function modeOf(root: Element): ImmersionMode {
  const m = root.getAttribute("data-laolao-mode");
  return (MODES as readonly string[]).includes(m ?? "") ? (m as ImmersionMode) : "chat";
}

export interface IsOffDeps {
  documentElement: Element;
  matchMedia: (query: string) => { matches: boolean };
}

/** True when immersion effects should stay quiet: reduced motion, or an explicit opt-out attribute on the root element. */
export function isOff(deps: IsOffDeps): boolean {
  const { documentElement, matchMedia } = deps;
  return (
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    documentElement.hasAttribute("data-r2-off") ||
    documentElement.hasAttribute("data-laolao-plain-composer")
  );
}

/** True while a reply is streaming: mirrors the source's `isRunning()`. */
export function isRunning(doc: ParentNode): boolean {
  return Boolean(doc.querySelector(".chat-send-btn--stop"));
}

/**
 * Wraps `**...**` spans in `<strong>`, equivalent to the source's `fixBold`:
 * a no-op when `box.textContent` has no `**`; otherwise walks text nodes
 * under `box` (skipping ones whose nearest `code, pre, textarea, a`
 * ancestor would make them code/markup rather than reply prose), and
 * replaces each matching node with a fragment of plain text interleaved
 * with `<strong>` elements.
 */
export function fixBold(box: Element, doc: Document): void {
  if (!box.textContent?.includes("**")) {
    return;
  }

  const walker = doc.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
    acceptNode: (node: Node) =>
      node.nodeValue?.includes("**") && !node.parentElement?.closest("code, pre, textarea, a")
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    nodes.push(walker.currentNode as Text);
  }

  for (const node of nodes) {
    const text = node.nodeValue ?? "";
    BOLD.lastIndex = 0;
    if (!BOLD.test(text)) {
      continue;
    }
    BOLD.lastIndex = 0;

    const frag = doc.createDocumentFragment();
    let at = 0;
    for (const m of text.matchAll(BOLD)) {
      if (m.index === undefined) {
        continue;
      }
      if (m.index > at) {
        frag.append(text.slice(at, m.index));
      }
      const strong = doc.createElement("strong");
      strong.textContent = m[1];
      frag.append(strong);
      at = m.index + m[0].length;
    }
    if (at < text.length) {
      frag.append(text.slice(at));
    }
    node.replaceWith(frag);
  }
}

/** Applies {@link fixBold} to the last `limit` `.chat-thread .chat-group .chat-text` boxes in `doc`. */
export function fixRecentBold(doc: Document, limit: number = RECENT_BOLD_LIMIT): void {
  const boxes = doc.querySelectorAll(".chat-thread .chat-group .chat-text");
  const start = Math.max(0, boxes.length - limit);
  for (let i = start; i < boxes.length; i += 1) {
    fixBold(boxes[i], doc);
  }
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export interface ImmersionPointer {
  x: number;
  y: number;
  t: number;
}

export type FloatMarkKind = "heart" | "sparkle";

/** Return shape of `deps.observe`, standing in for the source's `MutationObserver`. */
export interface Disconnectable {
  disconnect(): void;
}

export interface ImmersionDeps {
  doc: Document;
  win: Window;
  matchMedia: (query: string) => { matches: boolean };
  requestAnimationFrame: (callback: (time: number) => void) => number;
  cancelAnimationFrame: (handle: number) => void;
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
  observe: (
    target: Node,
    options: MutationObserverInit,
    callback: (records: MutationRecord[]) => void,
  ) => Disconnectable;
  /** Optional polling registration, standing in for the source's tail-end interval/poll registration. Not called when omitted. */
  poll?: (fn: () => void, ms: number) => void;
}

export interface Immersion {
  readonly energy: number;
  readonly pointer: ImmersionPointer | null;
  setPointer(value: ImmersionPointer | null): void;
  sheen(): void;
  floatMark(x: number, y: number, kind: FloatMarkKind): void;
  flyAway(): void;
  fixBold(box: Element): void;
  fixRecentBold(): void;
  tick(): void;
  start(): void;
  dispose(): void;
}

export function createImmersion(deps: ImmersionDeps): Immersion {
  const energyState = { energy: 0 };
  let energyRaf = 0;
  let movePending = false;
  let moveEvent: PointerEvent | null = null;
  let lastHeart = 0;
  let pointerState: ImmersionPointer | null = null;
  let nearBuddyNode: HTMLElement | null = null;
  let thread: Element | null = null;
  let threadObserver: Disconnectable | null = null;
  let settledAt = 0;
  let lastSendAt = Number.NEGATIVE_INFINITY;
  let lastAnimatedUserText = "";
  let lastAnimatedUserAt = Number.NEGATIVE_INFINITY;
  let wasRunning = false;
  let suspended = false;
  const animatedGroups = new Set<Element>();
  const transientEffects = new Map<Element, Animation>();

  const rafHandles = new Set<number>();
  const timeoutHandles = new Set<number>();

  const trackedRaf = (fn: (time: number) => void): number => {
    let handle = 0;
    handle = deps.requestAnimationFrame((time) => {
      if (rafHandles.delete(handle)) {
        fn(time);
      }
    });
    rafHandles.add(handle);
    return handle;
  };

  const trackedTimeout = (fn: () => void, ms: number): number => {
    let handle = 0;
    handle = deps.setTimeout(() => {
      if (timeoutHandles.delete(handle)) {
        fn();
      }
    }, ms);
    timeoutHandles.add(handle);
    return handle;
  };

  const trackEffect = (node: Element, animation: Animation) => {
    transientEffects.set(node, animation);
    const remove = () => {
      transientEffects.delete(node);
      node.remove();
    };
    // Cancellation rejects Animation.finished; handle both paths instead of
    // leaving a rejected finally() promise behind when Quiet takes ownership.
    void animation.finished.then(remove, remove);
  };

  const off = () =>
    suspended || isOff({ documentElement: deps.doc.documentElement, matchMedia: deps.matchMedia });
  // 轻量模式与「减少动效」不停消息气泡渐入羽化动效（和思考动画一致，保持打开）。
  const bubbleEntranceOff = () =>
    suspended ||
    deps.doc.documentElement.hasAttribute("data-r2-off") ||
    deps.doc.documentElement.hasAttribute("data-laolao-plain-composer");
  const runningFn = () => isRunning(deps.doc);

  const kickEnergy = () => {
    if (energyRaf || deps.doc.hidden) {
      return;
    }
    energyRaf = trackedRaf(() => {
      energyRaf = 0;
      let busy = false;
      if (energyState.energy > ENERGY_FLOOR) {
        energyState.energy *= ENERGY_DECAY;
        busy = true;
      } else {
        energyState.energy = 0;
      }
      if (busy) {
        kickEnergy();
      }
    });
  };

  const floatMarkImpl = (x: number, y: number, kind: FloatMarkKind) => {
    if (off()) {
      return;
    }
    const n = deps.doc.createElement("span");
    n.className = `r3-mark r3-mark--${kind}`;
    n.style.left = `${x}px`;
    n.style.top = `${y}px`;
    n.innerHTML =
      kind === "heart"
        ? '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>'
        : '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8Z"/></svg>';
    deps.doc.body.append(n);
    trackEffect(
      n,
      n.animate(
        [
          { transform: "translate(-50%, -50%) scale(.4)", opacity: 0 },
          { transform: "translate(-50%, -90%) scale(1.05)", opacity: 1, offset: 0.3 },
          { transform: "translate(-50%, -260%) scale(.9)", opacity: 0 },
        ],
        { duration: 1400, easing: "cubic-bezier(.2,.8,.3,1)" },
      ),
    );
  };

  const nearBuddy = (x: number, y: number) => {
    const b = deps.doc.querySelector<HTMLElement>(".pinkie-buddy");
    if (!b) {
      return;
    }
    const r = b.getBoundingClientRect();
    const dx = Math.max(r.left - x, 0, x - r.right);
    const dy = Math.max(r.top - y, 0, y - r.bottom);
    const near = Math.hypot(dx, dy) < NEAR_PX;
    if (nearBuddyNode && nearBuddyNode !== b) {
      nearBuddyNode.classList.remove("is-near");
    }
    nearBuddyNode = b;
    b.classList.toggle("is-near", near);
    const over = dx === 0 && dy === 0;
    if (over && deps.now() - lastHeart > HEART_GAP_MS && b.dataset.state !== "sleepy") {
      lastHeart = deps.now();
      floatMarkImpl(r.left + r.width * 0.5, r.top + r.height * 0.18, "heart");
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (off() || event.pointerType === "touch") {
      return;
    }
    moveEvent = event;
    if (movePending) {
      return;
    }
    movePending = true;
    trackedRaf(() => {
      movePending = false;
      const e = moveEvent;
      if (!e) {
        return;
      }
      const c = deps.doc.querySelector(".card.chat");
      if (!c) {
        return;
      }
      const r = c.getBoundingClientRect();
      const inside =
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      pointerState = inside ? { x: e.clientX - r.left, y: e.clientY - r.top, t: deps.now() } : null;
      nearBuddy(e.clientX, e.clientY);
    });
  };

  const onInput = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (off() || !target?.closest?.(".agent-chat__composer-combobox textarea")) {
      return;
    }
    energyState.energy = Math.min(1, energyState.energy + ENERGY_PER_INPUT);
    kickEnergy();
  };

  const flyAwayImpl = () => {
    if (off()) {
      return;
    }
    const ta = deps.doc.querySelector<HTMLTextAreaElement>(
      ".agent-chat__composer-combobox textarea",
    );
    const text = ta?.value.trim();
    if (!ta || !text) {
      return;
    }
    const r = ta.getBoundingClientRect();
    const cs = getComputedStyle(ta);
    const ghost = deps.doc.createElement("div");
    ghost.className = "r3-ghost";
    ghost.textContent = text;
    Object.assign(ghost.style, {
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      font: cs.font,
      lineHeight: cs.lineHeight,
      padding: cs.padding,
    });
    deps.doc.body.append(ghost);
    lastSendAt = deps.now();
    energyState.energy = ENERGY_ON_SEND;
    kickEnergy();
    trackEffect(
      ghost,
      ghost.animate(
        [
          { transform: "translate3d(0, 0, 0) scale(1)", opacity: 0.34, filter: "blur(0px)" },
          {
            transform: "translate3d(8px, -10px, 0) scale(0.99)",
            opacity: 0.12,
            filter: "blur(3px)",
            offset: 0.45,
          },
          { transform: "translate3d(14px, -20px, 0) scale(0.98)", opacity: 0, filter: "blur(7px)" },
        ],
        { duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
      ),
    );
  };

  const markSend = () => {
    const ta = deps.doc.querySelector<HTMLTextAreaElement>(
      ".agent-chat__composer-combobox textarea",
    );
    if (ta?.value.trim()) {
      lastSendAt = deps.now();
    }
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      runningFn()
    ) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest?.(".agent-chat__composer-combobox textarea")) {
      markSend();
      flyAwayImpl();
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest?.(".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)")) {
      markSend();
      flyAwayImpl();
    }
  };

  const onVisibilityChange = () => {
    if (!deps.doc.hidden) {
      kickEnergy();
    }
  };

  const watchThread = () => {
    const next =
      deps.doc.querySelector(".chat-thread-inner") ?? deps.doc.querySelector(".chat-thread");
    if (next === thread) {
      return;
    }
    threadObserver?.disconnect();
    thread = next;
    settledAt = deps.now() + SETTLE_MS;
    if (!thread) {
      return;
    }
    threadObserver = deps.observe(thread, { childList: true }, (records) => {
      if (bubbleEntranceOff()) {
        return;
      }
      const now = deps.now();
      const added: Element[] = [];
      let removedUser = false;
      let removedStreamingAssistant = false;
      for (const r of records) {
        for (const n of Array.from(r.removedNodes ?? [])) {
          if (n.nodeType !== 1) {
            continue;
          }
          const el = n as Element;
          if (!el.classList.contains("chat-group")) {
            continue;
          }
          if (el.classList.contains("user")) {
            removedUser = true;
          } else if (
            el.classList.contains("assistant") &&
            Boolean(el.querySelector(".chat-bubble.streaming"))
          ) {
            removedStreamingAssistant = true;
          }
        }
        for (const n of Array.from(r.addedNodes)) {
          if (n.nodeType === 1 && (n as Element).classList.contains("chat-group")) {
            added.push(n as Element);
          }
        }
      }
      if (!added.length || added.length > 2) {
        return;
      }
      const freshTurn = now - lastSendAt <= SEND_WINDOW_MS;
      if (now < settledAt && !freshTurn) {
        return;
      }
      for (const g of added) {
        const isUser = g.classList.contains("user");
        if (isUser) {
          const text = (g.textContent ?? "").trim();
          const isDurableSwap =
            removedUser ||
            (Boolean(text) &&
              text === lastAnimatedUserText &&
              now - lastAnimatedUserAt <= RECONCILE_WINDOW_MS &&
              lastSendAt <= lastAnimatedUserAt);
          if (isDurableSwap) {
            g.classList.add("r3-settled");
            animatedGroups.add(g);
            trackedTimeout(() => {
              animatedGroups.delete(g);
              g.classList.remove("r3-settled");
            }, SETTLED_CLASS_MS);
            continue;
          }
          lastAnimatedUserText = text;
          lastAnimatedUserAt = now;
        } else if (g.classList.contains("assistant") && removedStreamingAssistant) {
          g.classList.add("r3-settled");
          animatedGroups.add(g);
          trackedTimeout(() => {
            animatedGroups.delete(g);
            g.classList.remove("r3-settled");
          }, SETTLED_CLASS_MS);
          continue;
        }
        const cls = isUser ? "r3-in--user" : "r3-in--assistant";
        g.classList.add("r3-in", cls);
        animatedGroups.add(g);
        trackedTimeout(() => {
          animatedGroups.delete(g);
          g.classList.remove("r3-in", cls);
        }, IN_CLASS_MS);
      }
    });
  };

  const sheenImpl = () => {
    const groups = deps.doc.querySelectorAll(
      ".chat-thread .chat-group.assistant:not(.chat-group--timeline-step) .chat-bubble:not(.chat-bubble--tool-shell)",
    );
    const b = groups[groups.length - 1];
    if (!b || off()) {
      return;
    }
    b.classList.remove("r3-sheen");
    void (b as HTMLElement).offsetWidth;
    b.classList.add("r3-sheen");
    animatedGroups.add(b);
    trackedTimeout(() => {
      animatedGroups.delete(b);
      b.classList.remove("r3-sheen");
    }, SHEEN_CLASS_MS);
  };

  const tick = () => {
    if (suspended) {
      return;
    }
    watchThread();
    fixRecentBold(deps.doc, RECENT_BOLD_LIMIT);
    const run = runningFn();
    if (wasRunning && !run) {
      trackedTimeout(sheenImpl, SHEEN_DELAY_MS);
    }
    wasRunning = run;
  };

  const start = () => {
    suspended = false;
    deps.doc.addEventListener("pointermove", onPointerMove as EventListener, { passive: true });
    deps.doc.addEventListener("input", onInput, true);
    deps.doc.addEventListener("keydown", onKeydown as EventListener, true);
    deps.doc.addEventListener("pointerdown", onPointerDown as EventListener, true);
    deps.doc.addEventListener("visibilitychange", onVisibilityChange);
    watchThread();
    if (deps.poll) {
      deps.poll(tick, 300);
    }
  };

  const dispose = () => {
    suspended = true;
    deps.doc.removeEventListener("pointermove", onPointerMove as EventListener);
    deps.doc.removeEventListener("input", onInput, true);
    deps.doc.removeEventListener("keydown", onKeydown as EventListener, true);
    deps.doc.removeEventListener("pointerdown", onPointerDown as EventListener, true);
    deps.doc.removeEventListener("visibilitychange", onVisibilityChange);
    threadObserver?.disconnect();
    threadObserver = null;
    thread = null;
    if (energyRaf) {
      deps.cancelAnimationFrame(energyRaf);
      energyRaf = 0;
    }
    for (const handle of rafHandles) {
      deps.cancelAnimationFrame(handle);
    }
    rafHandles.clear();
    for (const handle of timeoutHandles) {
      deps.clearTimeout(handle);
    }
    timeoutHandles.clear();
    for (const group of animatedGroups) {
      group.classList.remove("r3-in", "r3-in--user", "r3-in--assistant", "r3-settled", "r3-sheen");
    }
    animatedGroups.clear();
    lastSendAt = Number.NEGATIVE_INFINITY;
    lastAnimatedUserText = "";
    lastAnimatedUserAt = Number.NEGATIVE_INFINITY;
    for (const [effect, animation] of transientEffects) {
      animation.cancel();
      effect.remove();
    }
    transientEffects.clear();
    energyState.energy = 0;
    movePending = false;
    moveEvent = null;
    wasRunning = false;
    nearBuddyNode?.classList.remove("is-near");
    nearBuddyNode = null;
    pointerState = null;
  };

  return {
    get energy() {
      return energyState.energy;
    },
    get pointer() {
      return pointerState;
    },
    setPointer(value) {
      pointerState = value;
    },
    sheen: sheenImpl,
    floatMark: floatMarkImpl,
    flyAway: flyAwayImpl,
    fixBold: (box: Element) => fixBold(box, deps.doc),
    fixRecentBold: () => fixRecentBold(deps.doc, RECENT_BOLD_LIMIT),
    tick,
    start,
    dispose,
  };
}
