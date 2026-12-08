/**
 * Metre 像素黑猫的薄控制器：输入框右上沿那一只（原 laolao-metre-cat.js 的猫本体部分）。
 *
 * 只做接线：状态判断用 ./metre-cat.ts 的 stateFor()/frameIndex()，帧数据和画法用
 * ../metre-cat-frames 的 STATES/ACTS/draw()。显式依赖注入，不往 window 上挂全局，
 * 不建 DOM 观察器；日夜/减少动效在每一拍直接读 <html> 属性，事件只用
 * pinkie:run-view / pinkie:night / pinkie:motion-change / pinkie:metre-tap / laolao:modechange。
 * 记忆芯片（pinkie.metre.memory）不在本控制器里。
 */
import {
  ACTS,
  draw,
  STATES,
  type CatActDef,
  type CatFrame,
  type CatStateDef,
} from "../metre-cat-frames/index.ts";
import { frameIndex, SLEEP_AFTER_MS, stateFor, type RunViewDetail } from "./metre-cat.ts";

const SCALE = 2;
const SIZE_PX = 16 * SCALE;
const TICK_MS = 125;
const BEAT_MS = 60_000 / 72;
const DONE_MS = 3000;
const LIVELY_MS = 60_000;
const ACT_GAP: readonly [number, number] = [2000, 3000];
const ACT_GAP_UNWATCHED: readonly [number, number] = [20_000, 20_000];
const PERCH_CLASS = "pk-metre-perch";
const CAT_CLASS = "pk-metre-cat pk-metre-cat--perch";

interface ActPick {
  name: string;
  from?: string;
  own?: boolean;
  cycles?: number;
  weight: number;
}

const ACT_PICKS: readonly ActPick[] = [
  { name: "look", from: "read", cycles: 2, weight: 3 },
  { name: "glance", from: "think", cycles: 1, weight: 2 },
  { name: "ears", from: "search", cycles: 2, weight: 2 },
  { name: "stroll", from: "exec", weight: 2 },
  { name: "flower", from: "done", cycles: 1, weight: 1 },
  { name: "nod", own: true, cycles: 4, weight: 3 },
  { name: "groom", own: true, cycles: 2, weight: 2 },
  { name: "swish", own: true, cycles: 2, weight: 3 },
];

type AnyDef = CatStateDef | CatActDef;

interface IdleAct {
  name: string;
  def: AnyDef;
  start: number;
  len: number;
}

export interface MetreCatDeps {
  doc: Document;
  win: Window;
  now: () => number;
  random: () => number;
  setTimeout: (handler: () => void, timeout: number) => number;
  clearTimeout: (id: number) => void;
}

export interface MetreCatController {
  start: () => void;
  dispose: () => void;
  /** 当前状态名（测试和调试用）。 */
  state: () => string;
  /** 强制重画一次。 */
  paint: () => void;
}

export function createMetreCat(deps: MetreCatDeps): MetreCatController {
  const { doc, win } = deps;
  const root = doc.documentElement;
  const motionQuery = win.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;

  let perch: HTMLElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let timer = 0;
  let tick = 0;
  let state = "idle";
  let lastDrawn = "";
  let idleSince = deps.now();
  let blinkAt: number | null = null;
  let nextBlink = 0;
  let detail: RunViewDetail = {};
  let doneUntil = 0;
  let idleAct: IdleAct | null = null;
  let nextAct = deps.now() + 2500;
  let perchX = 0;
  let facing: "left" | "right" = "left";
  let lastInput = deps.now();
  let stride = 1;
  let started = false;
  const cleanups: Array<() => void> = [];

  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";
  const reduced = (): boolean =>
    root.hasAttribute("data-pinkie-reduce-motion") || Boolean(motionQuery?.matches);
  const dark = (): boolean =>
    root.getAttribute("data-theme") === "dark" || root.hasAttribute("data-pinkie-night");

  const blinkGap = (now: number): number =>
    now - Math.max(lastInput, idleSince) < LIVELY_MS
      ? 6000 + deps.random() * 4000
      : 20_000 + deps.random() * 10_000;

  // 每一帧只画一次：缓存成小画布，之后每拍只是一次 drawImage。
  const sprites = new WeakMap<CatFrame, { dark?: HTMLCanvasElement; light?: HTMLCanvasElement }>();
  function sprite(frame: CatFrame, isDark: boolean): HTMLCanvasElement {
    let entry = sprites.get(frame);
    if (!entry) {
      entry = {};
      sprites.set(frame, entry);
    }
    const key = isDark ? "dark" : "light";
    let cached = entry[key];
    if (!cached) {
      cached = doc.createElement("canvas");
      cached.width = SIZE_PX;
      cached.height = SIZE_PX;
      const ctx = cached.getContext("2d");
      if (ctx) {
        draw(ctx, frame, SCALE, { dark: isDark });
      }
      entry[key] = cached;
    }
    return cached;
  }

  function mountPerch(): boolean {
    const host = doc.querySelector<HTMLElement>(".agent-chat__composer-combobox");
    if (!host || !isMetre()) {
      return false;
    }
    if (perch && perch.isConnected && perch.parentElement === host) {
      return true;
    }
    if (!perch) {
      perch = doc.createElement("span");
      perch.className = PERCH_CLASS;
      perch.setAttribute("aria-hidden", "true");
      canvas = doc.createElement("canvas");
      canvas.className = CAT_CLASS;
      canvas.width = SIZE_PX;
      canvas.height = SIZE_PX;
      canvas.setAttribute("aria-hidden", "true");
      perch.append(canvas);
    }
    perch.style.transition = "none";
    perch.style.transform = perchX ? `translateX(${perchX}px)` : "";
    host.append(perch);
    lastDrawn = "";
    return true;
  }

  function pickAct(): ActPick {
    const total = ACT_PICKS.reduce((sum, act) => sum + act.weight, 0);
    let roll = deps.random() * total;
    for (const act of ACT_PICKS) {
      roll -= act.weight;
      if (roll < 0) {
        return act;
      }
    }
    return ACT_PICKS[0];
  }

  function startAct(now: number, pick?: { name: string; own?: boolean; cycles?: number }): void {
    const chosen: ActPick | { name: string; own?: boolean; cycles?: number; from?: string } =
      pick ?? pickAct();
    const def: AnyDef | undefined = chosen.own
      ? ACTS[chosen.name]
      : STATES[(chosen as ActPick).from ?? ""];
    const gap = now - Math.max(lastInput, idleSince) < LIVELY_MS ? ACT_GAP : ACT_GAP_UNWATCHED;
    nextAct = now + gap[0] + deps.random() * gap[1];
    if (!def) {
      return;
    }
    let len = Math.ceil((def.frames.length * (chosen.cycles || 1) * 8) / def.fps);
    if (chosen.name === "stroll") {
      const host = perch?.parentElement;
      if (!perch || !host) {
        return;
      }
      const room = Math.max(0, Math.min(160, host.clientWidth * 0.35));
      if (room < 24) {
        return;
      }
      const target =
        perchX < -8 && deps.random() < 0.6 ? 0 : -Math.round(24 + deps.random() * (room - 24));
      const dist = Math.abs(target - perchX);
      if (dist < 12) {
        return;
      }
      const ms = Math.round(dist * 26);
      facing = target < perchX ? "left" : "right";
      perch.style.transition = `transform ${ms}ms linear`;
      perch.style.transform = target ? `translateX(${target}px)` : "translateX(0)";
      perchX = target;
      len = Math.ceil(ms / TICK_MS);
    }
    idleAct = { name: chosen.name, def, start: tick, len };
  }

  function actFrame(): { index: number; def: AnyDef } | null {
    if (!idleAct) {
      return null;
    }
    const def = idleAct.def;
    const step =
      idleAct.name === "nod"
        ? Math.floor(((deps.now() % BEAT_MS) / BEAT_MS) * def.frames.length)
        : Math.floor(((tick - idleAct.start) * def.fps) / 8);
    return { index: step % def.frames.length, def };
  }

  function paint(force = false): void {
    if (!canvas) {
      return;
    }
    let def: AnyDef = STATES[state] ?? STATES.idle;
    let index = frameIndex(state, def, tick, reduced(), blinkAt);
    const act = state === "idle" && !reduced() ? actFrame() : null;
    if (act && idleAct) {
      def = act.def;
      index = act.index;
    }
    const flip = facing === "right" ? 1 : 0;
    const sig = `${state}:${act && idleAct ? idleAct.name : ""}:${index}:${dark() ? 1 : 0}:${flip}`;
    if (!force && sig === lastDrawn) {
      return;
    }
    lastDrawn = sig;
    const label = (STATES[state] ?? STATES.idle).label;
    const image = sprite(def.frames[index], dark());
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    if (canvas.dataset.state !== state) {
      canvas.dataset.state = state;
    }
    const direction = flip ? "right" : "left";
    if (canvas.dataset.facing !== direction) {
      canvas.dataset.facing = direction;
    }
    if (canvas.title !== label) {
      canvas.title = label;
    }
  }

  function setState(next: string): void {
    if (next === state) {
      return;
    }
    state = next;
    tick = 0;
    blinkAt = null;
    nextBlink = deps.now() + blinkGap(deps.now());
    paint(true);
  }

  function halt(): void {
    if (timer) {
      deps.clearTimeout(timer);
      timer = 0;
    }
  }

  function kick(): void {
    if (!timer && !doc.hidden) {
      timer = deps.setTimeout(loop, 0);
    }
  }

  function loop(): void {
    timer = 0;
    mountPerch();
    if (doc.hidden || !isMetre() || !canvas || !canvas.isConnected) {
      return;
    }
    const now = deps.now();
    let next = stateFor(detail, now, idleSince);
    if (doneUntil > now && next === "idle") {
      next = "done";
    }
    if (next !== "idle") {
      idleAct = null;
    }
    setState(next);
    tick += stride;
    if (state === "idle") {
      const def = STATES.idle;
      if (blinkAt != null && def && tick - blinkAt >= (def.frames.length * 8) / def.fps) {
        blinkAt = null;
      }
      if (idleAct && tick - idleAct.start >= idleAct.len) {
        idleAct = null;
      }
      if (!reduced() && !idleAct && blinkAt == null && now >= nextAct) {
        startAct(now);
      }
      if (!idleAct && blinkAt == null && now >= nextBlink) {
        blinkAt = tick;
        nextBlink = now + blinkGap(now);
      }
    }
    paint();
    if (reduced()) {
      return;
    }
    const fps = STATES[state]?.fps || 0;
    const moving = Boolean(idleAct) || blinkAt != null || (state !== "idle" && fps > 0);
    const wake = Math.min(nextBlink, nextAct, idleSince + SLEEP_AFTER_MS);
    const playing: AnyDef | undefined = idleAct ? idleAct.def : STATES[state];
    stride = Math.max(1, Math.floor(8 / Math.min(8, playing?.fps || 8)));
    if (idleAct && idleAct.name === "stroll") {
      stride = 1;
    }
    if (moving) {
      timer = deps.setTimeout(loop, TICK_MS * stride);
    } else if (state === "idle") {
      stride = 1;
      timer = deps.setTimeout(loop, Math.max(250, wake - now));
    }
  }

  function listen<K extends string>(
    target: EventTarget,
    type: K,
    handler: (event: Event) => void,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, options);
    cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  function onRunView(event: Event): void {
    if (!isMetre()) {
      return;
    }
    const d = ((event as CustomEvent).detail ?? {}) as RunViewDetail;
    detail = d;
    const now = deps.now();
    if (d.live?.active || d.kind !== "idle") {
      idleSince = now;
    }
    if (d.kind === "done" && !doneUntil) {
      doneUntil = now + DONE_MS;
    }
    if (d.kind !== "done" && d.kind !== "idle") {
      doneUntil = 0;
    }
    if (mountPerch()) {
      if (stateFor(detail, now, idleSince) !== state) {
        halt();
      }
      kick();
    }
  }

  function onTap(): void {
    if (state !== "idle" || reduced() || (idleAct && idleAct.name === "stroll")) {
      return;
    }
    blinkAt = null;
    startAct(deps.now(), { name: "perk", own: true, cycles: 1 });
    halt();
    kick();
  }

  function noticeInput(): void {
    const now = deps.now();
    const away = now - lastInput >= LIVELY_MS;
    if (now - lastInput < 1000) {
      return;
    }
    lastInput = now;
    if (!away || idleAct || blinkAt != null || !timer) {
      return;
    }
    nextAct = Math.min(nextAct, now + ACT_GAP[0] + deps.random() * ACT_GAP[1]);
    nextBlink = Math.min(nextBlink, now + 6000 + deps.random() * 4000);
    halt();
    kick();
  }

  function refresh(): void {
    lastDrawn = "";
    halt();
    kick();
  }

  return {
    start() {
      if (started) {
        return;
      }
      started = true;
      listen(win, "pinkie:run-view", onRunView);
      listen(win, "pinkie:metre-tap", onTap);
      listen(win, "pinkie:motion-change", refresh);
      listen(win, "pinkie:night", refresh);
      listen(doc, "visibilitychange", () => {
        if (doc.hidden) {
          halt();
        } else {
          refresh();
        }
      });
      listen(win, "laolao:modechange", () => {
        if (isMetre()) {
          refresh();
        } else {
          halt();
        }
      });
      for (const type of ["pointerdown", "pointermove", "keydown", "wheel"]) {
        listen(win, type, noticeInput, { capture: true, passive: true });
      }
      if (isMetre() && mountPerch()) {
        kick();
      }
    },
    dispose() {
      halt();
      for (const cleanup of cleanups.splice(0)) {
        cleanup();
      }
      perch?.remove();
      perch = null;
      canvas = null;
      started = false;
    },
    state: () => state,
    paint: () => paint(true),
  };
}
