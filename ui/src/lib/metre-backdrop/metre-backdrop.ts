/* Metre 底部像素画带 —— DI 控制器层：画布挂载、量位置、节奏、点击波纹与灯状态过渡。
 * 所有全局能力（document / window / 时间 / 随机 / 定时器 / rAF / 会话数据 / 品牌页 / 舞台 / 观察器）由 deps 注入；
 * 模块加载零副作用，不读写任何全局挂钩。 */

import {
  CELL,
  RIPPLE_MS,
  RIPPLE_FRAME,
  STEP,
  buildScene,
  compose,
  lampStates,
  makeRipples,
  nearestSlot,
  type LampState,
  type Ripple,
  type Scene,
} from "./metre-backdrop-scene.ts";

export * from "./metre-backdrop-scene.ts";

export interface MetreBackdropDeps {
  doc: Document;
  win: Window;
  now: () => number;
  random: () => number;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (handle: ReturnType<typeof setTimeout> | null) => void;
  raf: (cb: () => void) => number;
  cancelRaf: (handle: number) => void;
  getSessions: () => unknown;
  getRunActive: () => boolean;
  isBrandOpen: () => boolean;
  getShell?: () => Element | null;
  stage?: { lowStaff: (canvas: HTMLCanvasElement | null, low: boolean) => void } | null;
  observeResize: (el: Element, cb: () => void) => () => void;
  observeDom: (
    el: Element,
    cb: () => void,
    opts: { attributes?: boolean; attributeFilter?: string[]; childList?: boolean },
  ) => () => void;
  emitTap?: (x: number, y: number) => void;
}

export interface MetreBackdrop {
  tap: (x: number, y: number) => boolean;
  preview: (list: LampState[] | null) => void;
  sync: () => void;
  attach: () => void;
  detach: () => void;
  destroy: () => void;
  readonly mounted: boolean;
  readonly running: boolean;
  readonly breathing: boolean;
  readonly step: number;
  readonly lamps: LampState[];
}

type Listener = [EventTarget, string, EventListener, boolean | AddEventListenerOptions];
type View = { cols: number; rows: number; cellDev: number; cellCss: number };
type SceneOptions = Parameters<typeof buildScene>[0];

const QUIET_HIT =
  'button, a, input, textarea, select, summary, label, [role="button"], [role="menu"], [role="dialog"], [role="listbox"], [contenteditable], .chat-text, .chat-group, .agent-chat__input, aside.sidebar, header.topbar, .pk-metre-board, .pk-metre-brand, [data-metre-pop], .laolao-menu, .pinkie-tray';
// 灯换状态时的过渡（毫秒，从换的那一刻算）：派出 = 先闪两下再亮稳；做完 = 一拍里分两档暗下去；出错 = 砖红闪两下。预览、减少动效时直接换
const LAMP_SEQ: Partial<Record<LampState, [LampState, number][]>> = {
  run: [
    ["run", 70],
    ["off", 160],
    ["run", 240],
    ["off", 380],
  ],
  done: [
    ["dim1", 280],
    ["dim2", 560],
  ],
  fail: [
    ["fail", 90],
    ["off", 190],
    ["fail", 280],
    ["off", 380],
  ],
};

export function createMetreBackdrop(deps: MetreBackdropDeps): MetreBackdrop {
  const { doc, win } = deps;
  const root = doc.documentElement;
  const BEAT = STEP * 2;
  const UNWATCHED_MS = 60_000;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let scene: Scene | null = null;
  let low: HTMLCanvasElement | null = null;
  let lowCtx: CanvasRenderingContext2D | null = null;
  let img: ImageData | null = null;
  let view: View | null = null;
  let sceneKey = "";
  let runActive = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let step = 0;
  let observed: Element | null = null;
  let lastStep = -1;
  let lampSig = "";
  let previewLamps: LampState[] | null = null;
  let prevTop = 0;
  let prevRip = false;
  let ripples: Ripple[] = [];
  let rippleTimer: ReturnType<typeof setTimeout> | null = null;
  let rippleRaf: number | null = null;
  let lastFrame = 0;
  let flashSlot = -1;
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let lastInput = deps.now();
  let lastBreath = -1;
  let timerLive = false;
  let realLamps: LampState[] | null = null;
  let lampTimer: ReturnType<typeof setTimeout> | null = null;
  const lampAnims = new Map<number, { to: LampState; t0: number }>();
  let syncTimer: ReturnType<typeof setTimeout> | null = null;
  let attached = false;
  let motionPreference: MediaQueryList | null = null;
  let disposeRoot: (() => void) | null = null;
  let disposeShell: (() => void) | null = null;
  let disposeResize: (() => void) | null = null;
  let classMain: Element | null = null;
  let disposeMainClass: (() => void) | null = null;
  const listeners: Listener[] = [];

  const on = (
    target: EventTarget,
    type: string,
    fn: EventListener,
    opts: boolean | AddEventListenerOptions = false,
  ): void => {
    target.addEventListener(type, fn, opts);
    listeners.push([target, type, fn, opts]);
  };
  const offAll = (): void => {
    for (const [target, type, fn, opts] of listeners) {
      target.removeEventListener(type, fn, opts);
    }
    listeners.length = 0;
  };

  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";
  const isHome = (): boolean => root.getAttribute("data-laolao-startup-home") === "1";
  const isDark = (): boolean =>
    root.getAttribute("data-theme") === "dark" || root.hasAttribute("data-pinkie-night");
  const reduced = (): boolean =>
    root.hasAttribute("data-pinkie-reduce-motion") || Boolean(motionPreference?.matches);
  const mainEl = (): Element | null => doc.querySelector("main.content.content--chat");

  const currentLamps = (): LampState[] => previewLamps || lampStates(deps.getSessions());

  function shownLamps(): LampState[] {
    const real = currentLamps();
    const now = deps.now();
    const out = real.slice();
    if (previewLamps || reduced()) {
      realLamps = real;
      lampAnims.clear();
      return real;
    }
    if (realLamps) {
      real.forEach((to, i) => {
        const from = realLamps?.[i] || "off";
        const seq = LAMP_SEQ[to];
        if (from !== to && seq && (to !== "done" || from === "run")) {
          lampAnims.set(i, { to, t0: now });
        }
      });
    }
    realLamps = real;
    let next = Infinity;
    for (const [i, a] of lampAnims) {
      const seq = LAMP_SEQ[a.to];
      if (!seq) {
        lampAnims.delete(i);
        continue;
      }
      const frame = seq.find(([, until]) => now - a.t0 < until);
      if (frame) {
        out[i] = frame[0];
        next = Math.min(next, a.t0 + frame[1]);
      } else {
        lampAnims.delete(i);
      }
    }
    if (lampTimer) {
      deps.clearTimeout(lampTimer);
    }
    lampTimer = null;
    if (next < Infinity && canvas) {
      lampTimer = deps.setTimeout(
        () => {
          lampTimer = null;
          if (canvas && layout()) {
            draw(true);
          }
        },
        Math.max(16, next - now),
      );
    }
    return out;
  }

  function mount(): void {
    if (canvas) {
      return;
    }
    canvas = doc.createElement("canvas");
    canvas.className = "pk-metre-backdrop";
    canvas.setAttribute("aria-hidden", "true");
    doc.body.prepend(canvas);
    root.setAttribute("data-pk-metre-backdrop", "");
  }

  function unmount(): void {
    stop();
    if (disposeResize) {
      disposeResize();
      disposeResize = null;
    }
    observed = null;
    canvas?.remove();
    canvas = null;
    ctx = null;
    scene = null;
    low = null;
    img = null;
    lastStep = -1;
    sceneKey = "";
    lampSig = "";
    ripples = [];
    stopRipple();
    flashSlot = -1;
    if (flashTimer) {
      deps.clearTimeout(flashTimer);
    }
    flashTimer = null;
    if (lampTimer) {
      deps.clearTimeout(lampTimer);
    }
    lampTimer = null;
    lampAnims.clear();
    realLamps = null;
    root.removeAttribute("data-pk-metre-backdrop");
    root.style.removeProperty("--metre-band");
    root.removeAttribute("data-metre-band-low");
    deps.stage?.lowStaff(null, false);
  }

  // 量位置、算格数、画静的那一层
  function layout(): boolean {
    const main = mainEl();
    if (!canvas || !main) {
      return false;
    }
    const rect = main.getBoundingClientRect();
    const home = isHome();
    const dpr = win.devicePixelRatio || 1;
    const cellDev = Math.max(2, Math.round(CELL * dpr)); // 一格占几个设备像素（整数）
    const cellCss = cellDev / dpr;
    const fullH = win.innerHeight - rect.top;
    // 场景高：首页约 28%，对话页约 16%；上面再留一段只有「大厅的暗」的过渡。首页不高过输入框的下沿，最矮 144px
    const isEngine = root.getAttribute("data-pk-engine") === "on";
    const col = (
      isEngine
        ? (doc.querySelector(".pk-eng-stage .pk-eng-input") ??
          doc.querySelector(".agent-chat__input"))
        : doc.querySelector(".agent-chat__input")
    )?.getBoundingClientRect();
    const under = (
      isEngine
        ? (doc.querySelector(".pk-eng-stage .pk-eng-controls") ??
          doc.querySelector(".agent-chat__composer-controls"))
        : doc.querySelector(".agent-chat__composer-controls")
    )?.getBoundingClientRect();
    const room =
      home && col && col.height
        ? Math.max(144, win.innerHeight - Math.max(col.bottom, under?.bottom || 0) - 16)
        : Infinity;
    const bandCss = home
      ? Math.min(room, Math.max(184, Math.min(300, Math.round(fullH * 0.28))))
      : Math.max(112, Math.min(168, Math.round(fullH * 0.16)));
    const band = Math.round(bandCss / cellCss);
    // 画布铺满对话区整高（上面是透明的，只有空中点击掉下来的光点会画到那里）
    const rows = Math.max(band + Math.round(band * (home ? 0.9 : 0.6)), Math.ceil(fullH / cellCss));
    const cols = Math.ceil(rect.width / cellCss);
    const cssW = cols * cellCss;
    const cssH = rows * cellCss;
    const quiet: [number, number] | null =
      !home && col && col.width
        ? [
            Math.floor((col.left - rect.left) / cellCss) - 4,
            Math.ceil((col.right - rect.left) / cellCss) + 4,
          ]
        : null;
    const keepTop =
      quiet && col ? Math.floor((col.top - (win.innerHeight - cssH)) / cellCss) : null;
    const lamps = shownLamps();
    const left = Math.round(rect.left * dpr) / dpr;
    const dark = isDark();
    const signature = JSON.stringify([
      left,
      cssW,
      cssH,
      cols,
      rows,
      band,
      cellDev,
      dark,
      home,
      lamps,
      quiet,
      keepTop,
      flashSlot,
    ]);
    if (sceneKey === signature) {
      return false;
    }
    sceneKey = signature;
    Object.assign(canvas.style, {
      left: left + "px",
      top: "auto",
      bottom: "0px",
      width: cssW + "px",
      height: cssH + "px",
    });
    canvas.width = cols * cellDev;
    canvas.height = rows * cellDev;
    ctx = canvas.getContext("2d");
    root.style.setProperty("--metre-band", Math.round(band * cellCss) + "px");
    const lowBand = home && bandCss < 180;
    if (lowBand) {
      root.setAttribute("data-metre-band-low", "");
    } else {
      root.removeAttribute("data-metre-band-low");
    }
    deps.stage?.lowStaff(canvas, lowBand); // 矮于 180px 只留五线谱
    lampSig = lamps.join(",");
    const opts: SceneOptions = {
      cols,
      rows,
      band,
      dark,
      home,
      lamps,
      quiet,
      keepTop,
      dim: home ? 0 : 0.5,
      flash: flashSlot,
    };
    scene = buildScene(opts);
    canvas.dataset.podX = String(scene.anchors.podX); // 首页亮灯读指挥台的位置
    low = doc.createElement("canvas");
    low.width = cols;
    low.height = rows;
    lowCtx = low.getContext("2d");
    img = lowCtx ? lowCtx.createImageData(cols, rows) : null;
    view = { cols, rows, cellDev, cellCss };
    lastStep = -1;
    return true;
  }

  // force：整张重画（量过位置之后）；否则只重画这一帧和上一帧改动到的那几行（会动的两样在画带里，波纹的光点可能更高）
  function draw(force = false): void {
    if (!ctx || !scene || !img || !lowCtx || !low || !view) {
      return;
    }
    const tempo = doc.querySelector(".pk-metre-tempo");
    const beat = String(reduced() ? 0 : Math.floor(step / 2) % 4);
    if (tempo instanceof HTMLElement && tempo.dataset.beat !== beat) {
      tempo.dataset.beat = beat;
    }
    const breath = breathing() ? [0, 1, 2, 3, 3, 2, 1, 0][Math.floor(deps.now() / BEAT) % 8] : 0;
    if (!force && step === lastStep && breath === lastBreath && !ripples.length && !prevRip) {
      return;
    }
    lastStep = step;
    lastBreath = breath;
    scene.breath = breath;
    const { cols, rows, cellDev } = view;
    const out = new Uint32Array(img.data.buffer);
    const top = compose(scene, step, reduced(), ripples, deps.now(), out);
    const cur = top == null ? scene.anchors.hy0 : Math.min(top, scene.anchors.hy0);
    const y0 = force ? 0 : Math.max(0, Math.min(cur, prevTop));
    prevTop = cur;
    prevRip = top != null;
    lowCtx.putImageData(img, 0, 0, 0, y0, cols, rows - y0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, y0 * cellDev, cols * cellDev, (rows - y0) * cellDev);
    ctx.drawImage(
      low,
      0,
      y0,
      cols,
      rows - y0,
      0,
      y0 * cellDev,
      cols * cellDev,
      (rows - y0) * cellDev,
    );
  }

  // 在奏时半拍一步；空闲时一拍一步只为呼吸。都落在全页共用的拍子格子上；一分钟没人碰就停在这一帧，一动又接着。
  function tick(): void {
    timer = null;
    const live = running();
    if (!live && !breathing()) {
      return;
    }
    if (live) {
      step++;
    }
    if (!live && !ripples.length && flashSlot < 0 && deps.random() < 1 / 12) {
      flicker();
    }
    // 子会话变了（派出、做完、出错）：灯跟着换，静的那一层重画一次
    if (shownLamps().join(",") !== lampSig) {
      layout();
      draw(true);
    } else {
      draw();
    }
    timerLive = live;
    timer = deps.setTimeout(tick, live ? STEP - (deps.now() % STEP) : BEAT - (deps.now() % BEAT));
  }
  const still = (): boolean => !canvas || doc.hidden || deps.isBrandOpen() || reduced();
  const running = (): boolean => !still() && (runActive || currentLamps().includes("run"));
  const breathing = (): boolean => !still() && deps.now() - lastInput < UNWATCHED_MS;
  function start(live: boolean): void {
    if (timer && timerLive === live) {
      return;
    }
    if (timer) {
      deps.clearTimeout(timer);
    }
    timerLive = live;
    timer = deps.setTimeout(tick, live ? STEP : BEAT - (deps.now() % BEAT));
  }
  function stop(): void {
    if (timer) {
      deps.clearTimeout(timer);
    }
    timer = null;
    timerLive = false;
  }
  const pace = (): void => {
    if (!canvas) {
      return;
    }
    if (running()) {
      start(true);
    } else if (breathing()) {
      start(false);
    } else {
      stop();
    }
  };
  const wake = (): void => {
    const was = deps.now() - lastInput >= UNWATCHED_MS;
    lastInput = deps.now();
    if (was) {
      pace();
    }
  };

  // 前台跟屏幕刷新走；同时挂一个 50ms 的保底定时器（窗口被挡住、画面不在前面时 rAF 会停，但页面不算 hidden），哪个先到用哪个
  function nextRipple(): void {
    rippleTimer = deps.setTimeout(rippleTick, doc.hidden ? RIPPLE_FRAME : 50);
    if (!doc.hidden) {
      rippleRaf = deps.raf(rippleTick);
    }
  }
  function stopRipple(): void {
    if (rippleTimer) {
      deps.clearTimeout(rippleTimer);
    }
    if (rippleRaf != null) {
      deps.cancelRaf(rippleRaf);
    }
    rippleTimer = null;
    rippleRaf = null;
  }
  function rippleTick(): void {
    stopRipple();
    const now = deps.now();
    // 120Hz 的屏上隔一帧画一次（60 帧每秒就够顺，省一半的活）
    if (now - lastFrame < 14 && ripples.length) {
      nextRipple();
      return;
    }
    lastFrame = now;
    ripples = ripples.filter((rp) => now - rp.t0 <= RIPPLE_MS);
    if (reduced()) {
      ripples = [];
    }
    draw();
    if (ripples.length && canvas) {
      nextRipple();
    }
  }
  function flash(slot: number, ms: number): void {
    if (flashTimer) {
      deps.clearTimeout(flashTimer);
    }
    if (slot !== flashSlot) {
      flashSlot = slot;
      layout();
      draw(true);
    }
    const off = (): void => {
      if (ripples.length && canvas) {
        flashTimer = deps.setTimeout(off, 120);
        return;
      }
      flashSlot = -1;
      flashTimer = null;
      if (canvas) {
        layout();
        draw(true);
      }
    };
    flashTimer = deps.setTimeout(off, ms);
  }
  // 空闲时偶尔一盏没人的谱台灯闪一下（160ms），像排练厅里有人碰了一下灯
  function flicker(): void {
    const off = scene?.anchors.slots
      .map((sl, i) => (sl.state === "off" ? i : -1))
      .filter((i) => i >= 0);
    if (off && off.length) {
      flash(off[Math.floor(deps.random() * off.length)], 160);
    }
  }
  // clientX / clientY（页面坐标）→ 荡一圈；返回是否荡了
  function tapAt(clientX: number, clientY: number): boolean {
    if (!canvas || !scene || !view || reduced()) {
      return false;
    }
    const rect = canvas.getBoundingClientRect();
    const x = Math.round((clientX - rect.left) / view.cellCss);
    const y = Math.round((clientY - rect.top) / view.cellCss);
    if (x < 0 || y < 0 || x >= view.cols || y >= view.rows) {
      return false;
    }
    // 点在谱台附近：最近的那个谱台灯亮一拍（至少两个半拍）；熄灯要整层重画，所以等波纹走完再熄（flash）
    const slot = nearestSlot(scene, x, y);
    if (slot >= 0) {
      flash(slot, STEP * 2);
    }
    ripples.push(...makeRipples(scene, x, y, deps.now()));
    if (ripples.length > 4) {
      ripples = ripples.slice(-4); // 最多同时 4 个（空中点击一次是两个：竖直面 + 落到地板上的回声）
    }
    if (!rippleTimer && rippleRaf == null) {
      rippleTick();
    }
    deps.emitTap?.(clientX, clientY); // 输入框上的猫听见了，竖起耳朵
    return true;
  }
  const onTap = (e: Event): void => {
    const ev = e as PointerEvent;
    if (ev.button !== 0 || !canvas || !isMetre() || reduced()) {
      return;
    }
    const el = ev.target instanceof Element ? ev.target : null;
    if (!el || el.closest(QUIET_HIT) || !el.closest("main.content")) {
      return;
    }
    if (String(win.getSelection?.() || "")) {
      return;
    }
    tapAt(ev.clientX, ev.clientY);
  };

  // ---------- 什么时候有 ----------
  function sync(): void {
    const main = isMetre() ? mainEl() : null;
    // A router can reuse the exact same main node and only change its class.
    // Keep the class watch while Metre is on even on a non-chat route so
    // the band can be removed AND restored without a structural mutation.
    const nextClassMain = isMetre() ? (main ?? doc.querySelector("main.content")) : null;
    if (classMain !== nextClassMain) {
      disposeMainClass?.();
      classMain = nextClassMain;
      disposeMainClass = classMain
        ? deps.observeDom(classMain, queue, { attributes: true, attributeFilter: ["class"] })
        : null;
    }
    if (!main) {
      unmount();
      return;
    }
    mount();
    if (observed !== main) {
      if (disposeResize) {
        disposeResize();
      }
      observed = main;
      disposeResize = deps.observeResize(main, queue);
    }
    if (layout()) {
      draw(true);
    }
    pace();
  }
  const queue = (): void => {
    if (attached && syncTimer === null) {
      syncTimer = deps.setTimeout(() => {
        syncTimer = null;
        sync();
      }, 150);
    }
  };

  function boot(): void {
    disposeRoot = deps.observeDom(root, queue, {
      attributes: true,
      attributeFilter: [
        "data-laolao-mode",
        "data-laolao-startup-home",
        "data-pk-engine",
        "data-theme",
        "data-pinkie-night",
        "data-pinkie-reduce-motion",
      ],
    });
    const shell = deps.getShell?.() || doc.body;
    // 换页（对话 ↔ 设置等）时 main 的 class 会变；只看结构变化，不看对话流里的字
    disposeShell = deps.observeDom(
      shell,
      () => {
        if (!isMetre() && !canvas) {
          return;
        }
        queue();
      },
      { childList: true },
    );
    on(doc, "visibilitychange", () => {
      if (doc.hidden) {
        stop();
      } else {
        queue();
      }
    });
    on(win, "resize", queue);
    on(doc, "pointerdown", onTap, true);
    for (const type of ["pointermove", "pointerdown", "keydown", "wheel"]) {
      on(win, type, wake, { capture: true, passive: true });
    }
    // 总控台的数据到了 / 换了会话：灯马上跟上（不等下一拍）
    on(win, "pinkie:session-selected", () => {
      runActive = false;
      queue();
    });
    on(win, "pinkie:metre-board-data", queue);
    on(win, "pinkie:run-view", (event) => {
      const active = Boolean(
        (event as CustomEvent<{ live?: { active?: boolean } }>).detail?.live?.active,
      );
      if (active !== runActive) {
        runActive = active;
        queue();
      }
    });
    // 标志页开关：它开着时停，关了接着走
    on(doc, "keydown", () => deps.setTimeout(pace, 0), true);
    on(doc, "click", () => deps.setTimeout(pace, 0), true);
    sync();
  }

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    motionPreference = win.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
    boot();
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    if (syncTimer !== null) {
      deps.clearTimeout(syncTimer);
      syncTimer = null;
    }
    offAll();
    disposeRoot?.();
    disposeRoot = null;
    disposeShell?.();
    disposeShell = null;
    disposeMainClass?.();
    disposeMainClass = null;
    classMain = null;
    unmount();
  }

  function destroy(): void {
    detach();
    if (motionPreference) {
      motionPreference = null;
    }
  }

  function preview(list: LampState[] | null): void {
    previewLamps = Array.isArray(list) ? list.slice() : null;
    if (canvas) {
      layout();
      draw(true);
    }
  }

  return {
    tap: (x: number, y: number): boolean => tapAt(x, y),
    preview,
    sync,
    attach,
    detach,
    destroy,
    get mounted(): boolean {
      return Boolean(canvas);
    },
    get running(): boolean {
      return timer !== null && timerLive;
    },
    get breathing(): boolean {
      return timer !== null && !timerLive;
    },
    get step(): number {
      return step;
    },
    get lamps(): LampState[] {
      return currentLamps();
    },
  };
}
