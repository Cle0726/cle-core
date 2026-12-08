/**
 * K6 laser-pointer: native port of super-pinkie
 * `ui/injections/laolao-laser-pointer.js`, first half per the 12-07 19:29
 * ruling — the single overlay canvas, the laser / pen / highlighter tools, the
 * edge-docked left toolbar and the keyboard (1-3, Cmd/Ctrl+Z, C, Escape), plus
 * Shift+wheel retuning for those three tools and the sidebar footer launcher.
 * The spotlight / magnifier, the right-click settings panel and the hint strip
 * are the second half.
 *
 * Ported section by section, not redesigned: same element ids and class names
 * (the night skin and 进阶调节 checks target them), same numbers, same strokes.
 * Every window / document listener is bound in `on()` and released in `off()`;
 * nothing global stays attached while the overlay is off. The launcher is
 * re-mounted by the caller's poll (the injection's 1.5s domWatch poll), no
 * observers. Styles live in `styles/laser-pointer.css`.
 */
import {
  laserIdleMs,
  laserTrailMs,
  loadLaserSettings,
  LASER_SETTINGS_KEY,
  type LaserSettings,
} from "../laser-settings.ts";
import {
  applyWheel,
  evaporation,
  inkCaps,
  inkCursorRadius,
  inkStrokeStyle,
  inkWidth,
  isLaserTool,
  laserPalette,
  laserSegment,
  laserSvg,
  LASER_ACTION_ICONS,
  LASER_MAX_RIPPLES,
  LASER_TOOL_ORDER,
  LASER_TOOLS,
  pushStrokePoint,
  pushTrailPoint,
  resolveLaserKey,
  rippleShape,
  rippleStep,
  toolbarProximity,
  trimTrail,
  type InkStroke,
  type LaserTool,
  type Ripple,
  type TrailPoint,
} from "./laser-ink.ts";

export const LASER_ON_CLASS = "laolao-laser-on";
export const LASER_ENTRY_ID = "pinkie-laser-entry";
export const LASER_CANVAS_ID = "pinkie-laser-canvas";
export const LASER_TOOLBAR_ID = "pinkie-laser-toolbar";
const TOOLBAR_SHOW = "laolao-laser-toolbar--show";
const ENTRY_TITLE = "演示工具：左键开启，右键设置（ESC 退出）";
const ENTRY_LABEL = "演示工具：激光笔、画笔、荧光笔、聚光灯、放大镜";

/** The 进阶调节 store as far as this tool reads it (`window.PinkieTuning`). */
export type LaserTuning = {
  num?: (key: string, fallback: number) => number;
  pixelRatio?: (cap?: number) => number;
};

export interface LaserPointerHost {
  doc: Document;
  win: Window;
  storage: Storage | null;
  /** Read on every use, like the injection's `window.PinkieTuning` lookups. */
  tuning?: () => LaserTuning | null | undefined;
  /** Defaults to `win.matchMedia('(prefers-reduced-motion: reduce)')`, read once. */
  reducedMotion?: boolean;
  now?: () => number;
}

/** The `window.__laolaoLaser` surface the injection published (first-half members). */
export interface LaserPointerApi {
  toggle(): void;
  on(): void;
  off(): void;
  setTool(next: string): void;
  active(): boolean;
  tool(): LaserTool;
  settings: LaserSettings;
  strokes(): number;
  /** Read-only counts, used by the 进阶调节 checks. */
  strokePoints(): number[];
  trailPoints(): number;
  undo(): void;
  redo(): void;
  clear(): void;
}

export interface LaserPointer extends LaserPointerApi {
  /** Idempotent: (re)places the sidebar footer launcher, removes it when there is no footer. */
  mountLauncher(): void;
  /** Leaves the overlay and removes the launcher. */
  dispose(): void;
}

export function createLaserPointer(host: LaserPointerHost): LaserPointer {
  const { doc, win, storage } = host;
  const root = doc.documentElement;
  const reduced =
    host.reducedMotion ?? win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  const now = host.now ?? (() => win.performance.now());
  const tuning = (): LaserTuning | null | undefined => host.tuning?.();

  const settings = loadLaserSettings((key) => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  });
  const saveSettings = () => {
    try {
      storage?.setItem(LASER_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Private mode: keep the in-memory values.
    }
  };
  const trailMs = () => laserTrailMs(settings, reduced);
  const idleMs = () => laserIdleMs(settings);
  const caps = () => {
    const t = tuning();
    return inkCaps(typeof t?.num === "function" ? t.num("ink.scale", 1) : 1);
  };

  let active = false;
  let tool: LaserTool = "laser";
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let rafId = 0;
  let dpr = 1;
  let seen = false;
  let lastMoveAt = 0;
  const cursor = { x: 0, y: 0 };
  const points: TrailPoint[] = [];
  const ripples: Ripple[] = [];
  const strokes: InkStroke[] = [];
  const redoStack: InkStroke[] = [];
  let drawing: InkStroke | null = null;
  let toolbar: HTMLElement | null = null;
  let toolbarHideTimer: ReturnType<typeof setTimeout> | undefined;

  const resize = () => {
    if (!canvas) {
      return;
    }
    const t = tuning();
    dpr =
      typeof t?.pixelRatio === "function"
        ? t.pixelRatio(2.5)
        : Math.min(win.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(win.innerWidth * dpr);
    canvas.height = Math.round(win.innerHeight * dpr);
  };

  // ---- drawing --------------------------------------------------------------
  // One pass over the laser stroke: each segment is a quadratic curve through
  // its sample, cooling from white-hot into the preset as it ages; `rise`
  // lifts the stroke a few pixels while it evaporates.
  const strokePass = (
    c: CanvasRenderingContext2D,
    t: number,
    width: number,
    alpha: number,
    groupFade: number,
    rise: number,
    aura: boolean,
  ) => {
    const pal = laserPalette(settings);
    const trail = trailMs();
    c.lineCap = "round";
    c.lineJoin = "round";
    for (let i = 1; i < points.length - 1; i++) {
      const seg = laserSegment(
        pal,
        (t - points[i].t) / trail,
        groupFade,
        alpha,
        width,
        settings.width,
        aura,
      );
      if (!seg) {
        continue;
      }
      const mx = (points[i].x + points[i + 1].x) / 2;
      const my = (points[i].y + points[i + 1].y) / 2 - rise;
      const px = (points[i - 1].x + points[i].x) / 2;
      const py = (points[i - 1].y + points[i].y) / 2 - rise;
      c.strokeStyle = `rgba(${seg.rgb[0]},${seg.rgb[1]},${seg.rgb[2]},${seg.alpha})`;
      c.lineWidth = seg.width;
      c.beginPath();
      c.moveTo(px, py);
      c.quadraticCurveTo(points[i].x, points[i].y - rise, mx, my);
      c.stroke();
    }
  };

  // The laser spot: a crisp white point inside a thin coloured ring, with the
  // faintest halo.
  const drawHead = (c: CanvasRenderingContext2D, x: number, y: number, groupFade: number) => {
    const pal = laserPalette(settings);
    if (settings.glow > 0.05) {
      const auraR = 11 * settings.glow;
      const aura = c.createRadialGradient(x, y, 0, x, y, auraR);
      aura.addColorStop(0, `rgba(${pal.pink[0]},${pal.pink[1]},${pal.pink[2]},${0.2 * groupFade})`);
      aura.addColorStop(1, `rgba(${pal.pink[0]},${pal.pink[1]},${pal.pink[2]},0)`);
      c.fillStyle = aura;
      c.beginPath();
      c.arc(x, y, auraR, 0, Math.PI * 2);
      c.fill();
    }
    const haloR = 4.6;
    const halo = c.createRadialGradient(x, y, 0, x, y, haloR);
    halo.addColorStop(0, `rgba(255,255,255,${0.96 * groupFade})`);
    halo.addColorStop(0.55, `rgba(${pal.hot[0]},${pal.hot[1]},${pal.hot[2]},${0.7 * groupFade})`);
    halo.addColorStop(1, `rgba(${pal.hot[0]},${pal.hot[1]},${pal.hot[2]},0)`);
    c.fillStyle = halo;
    c.beginPath();
    c.arc(x, y, haloR, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = `rgba(255,255,255,${groupFade})`;
    c.beginPath();
    c.arc(x, y, 1.5, 0, Math.PI * 2);
    c.fill();
  };

  // Committed pen / highlighter strokes: same midpoint smoothing, permanent
  // until undone or cleared.
  const drawStroke = (c: CanvasRenderingContext2D, s: InkStroke) => {
    if (s.pts.length < 2) {
      return;
    }
    c.lineCap = "round";
    c.lineJoin = "round";
    c.strokeStyle = s.style;
    c.lineWidth = s.width;
    c.beginPath();
    c.moveTo(s.pts[0].x, s.pts[0].y);
    for (let i = 1; i < s.pts.length - 1; i++) {
      const mx = (s.pts[i].x + s.pts[i + 1].x) / 2;
      const my = (s.pts[i].y + s.pts[i + 1].y) / 2;
      c.quadraticCurveTo(s.pts[i].x, s.pts[i].y, mx, my);
    }
    const last = s.pts[s.pts.length - 1];
    c.lineTo(last.x, last.y);
    c.stroke();
  };

  // Small ring cursor for pen / highlighter so the hidden native cursor still
  // has an on-screen presence sized to the stroke.
  const drawToolCursor = (c: CanvasRenderingContext2D) => {
    if (tool !== "pen" && tool !== "hl") {
      return;
    }
    const pal = laserPalette(settings);
    const r = inkCursorRadius(tool, settings);
    if (tool === "hl") {
      c.fillStyle = `rgba(${pal.hot[0]},${pal.hot[1]},${pal.hot[2]},${settings.hlAlpha * 0.5})`;
      c.beginPath();
      c.arc(cursor.x, cursor.y, r, 0, Math.PI * 2);
      c.fill();
    }
    c.strokeStyle = `rgba(${pal.pink[0]},${pal.pink[1]},${pal.pink[2]},.85)`;
    c.lineWidth = 1.2;
    c.beginPath();
    c.arc(cursor.x, cursor.y, r, 0, Math.PI * 2);
    c.stroke();
  };

  const frame = (t: number) => {
    rafId = win.requestAnimationFrame(frame);
    const c = ctx;
    if (!c) {
      return;
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, win.innerWidth, win.innerHeight);

    for (const s of strokes) {
      drawStroke(c, s);
    }
    if (drawing) {
      drawStroke(c, drawing);
    }

    c.globalCompositeOperation = "lighter";
    trimTrail(points, t, trailMs());
    const { groupFade, rise } = evaporation(t - lastMoveAt, idleMs(), reduced);
    if (groupFade <= 0 && points.length) {
      points.length = 0;
    }
    if (tool === "laser" && points.length > 1) {
      if (settings.glow > 0.05) {
        strokePass(c, t, 3.4, 0.1 * settings.glow, groupFade, rise, true); // whisper aura
      }
      strokePass(c, t, 1.7, 0.85, groupFade, rise, false); // hairline
    }

    const pal = laserPalette(settings);
    const step = rippleStep(reduced);
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.t += step;
      if (r.t >= 1) {
        ripples.splice(i, 1);
        continue;
      }
      const shape = rippleShape(r.t);
      c.strokeStyle = `rgba(${pal.pink[0]},${pal.pink[1]},${pal.pink[2]},${shape.ringAlpha})`;
      c.lineWidth = 1.1;
      c.beginPath();
      c.arc(r.x, r.y, shape.radius, 0, Math.PI * 2);
      c.stroke();
      if (shape.dotAlpha > 0) {
        c.fillStyle = `rgba(${pal.hot[0]},${pal.hot[1]},${pal.hot[2]},${shape.dotAlpha})`;
        c.beginPath();
        c.arc(r.x, r.y, 2, 0, Math.PI * 2);
        c.fill();
      }
    }

    if (tool === "laser" && seen && points.length) {
      const head = points[points.length - 1];
      drawHead(c, head.x, head.y, groupFade);
    }
    c.globalCompositeOperation = "source-over";

    if (seen) {
      drawToolCursor(c);
    }
  };

  // ---- floating toolbar -----------------------------------------------------
  const syncToolbar = () => {
    if (!toolbar) {
      return;
    }
    for (const btn of toolbar.querySelectorAll<HTMLButtonElement>(".laser-tool-btn[data-tool]")) {
      btn.setAttribute("aria-pressed", btn.dataset.tool === tool ? "true" : "false");
    }
    const act = (name: string) =>
      toolbar?.querySelector<HTMLButtonElement>(`[data-act="${name}"]`) ?? null;
    const undoBtn = act("undo");
    const redoBtn = act("redo");
    const clearBtn = act("clear");
    if (undoBtn) {
      undoBtn.disabled = strokes.length === 0;
    }
    if (redoBtn) {
      redoBtn.disabled = redoStack.length === 0;
    }
    if (clearBtn) {
      clearBtn.disabled = strokes.length === 0 && !drawing;
    }
  };
  const toolButton = (id: LaserTool) => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "laser-tool-btn";
    btn.dataset.tool = id;
    btn.innerHTML = laserSvg(LASER_TOOLS[id].icon);
    btn.title = `${LASER_TOOLS[id].label}（${LASER_TOOL_ORDER.indexOf(id) + 1}）`;
    btn.setAttribute("aria-label", LASER_TOOLS[id].label);
    btn.setAttribute("aria-pressed", id === tool ? "true" : "false");
    btn.addEventListener("click", () => setTool(id));
    return btn;
  };
  const actButton = (act: string, label: string, icon: string, onClick: () => void) => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "laser-tool-btn";
    btn.dataset.act = act;
    btn.innerHTML = laserSvg(icon);
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.addEventListener("click", onClick);
    return btn;
  };
  const buildToolbar = () => {
    const bar = doc.createElement("div");
    bar.id = LASER_TOOLBAR_ID;
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "演示工具");
    for (const id of LASER_TOOL_ORDER) {
      bar.append(toolButton(id));
    }
    const sep = doc.createElement("span");
    sep.className = "laser-tool-sep";
    bar.append(sep);
    bar.append(actButton("undo", "撤销（⌘Z）", LASER_ACTION_ICONS.undo, undoStroke));
    bar.append(actButton("redo", "重做（⌘⇧Z）", LASER_ACTION_ICONS.redo, redoStroke));
    bar.append(actButton("clear", "清屏（C）", LASER_ACTION_ICONS.clear, clearStrokes));
    bar.append(actButton("close", "退出（ESC）", LASER_ACTION_ICONS.close, off));
    doc.body.append(bar);
    toolbar = bar;
    syncToolbar();
  };
  // Edge-docked auto-hide: the bar rests as a thin tab on the left edge and
  // slides in only when the pointer comes near; the band in between keeps the
  // current state so hovering the revealed bar is stable.
  const syncToolbarProximity = (x: number) => {
    if (!toolbar) {
      return;
    }
    const next = toolbarProximity(x);
    if (next === "show") {
      clearTimeout(toolbarHideTimer);
      toolbar.classList.add(TOOLBAR_SHOW);
    } else if (next === "hide") {
      clearTimeout(toolbarHideTimer);
      toolbarHideTimer = setTimeout(() => toolbar?.classList.remove(TOOLBAR_SHOW), 500);
    }
  };

  // ---- stroke management ----------------------------------------------------
  function undoStroke() {
    const s = strokes.pop();
    if (s) {
      redoStack.push(s);
    }
    syncToolbar();
  }
  function redoStroke() {
    const s = redoStack.pop();
    if (s) {
      strokes.push(s);
    }
    syncToolbar();
  }
  function clearStrokes() {
    strokes.length = 0;
    redoStack.length = 0;
    drawing = null;
    syncToolbar();
  }

  function setTool(next: string) {
    if (!isLaserTool(next)) {
      return;
    }
    tool = next;
    drawing = null;
    points.length = 0;
    syncToolbar();
  }

  // ---- pointer + keyboard (bound only while active) -------------------------
  const onMove = (event: PointerEvent) => {
    const t = now();
    cursor.x = event.clientX;
    cursor.y = event.clientY;
    seen = true;
    syncToolbarProximity(event.clientX);
    if (drawing) {
      pushStrokePoint(drawing.pts, event.clientX, event.clientY, caps().strokePoints);
      return;
    }
    if (tool !== "laser") {
      return;
    }
    if (pushTrailPoint(points, event.clientX, event.clientY, t, caps().points)) {
      lastMoveAt = t;
    }
  };
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) {
      return;
    }
    if (tool === "pen" || tool === "hl") {
      drawing = {
        kind: tool,
        width: inkWidth(tool, settings),
        style: inkStrokeStyle(laserPalette(settings), tool, settings.hlAlpha),
        pts: [{ x: event.clientX, y: event.clientY }],
      };
      redoStack.length = 0;
      return;
    }
    ripples.push({ x: event.clientX, y: event.clientY, t: 0 });
    if (ripples.length > LASER_MAX_RIPPLES) {
      ripples.shift();
    }
  };
  const onUp = () => {
    if (!drawing) {
      return;
    }
    if (drawing.pts.length > 1) {
      strokes.push(drawing);
    }
    drawing = null;
    syncToolbar();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      off();
      return;
    }
    if (!active) {
      return;
    }
    const target = event.target as Element | null;
    if (target?.closest?.('input, textarea, [contenteditable="true"], [contenteditable=""]')) {
      return;
    }
    const action = resolveLaserKey(event);
    if (!action) {
      return;
    }
    switch (action.type) {
      case "undo":
        event.preventDefault();
        undoStroke();
        break;
      case "redo":
        event.preventDefault();
        redoStroke();
        break;
      case "clear":
        clearStrokes();
        break;
      case "tool":
        setTool(action.tool);
        break;
      case "exit":
        off();
        break;
    }
  };
  // Shift+wheel retunes the active tool (ppInk style); plain wheel scrolls.
  const onWheel = (event: WheelEvent) => {
    if (!active || !event.shiftKey) {
      return;
    }
    event.preventDefault();
    if (applyWheel(settings, tool, event.deltaY)) {
      saveSettings();
    }
  };
  const onLeave = () => {
    seen = false;
  };

  const syncButton = () => {
    for (const btn of doc.querySelectorAll(`#${LASER_ENTRY_ID}`)) {
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
  };

  function on() {
    if (active) {
      return;
    }
    active = true;
    root.classList.add(LASER_ON_CLASS);
    canvas = doc.createElement("canvas");
    canvas.id = LASER_CANVAS_ID;
    ctx = canvas.getContext("2d");
    doc.body.append(canvas);
    resize();
    win.addEventListener("resize", resize);
    win.addEventListener("pointermove", onMove, { passive: true });
    win.addEventListener("pointerdown", onDown, { passive: true });
    win.addEventListener("pointerup", onUp, { passive: true });
    win.addEventListener("keydown", onKey);
    win.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("pointerleave", onLeave);
    buildToolbar();
    rafId = win.requestAnimationFrame(frame);
    syncButton();
  }

  function off() {
    if (!active) {
      return;
    }
    active = false;
    root.classList.remove(LASER_ON_CLASS);
    win.cancelAnimationFrame(rafId);
    win.removeEventListener("resize", resize);
    win.removeEventListener("pointermove", onMove);
    win.removeEventListener("pointerdown", onDown);
    win.removeEventListener("pointerup", onUp);
    win.removeEventListener("keydown", onKey);
    win.removeEventListener("wheel", onWheel);
    root.removeEventListener("pointerleave", onLeave);
    clearTimeout(toolbarHideTimer);
    canvas?.remove();
    canvas = null;
    ctx = null;
    toolbar?.remove();
    toolbar = null;
    points.length = 0;
    ripples.length = 0;
    strokes.length = 0;
    redoStack.length = 0;
    drawing = null;
    seen = false;
    syncButton();
  }

  const toggle = () => (active ? off() : on());

  // ---- global sidebar footer launcher -----------------------------------------
  // The toolbox is global, not tied to one mode's workspace rail: it mounts
  // into the sidebar footer icon bar. Metre has no laser pointer.
  const mountLauncher = () => {
    const footer = doc.querySelector(".sidebar-shell__footer");
    const bar =
      footer?.querySelector(".sidebar-footer-actions") ??
      footer?.querySelector(".sidebar-footer-bar") ??
      footer;
    let btn = doc.getElementById(LASER_ENTRY_ID);
    const metre = root.getAttribute("data-laolao-mode") === "metre";
    if (metre && active) {
      // Switching into Metre closes an open toolbox: canvas and listeners go.
      off();
    }
    if (!bar || metre) {
      btn?.remove();
      return;
    }
    if (btn?.parentElement === bar) {
      return;
    }
    btn?.remove();
    btn = doc.createElement("button");
    btn.id = LASER_ENTRY_ID;
    (btn as HTMLButtonElement).type = "button";
    btn.className = "sidebar-brand__icon sidebar-footer-icon";
    btn.title = ENTRY_TITLE;
    btn.setAttribute("aria-label", ENTRY_LABEL);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    btn.innerHTML = laserSvg(LASER_TOOLS.laser.icon);
    btn.addEventListener("click", toggle);
    // Right-click opens the settings panel in the second half; until then it
    // only keeps the browser menu away, as the injection did.
    btn.addEventListener("contextmenu", (event) => event.preventDefault());
    const more = bar.querySelector(".laolao-footer-more");
    if (more) {
      more.before(btn);
    } else {
      bar.append(btn);
    }
  };

  return {
    toggle,
    on,
    off,
    setTool,
    active: () => active,
    tool: () => tool,
    settings,
    strokes: () => strokes.length,
    strokePoints: () => strokes.map((stroke) => stroke.pts.length),
    trailPoints: () => points.length,
    undo: undoStroke,
    redo: redoStroke,
    clear: clearStrokes,
    mountLauncher,
    dispose() {
      off();
      doc.getElementById(LASER_ENTRY_ID)?.remove();
    },
  };
}
