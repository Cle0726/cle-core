/**
 * Distraction-free immersion interactions, ported to typed, dependency-
 * injected functions. Nothing here runs on import: a host assembles a
 * controller with `createImmersionController` and explicitly calls
 * `attach()` to wire listeners and `tick()` on its own polling cadence to
 * drive the thread-watching and sheen effects (no DOM-mutation watcher is
 * used — added chat groups are detected by diffing the thread's children
 * on each `tick`).
 */

export type ImmersionMode = "chat" | "project" | "thinking" | "learning" | "unrestricted";

const IMMERSION_MODES: readonly ImmersionMode[] = [
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
];

export interface ImmersionOffDeps {
  documentElement: HTMLElement;
  matchMedia: (query: string) => MediaQueryList;
}

/** True when immersion effects should stay quiet: reduced motion, or an explicit opt-out attribute on the root element. */
export function isImmersionOff(deps: ImmersionOffDeps): boolean {
  const { documentElement, matchMedia } = deps;
  return (
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    documentElement.hasAttribute("data-r2-off") ||
    documentElement.hasAttribute("data-laolao-plain-composer")
  );
}

/** Reads the active mode off the root element, falling back to "chat" for an unrecognized or missing value. */
export function currentImmersionMode(documentElement: HTMLElement): ImmersionMode {
  const mode = documentElement.getAttribute("data-laolao-mode");
  return (IMMERSION_MODES as readonly string[]).includes(mode ?? "")
    ? (mode as ImmersionMode)
    : "chat";
}

// ---------------------------------------------------------------------------
// Typing energy: a decaying value the ambient background reads to animate
// slightly faster while the user is actively typing.
// ---------------------------------------------------------------------------

export interface ImmersionEnergyState {
  energy: number;
}

export function createImmersionEnergyState(): ImmersionEnergyState {
  return { energy: 0 };
}

/** Decays energy toward zero by one frame step. Returns true while decay should keep being driven. */
export function decayImmersionEnergy(state: ImmersionEnergyState): boolean {
  if (state.energy > 0.002) {
    state.energy *= 0.955;
    return true;
  }
  state.energy = 0;
  return false;
}

export function bumpImmersionEnergy(state: ImmersionEnergyState, amount: number): void {
  state.energy = Math.min(1, state.energy + amount);
}

// ---------------------------------------------------------------------------
// Pointer / buddy proximity
// ---------------------------------------------------------------------------

export interface ImmersionPointerState {
  x: number;
  y: number;
  t: number;
}

/** Pointer position relative to `card`, or null when the pointer is outside it. */
export function computeCardRelativePointer(
  card: Element,
  clientX: number,
  clientY: number,
  now: number,
): ImmersionPointerState | null {
  const r = card.getBoundingClientRect();
  const inside = clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  return inside ? { x: clientX - r.left, y: clientY - r.top, t: now } : null;
}

export interface BuddyProximity {
  near: boolean;
  over: boolean;
}

/** Whether the pointer is near (within `threshold` px) or directly over the buddy's bounding box. */
export function computeBuddyProximity(
  buddyRect: DOMRect,
  clientX: number,
  clientY: number,
  threshold = 70,
): BuddyProximity {
  const dx = Math.max(buddyRect.left - clientX, 0, clientX - buddyRect.right);
  const dy = Math.max(buddyRect.top - clientY, 0, clientY - buddyRect.bottom);
  return { near: Math.hypot(dx, dy) < threshold, over: dx === 0 && dy === 0 };
}

export function shouldFloatHeart(lastHeartAt: number, now: number, cooldownMs = 5000): boolean {
  return now - lastHeartAt > cooldownMs;
}

// ---------------------------------------------------------------------------
// Floating marks (heart / sparkle) and the composer-text fly-away
// ---------------------------------------------------------------------------

export type FloatMarkKind = "heart" | "sparkle";

const FLOAT_MARK_ICONS: Record<FloatMarkKind, string> = {
  heart:
    '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>',
  sparkle:
    '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8Z"/></svg>',
};

/** Appends a floating heart/sparkle mark at `(x, y)` in `body` and removes it once its rise-and-fade animation finishes. */
export function floatMark(
  document: Document,
  body: HTMLElement,
  x: number,
  y: number,
  kind: FloatMarkKind,
): void {
  const mark = document.createElement("span");
  mark.className = `r3-mark r3-mark--${kind}`;
  mark.style.left = `${x}px`;
  mark.style.top = `${y}px`;
  mark.innerHTML = FLOAT_MARK_ICONS[kind];
  body.append(mark);
  mark
    .animate(
      [
        { transform: "translate(-50%, -50%) scale(.4)", opacity: 0 },
        { transform: "translate(-50%, -90%) scale(1.05)", opacity: 1, offset: 0.3 },
        { transform: "translate(-50%, -260%) scale(.9)", opacity: 0 },
      ],
      { duration: 1400, easing: "cubic-bezier(.2,.8,.3,1)" },
    )
    .finished.finally(() => mark.remove());
}

export interface FlyAwayDeps {
  document: Document;
  textarea: HTMLTextAreaElement;
}

/** Fades the composer's current text upward and out, leaving the textarea untouched. Returns false when there was nothing to send. */
export function flyAwayComposerText(deps: FlyAwayDeps): boolean {
  const { document, textarea } = deps;
  const text = textarea.value.trim();
  if (!text) {
    return false;
  }

  const r = textarea.getBoundingClientRect();
  const cs = getComputedStyle(textarea);
  const ghost = document.createElement("div");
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
  document.body.append(ghost);
  ghost
    .animate(
      [
        { transform: "translateY(0)", opacity: 0.55, filter: "blur(0)" },
        { transform: "translateY(-36px)", opacity: 0, filter: "blur(1.5px)" },
      ],
      { duration: 380, easing: "cubic-bezier(.25,.8,.3,1)" },
    )
    .finished.finally(() => ghost.remove());
  return true;
}

// ---------------------------------------------------------------------------
// Thread watching: detects newly added chat groups by diffing children on
// each poll tick, and the sheen sweep once a reply finishes streaming.
// ---------------------------------------------------------------------------

export interface ThreadWatchState {
  thread: Element | null;
  knownChildren: Set<Element>;
  settledAt: number;
}

export function createThreadWatchState(): ThreadWatchState {
  return { thread: null, knownChildren: new Set(), settledAt: 0 };
}

export interface ThreadWatchResult {
  addedGroups: Element[];
}

/**
 * Advances the thread watch by one poll tick. On a thread swap (new
 * container, e.g. a session switch) it resets tracking and reports no
 * additions. Otherwise it reports `.chat-group` children not seen on a
 * prior tick, unless more than two appear at once (a bulk history load),
 * which is treated the same as a swap.
 */
export function tickThreadWatch(
  state: ThreadWatchState,
  nextThread: Element | null,
  now: number,
): ThreadWatchResult {
  if (nextThread !== state.thread) {
    state.thread = nextThread;
    state.knownChildren = new Set(nextThread ? Array.from(nextThread.children) : []);
    state.settledAt = now + 1200;
    return { addedGroups: [] };
  }
  if (!state.thread || now < state.settledAt) {
    return { addedGroups: [] };
  }

  const currentChildren = Array.from(state.thread.children);
  const added = currentChildren.filter(
    (child) => !state.knownChildren.has(child) && child.classList.contains("chat-group"),
  );
  for (const known of state.knownChildren) {
    if (!currentChildren.includes(known)) {
      state.knownChildren.delete(known);
    }
  }
  for (const child of currentChildren) {
    state.knownChildren.add(child);
  }
  if (added.length > 2) {
    return { addedGroups: [] };
  }
  return { addedGroups: added };
}

/** Marks a newly added chat group with its entrance class, then clears it after `clearAfterMs`. */
export function markGroupEntering(group: Element, isUser: boolean, clearAfterMs = 900): void {
  const variant = isUser ? "r3-in--user" : "r3-in--assistant";
  group.classList.add("r3-in", variant);
  setTimeout(() => group.classList.remove("r3-in", variant), clearAfterMs);
}

/** The most recent assistant reply bubble eligible for the completion sheen. */
export function latestAssistantBubble(root: ParentNode): Element | null {
  const bubbles = root.querySelectorAll(
    ".chat-thread .chat-group.assistant:not(.chat-group--timeline-step) .chat-bubble:not(.chat-bubble--tool-shell)",
  );
  return bubbles.length ? bubbles[bubbles.length - 1] : null;
}

/** Sweeps a one-shot sheen highlight across `bubble`, clearing it after `clearAfterMs`. */
export function applySheen(bubble: Element, clearAfterMs = 1500): void {
  bubble.classList.remove("r3-sheen");
  void (bubble as HTMLElement).offsetWidth;
  bubble.classList.add("r3-sheen");
  setTimeout(() => bubble.classList.remove("r3-sheen"), clearAfterMs);
}

// ---------------------------------------------------------------------------
// Bold-text repair: "**" glued to Chinese punctuation (e.g. "**【a】**：")
// fails Markdown's bold rule, so the model's own emphasis renders as literal
// asterisks. Only plain reply text is touched; code stays untouched.
// ---------------------------------------------------------------------------

const BOLD_PATTERN = /\*\*([^\s*](?:[^*\n]{0,158}?[^\s*])?)\*\*/g;

export function fixBoldText(document: Document, box: Element): void {
  if (!box.textContent?.includes("**")) {
    return;
  }

  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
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
    BOLD_PATTERN.lastIndex = 0;
    if (!BOLD_PATTERN.test(text)) {
      continue;
    }
    BOLD_PATTERN.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let at = 0;
    for (const match of text.matchAll(BOLD_PATTERN)) {
      if (match.index === undefined) {
        continue;
      }
      if (match.index > at) {
        frag.append(text.slice(at, match.index));
      }
      const strong = document.createElement("strong");
      strong.textContent = match[1];
      frag.append(strong);
      at = match.index + match[0].length;
    }
    if (at < text.length) {
      frag.append(text.slice(at));
    }
    node.replaceWith(frag);
  }
}

/** Applies {@link fixBoldText} to the last `lookback` reply text boxes under `root`. */
export function fixRecentBoldText(document: Document, root: ParentNode, lookback = 8): void {
  const boxes = root.querySelectorAll(".chat-thread .chat-group .chat-text");
  const start = Math.max(0, boxes.length - lookback);
  for (let i = start; i < boxes.length; i += 1) {
    fixBoldText(document, boxes[i]);
  }
}

// ---------------------------------------------------------------------------
// Controller: wires the above into live listeners. Nothing runs until the
// host calls `attach()`; `tick()` must be driven by the host's own polling
// loop (the original interaction ran this at a 300ms cadence).
// ---------------------------------------------------------------------------

export interface ImmersionController {
  readonly energy: number;
  readonly pointer: ImmersionPointerState | null;
  attach(): void;
  detach(): void;
  tick(now: number): void;
  flyAway(): boolean;
}

export interface CreateImmersionControllerOptions {
  document: Document;
  matchMedia: (query: string) => MediaQueryList;
  requestAnimationFrame: (callback: (time: number) => void) => number;
  now?: () => number;
}

export function createImmersionController(
  options: CreateImmersionControllerOptions,
): ImmersionController {
  const { document, matchMedia, requestAnimationFrame, now = () => performance.now() } = options;

  const energyState = createImmersionEnergyState();
  const threadWatch = createThreadWatchState();
  let pointerState: ImmersionPointerState | null = null;
  let lastHeartAt = 0;
  let wasRunning = false;
  let movePending = false;
  let energyDecayHandle = 0;

  const off = () => isImmersionOff({ documentElement: document.documentElement, matchMedia });
  const isRunning = () => Boolean(document.querySelector(".chat-send-btn--stop"));

  const kickEnergyDecay = () => {
    if (energyDecayHandle || document.hidden) {
      return;
    }
    energyDecayHandle = requestAnimationFrame(() => {
      energyDecayHandle = 0;
      if (decayImmersionEnergy(energyState)) {
        kickEnergyDecay();
      }
    });
  };

  const onPointerMove = (event: PointerEvent) => {
    if (off() || event.pointerType === "touch") {
      return;
    }
    if (movePending) {
      return;
    }
    movePending = true;
    requestAnimationFrame(() => {
      movePending = false;
      const card = document.querySelector(".card.chat");
      if (card) {
        pointerState = computeCardRelativePointer(card, event.clientX, event.clientY, now());
      }

      const buddy = document.querySelector<HTMLElement>(".pinkie-buddy");
      if (!buddy) {
        return;
      }
      const proximity = computeBuddyProximity(
        buddy.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      buddy.classList.toggle("is-near", proximity.near);
      if (
        proximity.over &&
        shouldFloatHeart(lastHeartAt, now()) &&
        buddy.dataset.state !== "sleepy" &&
        !off()
      ) {
        lastHeartAt = now();
        const r = buddy.getBoundingClientRect();
        floatMark(
          document,
          document.body,
          r.left + r.width * 0.5,
          r.top + r.height * 0.18,
          "heart",
        );
      }
    });
  };

  const onInput = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (off() || !target?.closest(".agent-chat__composer-combobox textarea")) {
      return;
    }
    bumpImmersionEnergy(energyState, 0.12);
    kickEnergyDecay();
  };

  const flyAway = (): boolean => {
    if (off()) {
      return false;
    }
    const textarea = document.querySelector<HTMLTextAreaElement>(
      ".agent-chat__composer-combobox textarea",
    );
    if (!textarea) {
      return false;
    }
    const sent = flyAwayComposerText({ document, textarea });
    if (sent) {
      energyState.energy = 0.6;
      kickEnergyDecay();
    }
    return sent;
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey
    ) {
      return;
    }
    if (isRunning()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest(".agent-chat__composer-combobox textarea")) {
      flyAway();
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest(".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)")) {
      flyAway();
    }
  };

  const onVisibilityChange = () => {
    if (!document.hidden) {
      kickEnergyDecay();
    }
  };

  const attach = () => {
    document.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("input", onInput, true);
    document.addEventListener("keydown", onKeydown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
  };

  const detach = () => {
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };

  const tick = (tickNow: number) => {
    const nextThread = document.querySelector(".chat-thread");
    const { addedGroups } = tickThreadWatch(threadWatch, nextThread, tickNow);
    if (!off()) {
      for (const group of addedGroups) {
        markGroupEntering(group, group.classList.contains("user"));
      }
    }
    fixRecentBoldText(document, document);

    const running = isRunning();
    if (wasRunning && !running) {
      setTimeout(() => {
        const bubble = latestAssistantBubble(document);
        if (bubble && !off()) {
          applySheen(bubble);
        }
      }, 260);
    }
    wasRunning = running;
  };

  return {
    get energy() {
      return energyState.energy;
    },
    get pointer() {
      return pointerState;
    },
    attach,
    detach,
    tick,
    flyAway,
  };
}
