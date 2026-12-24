/**
 * K6 metre-cat boot: native replacement for the pixel-cat half of super-pinkie
 * `ui/injections/laolao-metre-cat.js` (the cat that sits on the composer's top edge).
 *
 * Thin controller over the already-merged pure modules: `metre-cat`
 * (`stateFor` / `frameIndex`) decides the state and frame, `metre-cat-frames`
 * supplies the sprite data and `draw`. This file only adds the DOM perch, the
 * single timer and the event wiring (`pinkie:run-view`, `pinkie:metre-tap`,
 * `pinkie:night`, `pinkie:motion-change`, `laolao:modechange`, visibility).
 *
 * Not in this unit: the memory chip and its popover (they need the legacy
 * sidebar's gateway RPC); the legacy injection keeps them if it is loaded.
 *
 * Inert when the legacy injection is loaded: the decision waits until
 * DOMContentLoaded has really fired (module/defer scripts run while readyState
 * is already "interactive", so that alone is not enough), by which time every
 * deferred injection has run, and backs off if `window.__pinkieMetreCat` or a
 * foreign `.pk-metre-perch` exists. `mountPerch` re-checks for a foreign perch
 * right before appending, so no ordering can mount two cats.
 * Publishes only the existing __pinkieMetreCat contract for native ownership.
 * Its memory getter reads the separate native memory controller, without issuing RPCs.
 *
 * Source: ui/injections/laolao-metre-cat.js
 */
import { ACTS, STATES, draw, type CatFrame } from "./metre-cat-frames/index.ts";
import { frameIndex, stateFor, SLEEP_AFTER_MS, type RunViewDetail } from "./metre-cat/index.ts";
import type { MetreCatMemoryApi, MetreMemoryStats } from "./metre-cat/metre-cat-memory-boot.ts";

const SCALE = 2;
const TICK_MS = 125;
const BEAT_MS = 60_000 / 72;
const DONE_MS = 3000;
const LIVELY_MS = 60_000;
const ACT_GAP: [number, number] = [2000, 3000];
const ACT_GAP_UNWATCHED: [number, number] = [20_000, 20_000];
const HOST = ".agent-chat__composer-combobox";
const LEGACY = "__pinkieMetreCat";
const nativeOwners = new WeakMap<object, () => MetreCatCompat>();

export interface MetreCatCompat {
  readonly stateFor: typeof stateFor;
  readonly frameIndex: typeof frameIndex;
  readonly SLEEP_AFTER_MS: number;
  readonly state: string;
  readonly memory: MetreMemoryStats;
  paint(): void;
}

/** A native alias is not a legacy owner of the separate memory chip. */
export function isNativeMetreCatOwner(target: object): boolean {
  const getter = nativeOwners.get(target);
  return Boolean(getter && Object.getOwnPropertyDescriptor(target, LEGACY)?.get === getter);
}

interface ActSpec {
  name: string;
  from?: string;
  own?: boolean;
  cycles?: number;
  weight: number;
}
const ACT_SPECS: ActSpec[] = [
  { name: "look", from: "read", cycles: 2, weight: 3 },
  { name: "glance", from: "think", cycles: 1, weight: 2 },
  { name: "ears", from: "search", cycles: 2, weight: 2 },
  { name: "stroll", from: "exec", weight: 2 },
  { name: "flower", from: "done", cycles: 1, weight: 1 },
  { name: "nod", own: true, cycles: 4, weight: 3 },
  { name: "groom", own: true, cycles: 2, weight: 2 },
  { name: "swish", own: true, cycles: 2, weight: 3 },
];

interface Def {
  fps: number;
  frames: CatFrame[];
}

export interface MetreCatTarget {
  document: Document;
  addEventListener(
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ): void;
  matchMedia?: (query: string) => { matches: boolean };
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  [key: string]: unknown;
}

/** App motion is authoritative once its bridge is available; the OS is only a fallback. */
export function metreCatReducedMotion(target: MetreCatTarget): boolean {
  if (target.document.documentElement.hasAttribute("data-pinkie-reduce-motion")) {
    return true;
  }
  const motion = Reflect.get(target, "__pinkieMotion") as { readonly reduce?: boolean } | undefined;
  return typeof motion?.reduce === "boolean"
    ? motion.reduce
    : Boolean(target.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export interface MetreCatBoot {
  /** Current animation state name (for tests and shots). */
  readonly state: string;
  paint(): void;
  dispose(): void;
}

export function startMetreCat(
  target: MetreCatTarget,
  random: () => number = Math.random,
  now: () => number = Date.now,
): MetreCatBoot | null {
  const doc = target.document;
  if (Object.hasOwn(target, LEGACY) || doc.querySelector(".pk-metre-perch")) {
    return null;
  }
  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const reduced = () => metreCatReducedMotion(target);
  const dark = () => root.hasAttribute("data-pinkie-night") || root.dataset.theme === "dark";

  let canvas: HTMLCanvasElement | null = null;
  let perch: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  let tick = 0;
  let stride = 1;
  let state = "idle";
  let lastDrawn = "";
  let idleSince = now();
  let blinkAt: number | null = null;
  let nextBlink = 0;
  let nextAct = now() + 2500;
  let detail: RunViewDetail = {};
  let doneUntil = 0;
  let lastInput = now();
  let perchX = 0;
  let facing: "left" | "right" = "left";
  let idleAct: { name: string; def: Def; start: number; len: number } | null = null;
  const sprites = new WeakMap<CatFrame, { light?: HTMLCanvasElement; dark?: HTMLCanvasElement }>();

  const lively = (t: number) => t - Math.max(lastInput, idleSince) < LIVELY_MS;
  const blinkGap = (t: number) => (lively(t) ? 6000 + random() * 4000 : 20_000 + random() * 10_000);

  function mountPerch(): boolean {
    if (stopped || !isMetre()) {
      return false;
    }
    const host = doc.querySelector(HOST);
    if (!host) {
      return false;
    }
    const foreign = [...doc.querySelectorAll(".pk-metre-perch")].some((el) => el !== perch);
    if (foreign) {
      // Another cat (legacy injection) owns the composer: stand down for good.
      stop();
      return false;
    }
    if (perch?.isConnected && perch.parentElement === host) {
      return true;
    }
    if (!perch) {
      perch = doc.createElement("span");
      perch.className = "pk-metre-perch";
      perch.setAttribute("aria-hidden", "true");
      canvas = doc.createElement("canvas");
      canvas.className = "pk-metre-cat pk-metre-cat--perch";
      canvas.width = 16 * SCALE;
      canvas.height = 16 * SCALE;
      canvas.setAttribute("aria-hidden", "true");
      perch.append(canvas);
    }
    perch.style.transition = reduced() ? "" : "none";
    perch.style.transform = perchX ? `translateX(${perchX}px)` : "";
    host.append(perch);
    lastDrawn = "";
    return true;
  }

  function sprite(frame: CatFrame, isDark: boolean): HTMLCanvasElement {
    let entry = sprites.get(frame);
    if (!entry) {
      entry = {};
      sprites.set(frame, entry);
    }
    const key = isDark ? "dark" : "light";
    let image = entry[key];
    if (!image) {
      image = doc.createElement("canvas");
      image.width = 16 * SCALE;
      image.height = 16 * SCALE;
      const ctx = image.getContext("2d");
      if (ctx) {
        draw(ctx, frame, SCALE, { dark: isDark });
      }
      entry[key] = image;
    }
    return image;
  }

  function pickAct(): ActSpec {
    const total = ACT_SPECS.reduce((sum, act) => sum + act.weight, 0);
    let roll = random() * total;
    for (const act of ACT_SPECS) {
      roll -= act.weight;
      if (roll < 0) {
        return act;
      }
    }
    return ACT_SPECS[0];
  }

  function startAct(t: number, pick?: ActSpec): void {
    const act = pick ?? pickAct();
    const def = (act.own ? ACTS[act.name] : STATES[act.from ?? ""]) as Def | undefined;
    const gap = lively(t) ? ACT_GAP : ACT_GAP_UNWATCHED;
    nextAct = t + gap[0] + random() * gap[1];
    if (!def) {
      return;
    }
    let len = Math.ceil((def.frames.length * (act.cycles || 1) * 8) / def.fps);
    if (act.name === "stroll") {
      const host = perch?.parentElement;
      if (!perch || !host) {
        return;
      }
      const room = Math.max(0, Math.min(160, host.clientWidth * 0.35));
      if (room < 24) {
        return;
      }
      const back = perchX < -8 && random() < 0.6;
      const to = back ? 0 : -Math.round(24 + random() * (room - 24));
      const dist = Math.abs(to - perchX);
      if (dist < 12) {
        return;
      }
      const ms = Math.round(dist * 26);
      facing = to < perchX ? "left" : "right";
      perch.style.transition = `transform ${ms}ms linear`;
      perch.style.transform = to ? `translateX(${to}px)` : "translateX(0)";
      perchX = to;
      len = Math.ceil(ms / TICK_MS);
    }
    idleAct = { name: act.name, def, start: tick, len };
  }

  function actFrame(): { index: number; def: Def } | null {
    if (!idleAct) {
      return null;
    }
    const def = idleAct.def;
    const step =
      idleAct.name === "nod"
        ? Math.floor(((now() % BEAT_MS) / BEAT_MS) * def.frames.length)
        : Math.floor(((tick - idleAct.start) * def.fps) / 8);
    return { index: step % def.frames.length, def };
  }

  function paint(force = false): void {
    if (!canvas?.isConnected) {
      return;
    }
    let def = (STATES[state] ?? STATES.idle) as Def;
    let index = frameIndex(state, def, tick, reduced(), blinkAt);
    const act = state === "idle" && !reduced() ? actFrame() : null;
    if (act) {
      def = act.def;
      index = act.index;
    }
    const flip = facing === "right" ? 1 : 0;
    const sig = `${state}:${act ? idleAct?.name : ""}:${index}:${dark() ? 1 : 0}:${flip}`;
    if (!force && sig === lastDrawn) {
      return;
    }
    lastDrawn = sig;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sprite(def.frames[index], dark()), 0, 0);
    canvas.dataset.state = state;
    canvas.dataset.facing = flip ? "right" : "left";
    canvas.title = (STATES[state] ?? STATES.idle).label;
  }

  function setState(next: string): void {
    if (next === state) {
      return;
    }
    state = next;
    tick = 0;
    blinkAt = null;
    nextBlink = now() + blinkGap(now());
    paint(true);
  }

  let stopped = false;
  function stop(): void {
    if (stopped) {
      return;
    }
    stopped = true;
    halt();
    for (const off of offs.splice(0)) {
      off();
    }
    perch?.remove();
    if (isNativeMetreCatOwner(target)) {
      Reflect.deleteProperty(target, LEGACY);
    }
    nativeOwners.delete(target);
  }

  function halt(): void {
    target.clearTimeout(timer || undefined);
    timer = 0;
  }
  function kick(): void {
    if (!timer && !doc.hidden && !stopped) {
      timer = target.setTimeout(loop, 0);
    }
  }

  function loop(): void {
    timer = 0;
    if (stopped || doc.hidden || !mountPerch()) {
      return;
    }
    const t = now();
    let next = stateFor(detail, t, idleSince);
    if (doneUntil > t && next === "idle") {
      next = "done";
    }
    if (next !== "idle") {
      idleAct = null;
    }
    setState(next);
    tick += stride;
    if (state === "idle") {
      const idle = STATES.idle as Def;
      if (blinkAt != null && tick - blinkAt >= (idle.frames.length * 8) / idle.fps) {
        blinkAt = null;
      }
      if (idleAct && tick - idleAct.start >= idleAct.len) {
        idleAct = null;
      }
      if (!reduced() && !idleAct && blinkAt == null && t >= nextAct) {
        startAct(t);
      }
      if (!idleAct && blinkAt == null && t >= nextBlink) {
        blinkAt = tick;
        nextBlink = t + blinkGap(t);
      }
    }
    paint();
    if (reduced()) {
      return;
    }
    const fps = (STATES[state] as Def | undefined)?.fps || 0;
    const moving = idleAct || blinkAt != null || (state !== "idle" && fps > 0);
    const wake = Math.min(nextBlink, nextAct, idleSince + SLEEP_AFTER_MS);
    const playing = idleAct ? idleAct.def : ((STATES[state] ?? STATES.idle) as Def);
    stride = Math.max(1, Math.floor(8 / Math.min(8, playing.fps || 8)));
    if (idleAct?.name === "stroll") {
      stride = 1;
    }
    if (moving) {
      timer = target.setTimeout(loop, TICK_MS * stride);
    } else if (state === "idle") {
      stride = 1;
      timer = target.setTimeout(loop, Math.max(250, wake - t));
    }
  }

  const on = (type: string, fn: EventListener, opts?: AddEventListenerOptions) => {
    target.addEventListener(type, fn, opts);
    return () => target.removeEventListener(type, fn, opts);
  };
  const offs: Array<() => void> = [];
  offs.push(
    on("pinkie:run-view", ((event: CustomEvent<RunViewDetail>) => {
      if (!isMetre()) {
        return;
      }
      const d = event.detail ?? {};
      detail = d;
      const t = now();
      if (d.live?.active || d.kind !== "idle") {
        idleSince = t;
      }
      if (d.kind === "done" && !doneUntil) {
        doneUntil = t + DONE_MS;
      }
      if (d.kind !== "done" && d.kind !== "idle") {
        doneUntil = 0;
      }
      if (mountPerch()) {
        if (stateFor(detail, t, idleSince) !== state) {
          halt();
        }
        kick();
      }
    }) as EventListener),
    on("pinkie:metre-tap", () => {
      if (state !== "idle" || reduced() || idleAct?.name === "stroll") {
        return;
      }
      blinkAt = null;
      startAct(now(), { name: "perk", own: true, cycles: 1, weight: 0 });
      halt();
      kick();
    }),
    on("laolao:modechange", () => {
      if (isMetre()) {
        lastDrawn = "";
        kick();
      } else {
        halt();
      }
    }),
  );
  // visibilitychange is dispatched by the document (legacy cat contract).
  const onVisibility = () => {
    if (doc.hidden) {
      halt();
    } else {
      lastDrawn = "";
      kick();
    }
  };
  doc.addEventListener("visibilitychange", onVisibility);
  offs.push(() => doc.removeEventListener("visibilitychange", onVisibility));
  for (const type of ["pinkie:motion-change", "pinkie:night"]) {
    offs.push(
      on(type, () => {
        lastDrawn = "";
        halt();
        kick();
      }),
    );
  }
  const noticeInput = () => {
    const t = now();
    const away = t - lastInput >= LIVELY_MS;
    if (t - lastInput < 1000) {
      return;
    }
    lastInput = t;
    if (!away || idleAct || blinkAt != null || !timer) {
      return;
    }
    nextAct = Math.min(nextAct, t + ACT_GAP[0] + random() * ACT_GAP[1]);
    nextBlink = Math.min(nextBlink, t + 6000 + random() * 4000);
    halt();
    kick();
  };
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel"]) {
    offs.push(on(type, noticeInput, { capture: true, passive: true }));
  }

  const compat: MetreCatCompat = Object.freeze({
    stateFor,
    frameIndex,
    SLEEP_AFTER_MS,
    get state() {
      return state;
    },
    get memory() {
      const api = (target.Pinkie as { metreCatMemory?: MetreCatMemoryApi } | undefined)
        ?.metreCatMemory;
      return (
        api?.getMemory() ?? {
          count: null,
          key: "",
          folder: "",
          name: "",
          byCategory: {},
          known: 0,
        }
      );
    },
    paint: () => {
      if (!stopped) {
        paint(true);
      }
    },
  });
  const getter = () => compat;
  nativeOwners.set(target, getter);
  Object.defineProperty(target, LEGACY, {
    get: getter,
    set: () => {},
    enumerable: true,
    configurable: true,
  });
  nextBlink = now() + blinkGap(now());
  kick();
  return {
    get state() {
      return state;
    },
    paint: compat.paint,
    dispose: stop,
  };
}

/**
 * Decides after DOMContentLoaded (after deferred legacy injections). Module and defer
 * scripts run while readyState is already "interactive", so only "complete" starts at once;
 * otherwise wait for DOMContentLoaded (with a load fallback), starting exactly once.
 */
export function installMetreCat(
  target: MetreCatTarget = globalThis as unknown as MetreCatTarget,
): () => void {
  const doc = target.document;
  if (!doc) {
    return () => {};
  }
  let boot: { dispose(): void } | null = null;
  if (doc.readyState === "complete") {
    boot = startMetreCat(target);
    return () => boot?.dispose();
  }
  let started = false;
  const go = () => {
    if (started) {
      return;
    }
    started = true;
    doc.removeEventListener("DOMContentLoaded", go);
    target.removeEventListener("load", go);
    boot = startMetreCat(target);
  };
  doc.addEventListener("DOMContentLoaded", go);
  target.addEventListener("load", go);
  return () => {
    started = true;
    doc.removeEventListener("DOMContentLoaded", go);
    target.removeEventListener("load", go);
    boot?.dispose();
  };
}
