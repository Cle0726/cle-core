import { handleBrandKey } from "./metre-brand-keys.ts";

/**
 * Metre brand page and home-mark button, migrated from the legacy
 * laolao-metre-brand.js injection: the LED dot-matrix "about" page opened
 * from the home prompt's small pixel mark, and the metronome/wordmark scene
 * drawn on its canvas. All DOM wiring, timers, and subtree watching happen
 * only once a host calls `createMetreBrand(deps).start()`; importing this
 * module has no side effects. `dispose()` tears every listener and pending
 * frame/timer down again. See this module's `index.ts` barrel for the
 * legacy global name -> new API mapping used in the migration report.
 */

// ---------- pixel wordmark ----------
// '#' is a solid cell, '@' is the pendulum bob (accent colour). Edit the
// artwork only here; ui/assets/metre-logo.svg is the same image.
const LOGO = [
  "...##...##...",
  "...##...##...",
  "...##...##...",
  "..#..#.@@.#..",
  "..#..#.@@.#..",
  "..#..#.#..#..",
  "..#...#...#..",
  ".#....#....#.",
  ".#....#....#.",
  ".#....#....#.",
  "#############",
] as const;

export interface MarkOptions {
  title?: string;
}

/** Renders the pixel "M" wordmark as an inline SVG string (ink path plus an accent-coloured pendulum-bob path). */
export function mark({ title = "Metre" }: MarkOptions = {}): string {
  const label = title ? `role="img" aria-label="${title}"` : 'aria-hidden="true"';
  let ink = "";
  let bob = "";
  for (const [y, row] of LOGO.entries()) {
    for (const [x, c] of [...row].entries()) {
      if (c === "#") {
        ink += `M${x + 0.06} ${y + 0.06}h0.88v0.88h-0.88z`;
      }
      if (c === "@") {
        bob += `M${x + 0.06} ${y + 0.06}h0.88v0.88h-0.88z`;
      }
    }
  }
  return `<svg class="pk-metre-logo" viewBox="0 0 13 11" shape-rendering="crispEdges" ${label}><path d="${ink}" fill="currentColor"/><path class="pk-metre-logo__bob" d="${bob}"/></svg>`;
}

// ---------- dot-matrix font (5x7) ----------
const FONT: Record<string, readonly string[]> = {
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
};

// ---------- brand page: LED dot-matrix screen ----------
const BPM = 72;
const BEAT = 60_000 / BPM;

/** Stands in for a native subtree/size-change observer handle so this module never constructs one directly. */
export interface MetreBrandDisposable {
  disconnect(): void;
}

/** The minimal shape this module reads off a mutation record, so it need not name `MutationRecord` itself. */
export interface MetreBrandMutationRecord {
  readonly target: unknown;
}

export interface MetreBrandObserveOptions {
  childList?: boolean;
  subtree?: boolean;
  attributes?: boolean;
  attributeFilter?: string[];
}

export interface MetreBrandDocument {
  readonly documentElement: HTMLElement;
  readonly body: HTMLElement;
  readonly activeElement: Element | null;
  readonly hidden: boolean;
  readonly readyState: DocumentReadyState;
  createElement<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K];
  querySelector<E extends Element = Element>(selectors: string): E | null;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: EventListenerOptions | boolean,
  ): void;
}

export interface MetreBrandWindow {
  matchMedia?(query: string): { matches: boolean } | undefined;
  devicePixelRatio?: number;
  getComputedStyle(element: Element): CSSStyleDeclaration;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface MetreBrandDeps {
  doc: MetreBrandDocument;
  win: MetreBrandWindow;
  now(): number;
  setTimeout(handler: () => void, timeoutMs?: number): number;
  clearTimeout(handle: number): void;
  requestAnimationFrame(callback: (time: number) => void): number;
  cancelAnimationFrame(handle: number): void;
  observe(
    target: Node,
    options: MetreBrandObserveOptions,
    callback: (records: MetreBrandMutationRecord[]) => void,
  ): MetreBrandDisposable;
}

export interface MetreBrandApi {
  mark(options?: MarkOptions): string;
  readonly isOpen: boolean;
  open(): boolean;
  close(): void;
  start(): void;
  dispose(): void;
}

interface Grid {
  pitch: number;
  cols: number;
  rows: number;
  base: HTMLCanvasElement;
  ratio: number;
}

/**
 * Creates the Metre brand page/home-mark controller. Nothing happens until
 * {@link MetreBrandApi.start} is called: no DOM is built, no listener is
 * registered, no timer is armed. {@link MetreBrandApi.dispose} reverses
 * everything `start()` set up, including closing an open page.
 */
export function createMetreBrand(deps: MetreBrandDeps): MetreBrandApi {
  const {
    doc,
    win,
    now,
    setTimeout,
    clearTimeout,
    requestAnimationFrame,
    cancelAnimationFrame,
    observe,
  } = deps;

  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const reduced = () =>
    root.hasAttribute("data-pinkie-reduce-motion") ||
    Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  const h = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    html?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (html != null) {
      node.innerHTML = html;
    }
    return node;
  };

  let page: HTMLElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let frame = 0;
  let lastFocus: Element | null = null;
  let lastKey = "";
  let grid: Grid | null = null;

  function build(): void {
    page = h("section", "pk-metre-brand");
    page.id = "pk-metre-brand";
    page.setAttribute("role", "dialog");
    page.setAttribute("aria-modal", "true");
    page.setAttribute("aria-label", "关于 Metre");
    page.tabIndex = -1;
    page.hidden = true;
    canvas = h("canvas", "pk-metre-brand__led");
    canvas.setAttribute("aria-hidden", "true");
    const close = h(
      "button",
      "pk-metre-brand__close",
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>',
    );
    close.type = "button";
    close.title = "关闭（Esc）";
    close.setAttribute("aria-label", "关闭");
    close.addEventListener("click", () => api.close());
    const body = h(
      "div",
      "pk-metre-brand__body",
      `
      <h1 class="pk-metre-brand__sr">Metre</h1>
      <p class="pk-metre-brand__lede">把一件事，按拍子做完。</p>
      <dl class="pk-metre-brand__parts">
        <div><dt>Baton</dt><dd>指挥分派</dd></div>
        <div><dt>Virtuoso</dt><dd>一个人奏完</dd></div>
        <div><dt>Score</dt><dd>总谱</dd></div>
      </dl>
      <div class="pk-metre-brand__actions"><button type="button" class="pk-metre-brand__go">开始</button><span>4/4 · ♩ = ${BPM} · Esc 关闭</span></div>`,
    );
    body.querySelector(".pk-metre-brand__go")?.addEventListener("click", () => {
      api.close();
      doc.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea")?.focus();
    });
    page.append(canvas, close, body);
    doc.body.append(page);
  }

  const css = (name: string, fallback: string): string => {
    if (!page) {
      return fallback;
    }
    return win.getComputedStyle(page).getPropertyValue(name).trim() || fallback;
  };

  function layout(): void {
    if (!canvas || !page) {
      return;
    }
    const ratio = Math.min(2, win.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const hgt = canvas.clientHeight;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(hgt * ratio);
    ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const pitch = Math.max(7, Math.min(11, Math.floor(Math.min(w, hgt) / 82)));
    const cols = Math.ceil(w / pitch);
    const rows = Math.ceil(hgt / pitch);
    // The unlit dots are painted once onto an offscreen canvas.
    const base = doc.createElement("canvas");
    base.width = canvas.width;
    base.height = canvas.height;
    const b = base.getContext("2d");
    if (!b) {
      return;
    }
    b.setTransform(ratio, 0, 0, ratio, 0, 0);
    b.fillStyle = css("--led-off", "#1E1E21");
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        b.beginPath();
        b.arc(x * pitch + pitch / 2, y * pitch + pitch / 2, pitch * 0.2, 0, Math.PI * 2);
        b.fill();
      }
    }
    grid = { pitch, cols, rows, base, ratio };
    lastKey = "";
  }

  interface Scene {
    lit: Map<string, "ink" | "dim" | "bob">;
    key: string;
    textTop: number;
  }

  // Scene (grid coordinates): the metronome sits centred in the upper half,
  // the dot-matrix word below it, and the four beat dots below that.
  function scene(): Scene {
    const g = grid;
    if (!g) {
      return { lit: new Map(), key: "", textTop: 0 };
    }
    const { cols, rows } = g;
    const lit = new Map<string, "ink" | "dim" | "bob">();
    const put = (x: number, y: number, kind: "ink" | "dim" | "bob" = "ink"): void => {
      if (x >= 0 && y >= 0 && x < cols && y < rows) {
        lit.set(`${x},${y}`, kind);
      }
    };
    const line = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      kind: "ink" | "dim" | "bob",
    ): void => {
      let cx0 = Math.round(x0);
      let cy0 = Math.round(y0);
      const cx1 = Math.round(x1);
      const cy1 = Math.round(y1);
      const dx = Math.abs(cx1 - cx0);
      const dy = -Math.abs(cy1 - cy0);
      const sx = cx0 < cx1 ? 1 : -1;
      const sy = cy0 < cy1 ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        put(cx0, cy0, kind);
        if (cx0 === cx1 && cy0 === cy1) {
          break;
        }
        const e2 = 2 * err;
        if (e2 >= dy) {
          err += dy;
          cx0 += sx;
        }
        if (e2 <= dx) {
          err += dx;
          cy0 += sy;
        }
      }
    };
    const H = Math.max(20, Math.min(30, Math.floor(rows * 0.3))); // metronome height
    const cx = Math.floor(cols / 2);
    const top = Math.max(3, Math.floor(rows * 0.1));
    const bottom = top + H;
    const halfTop = Math.round(H * 0.12);
    const halfBottom = Math.round(H * 0.44);
    // Body sides + cap + two tiers of base.
    line(cx - halfTop, top, cx - halfBottom, bottom, "ink");
    line(cx + halfTop, top, cx + halfBottom, bottom, "ink");
    line(cx - halfTop, top, cx + halfTop, top, "ink");
    line(cx - halfTop + 1, top - 1, cx + halfTop - 1, top - 1, "ink"); // the cap on the body narrows in two tiers so it doesn't read as a tent
    put(cx, top - 2, "ink");
    line(cx - halfBottom - 2, bottom + 1, cx + halfBottom + 2, bottom + 1, "ink");
    line(cx - halfBottom - 2, bottom + 2, cx + halfBottom + 2, bottom + 2, "ink");
    // Pendulum: pivot above the base, swinging out to land exactly on the
    // body's top corners (the "V" of the M); those two strokes are dim
    // afterimages.
    const pivotY = bottom - 2;
    const len = pivotY - top;
    const maxAngle = Math.atan2(halfTop, len);
    line(cx - halfTop, top, cx, pivotY, "dim");
    line(cx + halfTop, top, cx, pivotY, "dim");
    const beatPos = reduced() ? 0.5 : (now() % (BEAT * 2)) / (BEAT * 2); // one swing is two beats; keyed off now() so it shares a clock with the background pendulum and cat nod
    const angle = maxAngle * Math.cos(beatPos * Math.PI * 2);
    const tipX = cx + Math.sin(angle) * len;
    const tipY = pivotY - Math.cos(angle) * len;
    line(cx, pivotY, tipX, tipY, "ink");
    const bx = Math.round(cx + Math.sin(angle) * len * 0.7);
    const by = Math.round(pivotY - Math.cos(angle) * len * 0.7);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        put(bx + dx, by + dy, "bob");
      }
    }
    // Dot-matrix word METRE.
    const word = "METRE";
    const wordW = word.length * 5 + (word.length - 1) * 2;
    let x0 = cx - Math.floor(wordW / 2);
    const wordY = bottom + 5;
    for (const ch of word) {
      const glyph = FONT[ch] ?? [];
      for (const [y, row] of glyph.entries()) {
        for (const [x, c] of [...row].entries()) {
          if (c === "#") {
            put(x0 + x, wordY + y, "ink");
          }
        }
      }
      x0 += 7;
    }
    // Four beat dots: strong-weak-weak-weak, the current beat lit.
    const beat = reduced() ? 0 : Math.floor(now() / BEAT) % 4;
    const beatsY = wordY + 10;
    const starts = [-7, -2, 2, 6];
    starts.forEach((off, i) => {
      const size = i === 0 ? 2 : 1;
      for (let dy = 0; dy < size; dy++) {
        for (let dx = 0; dx < size; dx++) {
          put(cx + off + dx, beatsY + dy, i === beat ? "bob" : "dim");
        }
      }
    });
    return {
      lit,
      key: `${Math.round(tipX)},${Math.round(tipY)},${bx},${by},${beat}`,
      textTop: (beatsY + 4) * g.pitch,
    };
  }

  function draw(): void {
    if (!ctx || !grid || !page || !canvas) {
      return;
    }
    const s = scene();
    if (s.key === lastKey) {
      return;
    } // the pendulum hasn't moved to a new cell, skip the repaint
    lastKey = s.key;
    const { pitch, base, ratio } = grid;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const colors = {
      ink: css("--led-on", "#EDEDEF"),
      dim: css("--led-dim", "#3A3A40"),
      bob: css("--led-accent", "#C8A15E"),
    };
    for (const [k, kind] of s.lit) {
      const [x, y] = k.split(",").map(Number);
      ctx.fillStyle = colors[kind];
      ctx.beginPath();
      ctx.arc(x * pitch + pitch / 2, y * pitch + pitch / 2, pitch * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }
    page.style.setProperty("--text-top", `${s.textTop}px`);
  }
  function loop(): void {
    frame = 0;
    if (!page || page.hidden || doc.hidden) {
      return;
    }
    draw();
    frame = requestAnimationFrame(loop);
  }
  function startLoop(): void {
    if (frame) {
      return;
    }
    if (reduced()) {
      draw();
      return;
    }
    frame = requestAnimationFrame(loop);
  }
  function stopLoop(): void {
    if (frame) {
      cancelAnimationFrame(frame);
    }
    frame = 0;
  }

  const api: MetreBrandApi = {
    mark,
    get isOpen() {
      return Boolean(page && !page.hidden);
    },
    open() {
      if (!isMetre()) {
        return false;
      }
      if (!page) {
        build();
      }
      if (page!.hidden) {
        lastFocus = doc.activeElement;
      }
      page!.hidden = false;
      layout();
      startLoop();
      page!.focus({ preventScroll: true });
      return true;
    },
    close() {
      if (!page || page.hidden) {
        return;
      }
      page.hidden = true;
      stopLoop();
      (lastFocus as HTMLElement | null)?.focus?.({ preventScroll: true });
    },
    start,
    dispose,
  };

  // Small mark above the home / new-session prompt copy: opens the brand page.
  function homeMark(): void {
    const prompt = doc.querySelector(".pk-metre-prompt");
    if (!prompt || prompt.querySelector(".pk-metre-home-mark")) {
      return;
    }
    const btn = h("button", "pk-metre-home-mark", mark());
    btn.type = "button";
    btn.title = "关于 Metre";
    btn.setAttribute("aria-label", "关于 Metre");
    btn.addEventListener("click", () => api.open());
    prompt.prepend(btn);
  }

  let queued = false;
  let queueTimer = 0;
  const queue = (): void => {
    if (queued) {
      return;
    }
    queued = true;
    queueTimer = setTimeout(() => {
      queued = false;
      if (isMetre()) {
        homeMark();
      } else {
        api.close();
      }
    }, 150);
  };

  let shellObserver: MetreBrandDisposable | null = null;
  let rootObserver: MetreBrandDisposable | null = null;
  let started = false;

  function onKeydown(rawEvent: Event): void {
    handleBrandKey(rawEvent as KeyboardEvent, api.isOpen && isMetre() ? page : null, api.close);
  }
  function onVisibilityChange(): void {
    if (doc.hidden) {
      stopLoop();
    } else if (api.isOpen) {
      startLoop();
    }
  }
  function onResize(): void {
    if (api.isOpen) {
      layout();
      draw();
    }
  }

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    const shell = doc.querySelector(".shell") ?? doc.body;
    shellObserver = observe(shell, { childList: true, subtree: true }, (records) => {
      if (!isMetre()) {
        return;
      }
      if (
        records.some(
          (r) =>
            !(r.target instanceof Element) ||
            !r.target.closest(".chat-thread, .pk-metre-board, .pk-metre-brand"),
        )
      ) {
        queue();
      }
    });
    rootObserver = observe(
      root,
      { attributes: true, attributeFilter: ["data-laolao-mode", "data-laolao-startup-home"] },
      queue,
    );
    doc.addEventListener("keydown", onKeydown, true);
    doc.addEventListener("visibilitychange", onVisibilityChange);
    win.addEventListener("resize", onResize);
    queue();
  }

  function dispose(): void {
    if (!started) {
      return;
    }
    started = false;
    shellObserver?.disconnect();
    rootObserver?.disconnect();
    shellObserver = null;
    rootObserver = null;
    doc.removeEventListener("keydown", onKeydown, true);
    doc.removeEventListener("visibilitychange", onVisibilityChange);
    win.removeEventListener("resize", onResize);
    if (queued) {
      clearTimeout(queueTimer);
      queued = false;
    }
    stopLoop();
    api.close();
  }

  return api;
}
