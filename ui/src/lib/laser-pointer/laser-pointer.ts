import { anchorPageDialog } from "../icons-page-tools.ts";
/**
 * K6 laser-pointer: native port of super-pinkie
 * `ui/injections/laolao-laser-pointer.js` per the 12-07 19:29 ruling.
 * First half: the single overlay canvas, the laser / pen / highlighter tools,
 * the edge-docked left toolbar, the keyboard (1-5, Cmd/Ctrl+Z, C, Escape),
 * Shift+wheel retuning and the sidebar footer launcher.
 * Second half: the spotlight / magnifier, the right-click settings panel, the
 * hint strip and the right workspace-rail launcher.
 *
 * Ported section by section, not redesigned: same element ids and class names
 * (the night skin, classic-shell and the 进阶调节 checks target them), same
 * numbers, same strokes, same texts. Every window / document listener of the
 * overlay is bound in `on()` and released in `off()`; the anchored settings
 * panel owns its positioning and dismissal listeners only while open. The launchers are
 * re-mounted by the caller's poll (the injection's 1.5s domWatch poll), no
 * observers. Styles live in `styles/laser-pointer.css`.
 */
import {
  LASER_COLOR_PRESETS,
  laserIdleMs,
  laserTrailMs,
  loadLaserSettings,
  LASER_SETTINGS_KEY,
  type LaserSettings,
} from "../laser-settings.ts";
import { pinkieIconMarkup } from "../pinkie-icons.ts";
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
  laserSliderFill,
  laserSvg,
  magCrop,
  LASER_ACTION_ICONS,
  LASER_HINT_MS,
  LASER_HINTS,
  LASER_LENS_RADIUS,
  LASER_MAX_RIPPLES,
  LASER_SETTING_SECTIONS,
  LASER_SETTINGS_FOOT,
  LASER_SPOT_INNER,
  LASER_SPOT_OUTER,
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
  type LaserSlider,
  type LaserTool,
  type Ripple,
  type TrailPoint,
} from "./laser-ink.ts";

export const LASER_ON_CLASS = "laolao-laser-on";
export const LASER_INK_CLASS = "laolao-laser-ink";
export const LASER_ENTRY_ID = "pinkie-laser-entry";
export const LASER_RAIL_ENTRY_ID = "pinkie-laser-rail-entry";
/** Both launchers: a pointerdown inside either never dismisses the settings panel. */
const LAUNCHERS = `#${LASER_ENTRY_ID}, #${LASER_RAIL_ENTRY_ID}`;
/** Settings panel geometry: CSS width / max-height, viewport margin, anchor gap. */
export const SETTINGS_WIDTH = 304;
export const SETTINGS_MAX_HEIGHT = 600;
export const SETTINGS_EDGE = 8;
export const SETTINGS_GAP = 10;
export const LASER_CANVAS_ID = "pinkie-laser-canvas";
export const LASER_TOOLBAR_ID = "pinkie-laser-toolbar";
export const LASER_HINT_ID = "pinkie-laser-hint";
/** The chat composer (input box + toolbar row) the hint strip keeps clear of. */
export const LASER_HINT_COMPOSER = ".agent-chat__input";
/** Gap between the hint strip and the top of the composer, px. */
export const LASER_HINT_COMPOSER_GAP = 12;
/** The strip's CSS `bottom`: it never sits lower than this. */
export const LASER_HINT_MIN_BOTTOM = 34;
export const LASER_SETTINGS_ID = "pinkie-laser-settings";
const TOOLBAR_SHOW = "laolao-laser-toolbar--show";
const HINT_SHOW = "laolao-laser-hint--show";
const ENTRY_TITLE = "演示工具：左键开启，右键设置（ESC 退出）";
const ENTRY_LABEL = "演示工具：激光笔、画笔、荧光笔、聚光灯、放大镜";
const SETTINGS_TITLE = "演示工具设置";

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
  /** Shared rail insertion contract, read from the current domWatch owner. */
  placeInRail?: (rail: Element, button: HTMLElement) => boolean;
  /** The quiet scheduler can suppress the toolbox while Metre is activating. */
  quiet?: () => boolean;
  /** Optional native viewport snapshot provider (used where getDisplayMedia is unavailable). */
  captureViewport?: () => (() => Promise<string | null> | string | null) | null | undefined;
  /** Defaults to `win.matchMedia('(prefers-reduced-motion: reduce)')`, read once. */
  reducedMotion?: boolean;
  now?: () => number;
}

/** The `window.__laolaoLaser` surface the injection published. */
export interface LaserPointerApi {
  toggle(): void;
  on(): void;
  off(): void;
  setTool(next: string): void;
  /** Toggles the settings panel next to `anchor` (classic-shell passes its footer menu button). */
  openSettings(anchor?: Element | null): void;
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
  /** Idempotent: (re)places the workspace-rail launcher, removes it when there is no rail. */
  mountRail(): void;
  /** Leaves the overlay, closes the panel and removes both launchers and the hint. */
  dispose(): void;
}

export function createLaserPointer(host: LaserPointerHost): LaserPointer {
  const { doc, win, storage } = host;
  const root = doc.documentElement;
  const reduced =
    host.reducedMotion ?? win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  const now = host.now ?? (() => win.performance.now());
  const tuning = (): LaserTuning | null | undefined => host.tuning?.();
  const isMetre = () =>
    root.getAttribute("data-laolao-mode") === "metre" || host.quiet?.() === true;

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
  // Client coordinates for drawing, screen coordinates for the magnifier crop.
  const cursor = { x: 0, y: 0, sx: 0, sy: 0 };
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

  // ---- hint strip -------------------------------------------------------------
  // The strip's CSS keeps the injection's `bottom: 34px`, which at narrow
  // widths lands on the composer's toolbar row. When a composer is on screen
  // the strip sits LASER_HINT_COMPOSER_GAP px above it instead (never lower
  // than the CSS spot); with no composer the CSS value stands.
  const liftHintAboveComposer = (strip: HTMLElement) => {
    const composer = doc.querySelector(LASER_HINT_COMPOSER);
    const rect = composer?.getBoundingClientRect();
    if (rect && rect.height > 0 && rect.top > 0 && rect.top < win.innerHeight) {
      const bottom = Math.max(
        LASER_HINT_MIN_BOTTOM,
        win.innerHeight - rect.top + LASER_HINT_COMPOSER_GAP,
      );
      strip.style.bottom = `${Math.round(bottom)}px`;
    } else {
      strip.style.removeProperty("bottom");
    }
  };
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  const showHint = (text: string) => {
    let hint = doc.getElementById(LASER_HINT_ID);
    if (!hint) {
      hint = doc.createElement("div");
      hint.id = LASER_HINT_ID;
      doc.body.append(hint);
    }
    const strip = hint;
    strip.textContent = text;
    liftHintAboveComposer(strip);
    win.requestAnimationFrame(() => strip.classList.add(HINT_SHOW));
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => strip.classList.remove(HINT_SHOW), LASER_HINT_MS);
  };
  const removeHint = () => {
    clearTimeout(hintTimer);
    doc.getElementById(LASER_HINT_ID)?.remove();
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

  // Spotlight: one radial gradient covering the whole screen — transparent
  // inside the aperture, dim outside. Strokes drawn afterwards stay lit.
  const drawSpot = (c: CanvasRenderingContext2D, x: number, y: number) => {
    const r = settings.spotRadius;
    const dim = c.createRadialGradient(x, y, r * LASER_SPOT_INNER, x, y, r * LASER_SPOT_OUTER);
    dim.addColorStop(0, "rgba(24,10,18,0)");
    dim.addColorStop(1, `rgba(24,10,18,${settings.spotDim})`);
    c.fillStyle = dim;
    c.fillRect(0, 0, win.innerWidth, win.innerHeight);
    c.strokeStyle = "rgba(255,255,255,.5)";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(x, y, r * 1.02, 0, Math.PI * 2);
    c.stroke();
  };

  // Magnifier: a circular lens sampling either a native viewport snapshot
  // (macOS WKWebView has no getDisplayMedia) or a live screen-capture stream.
  let magStream: MediaStream | null = null;
  let magVideo: HTMLVideoElement | null = null;
  let magVideoViewport = false;
  let magImage: HTMLImageElement | null = null;
  let magRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  let magSnapRefresh: (() => void) | null = null;
  // Bumped by every start / stop so a capture that resolves late (the tool
  // changed, or the overlay closed, while the picker was up) is released.
  let magRequest = 0;
  const stopMag = () => {
    magRequest++;
    clearTimeout(magRefreshTimer);
    magRefreshTimer = undefined;
    if (magSnapRefresh) {
      win.removeEventListener("scroll", magSnapRefresh, true);
      win.removeEventListener("resize", magSnapRefresh);
      magSnapRefresh = null;
    }
    magImage = null;
    magVideoViewport = false;
    if (canvas) {
      canvas.style.visibility = "";
    }
    for (const track of magStream?.getTracks() ?? []) {
      track.stop();
    }
    magStream = null;
    if (magVideo) {
      magVideo.srcObject = null;
      magVideo = null;
    }
  };
  // Falls back to the spotlight; the reason is shown after the spotlight's own
  // hint so it stays on screen.
  const fallBackToSpot = (text: string) => {
    if (active && tool === "mag") {
      setTool("spot");
      showHint(text);
    }
  };
  const loadMagImage = (url: string): Promise<HTMLImageElement | null> =>
    new Promise((resolve) => {
      const img = doc.createElement("img");
      img.addEventListener("load", () => resolve(img.naturalWidth > 0 ? img : null), {
        once: true,
      });
      img.addEventListener("error", () => resolve(null), { once: true });
      img.src = url;
      if (img.complete && img.naturalWidth > 0) {
        resolve(img);
      }
    });
  const startMag = async () => {
    const capture = host.captureViewport?.();
    if (typeof capture === "function") {
      const request = ++magRequest;
      const snap = async (): Promise<boolean> => {
        if (request !== magRequest) {
          return false;
        }
        if (canvas) {
          canvas.style.visibility = "hidden";
        }
        let url: string | null = null;
        try {
          url = await capture();
        } catch {
          url = null;
        } finally {
          if (canvas) {
            canvas.style.visibility = "";
          }
        }
        if (request !== magRequest || typeof url !== "string" || !url) {
          return false;
        }
        const img = await loadMagImage(url);
        if (request !== magRequest || !img) {
          return false;
        }
        magImage = img;
        return true;
      };
      if (await snap()) {
        if (request === magRequest && active && tool === "mag") {
          const scheduleRefresh = () => {
            if (request !== magRequest) {
              return;
            }
            clearTimeout(magRefreshTimer);
            magRefreshTimer = setTimeout(() => {
              void snap();
            }, 180);
          };
          magSnapRefresh = scheduleRefresh;
          win.addEventListener("scroll", scheduleRefresh, { capture: true, passive: true });
          win.addEventListener("resize", scheduleRefresh, { passive: true });
        }
        return;
      }
      if (request !== magRequest) {
        return;
      }
    }
    const media = win.navigator?.mediaDevices;
    if (typeof media?.getDisplayMedia !== "function") {
      fallBackToSpot(LASER_HINTS.magUnsupported);
      return;
    }
    const request = ++magRequest;
    try {
      const stream = await media.getDisplayMedia({ video: true, audio: false });
      if (request !== magRequest) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }
      magStream = stream;
      const track = stream.getVideoTracks()[0];
      magVideoViewport = track?.getSettings?.()?.displaySurface === "browser";
      const video = doc.createElement("video");
      video.muted = true;
      video.srcObject = stream;
      magVideo = video;
      await video.play();
      track?.addEventListener("ended", () => {
        if (magStream !== stream) {
          return;
        }
        stopMag();
        fallBackToSpot(LASER_HINTS.magEnded);
      });
    } catch {
      if (request !== magRequest) {
        return;
      }
      stopMag();
      fallBackToSpot(LASER_HINTS.magDenied);
    }
  };
  const drawLens = (c: CanvasRenderingContext2D) => {
    const pal = laserPalette(settings);
    const R = LASER_LENS_RADIUS;
    const img = magImage;
    const video = magVideo;
    const source: CanvasImageSource | null =
      img && img.naturalWidth > 0
        ? img
        : video && video.readyState >= 2 && video.videoWidth
          ? video
          : null;
    if (source) {
      const useViewport = source === img || magVideoViewport;
      const srcSize =
        source === img
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : { width: video!.videoWidth, height: video!.videoHeight };
      const refSize = useViewport
        ? { width: win.innerWidth, height: win.innerHeight }
        : {
            width: win.screen?.width || win.innerWidth,
            height: win.screen?.height || win.innerHeight,
          };
      const point = useViewport ? { x: cursor.x, y: cursor.y } : { x: cursor.sx, y: cursor.sy };
      const crop = magCrop(srcSize, refSize, point, settings.magZoom, R);
      c.save();
      c.beginPath();
      c.arc(cursor.x, cursor.y, R, 0, Math.PI * 2);
      c.clip();
      c.drawImage(
        source,
        crop.sx,
        crop.sy,
        crop.sw,
        crop.sh,
        cursor.x - R,
        cursor.y - R,
        R * 2,
        R * 2,
      );
      c.restore();
    }
    c.strokeStyle = `rgba(${pal.pink[0]},${pal.pink[1]},${pal.pink[2]},.95)`;
    c.lineWidth = 2.5;
    c.beginPath();
    c.arc(cursor.x, cursor.y, R, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = "rgba(255,255,255,.8)";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(cursor.x, cursor.y, R - 3.5, 0, Math.PI * 2);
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

    if (tool === "spot" && seen) {
      drawSpot(c, cursor.x, cursor.y);
    }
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
    if (tool === "mag" && seen) {
      drawLens(c);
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

  // ---- settings popover (right-click a launcher) ------------------------------
  let settingsPanel: HTMLElement | null = null;
  let settingsListeners: AbortController | null = null;
  function closeSettings() {
    settingsListeners?.abort();
    settingsListeners = null;
    settingsPanel?.remove();
    settingsPanel = null;
  }
  const sliderRow = (spec: LaserSlider, index: number) => {
    const row = doc.createElement("div");
    row.className = "laser-row";
    const name = doc.createElement("label");
    name.textContent = spec.label;
    const input = doc.createElement("input");
    input.type = "range";
    input.id = `pinkie-laser-range-${index}`;
    name.htmlFor = input.id;
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.value = String(settings[spec.key]);
    input.setAttribute("aria-label", spec.label);
    const out = doc.createElement("output");
    out.textContent = spec.format(settings[spec.key]);
    // 轨道左边按当前值填色，一眼看出大概在哪个位置
    const fill = () =>
      input.style.setProperty("--p", laserSliderFill(Number(input.value), spec.min, spec.max));
    fill();
    input.addEventListener("input", () => {
      settings[spec.key] = Number(input.value);
      saveSettings();
      out.textContent = spec.format(settings[spec.key]);
      fill();
    });
    row.append(name, input, out);
    return row;
  };
  const colorRow = () => {
    const row = doc.createElement("div");
    row.className = "laser-row laser-row--colors";
    const label = doc.createElement("label");
    label.textContent = "颜色";
    const swatches = doc.createElement("div");
    swatches.className = "laser-swatches";
    LASER_COLOR_PRESETS.forEach((preset, index) => {
      const sw = doc.createElement("button");
      sw.type = "button";
      sw.className = "laser-swatch";
      sw.style.background = preset.css;
      sw.style.color = preset.css;
      sw.title = preset.name;
      sw.setAttribute("aria-label", `主题色：${preset.name}`);
      sw.setAttribute("aria-pressed", settings.color === index ? "true" : "false");
      sw.addEventListener("click", () => {
        settings.color = index;
        saveSettings();
        for (const el of swatches.querySelectorAll(".laser-swatch")) {
          el.setAttribute("aria-pressed", el === sw ? "true" : "false");
        }
      });
      swatches.append(sw);
    });
    row.append(label, swatches);
    return row;
  };
  function openSettings(anchor?: Element | null) {
    if (isMetre()) {
      closeSettings();
      return;
    }
    if (settingsPanel) {
      closeSettings();
      return;
    }
    const at =
      anchor ?? doc.getElementById(LASER_ENTRY_ID) ?? doc.getElementById(LASER_RAIL_ENTRY_ID);
    const panel = doc.createElement("div");
    panel.id = LASER_SETTINGS_ID;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", SETTINGS_TITLE);

    const head = doc.createElement("h4");
    head.textContent = SETTINGS_TITLE;
    const closer = doc.createElement("button");
    closer.type = "button";
    closer.textContent = "✕";
    closer.setAttribute("aria-label", "关闭设置");
    closer.addEventListener("click", () => {
      closeSettings();
      if (at?.isConnected) {
        (at as HTMLElement).focus?.({ preventScroll: true });
      }
    });
    head.append(closer);
    const fields = doc.createElement("div");
    fields.className = "laser-fields";
    panel.append(head, fields);

    for (const section of LASER_SETTING_SECTIONS) {
      const title = doc.createElement("h5");
      title.textContent = section.title;
      fields.append(title);
      for (const spec of section.sliders) {
        fields.append(sliderRow(spec, fields.childElementCount));
      }
    }
    fields.append(colorRow());

    const foot = doc.createElement("div");
    foot.className = "laser-foot";
    foot.textContent = LASER_SETTINGS_FOOT;
    fields.append(foot);

    doc.body.append(panel);
    settingsPanel = panel;
    // Both launchers can toggle the same panel. Exclude their subtrees so a
    // real right-click on an SVG path does not dismiss it before contextmenu.
    settingsListeners = anchorPageDialog(panel, at, closer, closeSettings, {
      additionalAnchors: Array.from(doc.querySelectorAll(LAUNCHERS)),
    });
    closer.focus({ preventScroll: true });
  }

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

  const isInkTool = (kind: LaserTool) => kind === "pen" || kind === "hl";
  const syncToolClass = () => {
    root.classList.toggle(LASER_INK_CLASS, active && isInkTool(tool));
  };
  const isToolboxUi = (target: EventTarget | null): boolean => {
    const el = target as Element | null;
    return typeof el?.closest === "function"
      ? Boolean(el.closest(`#${LASER_TOOLBAR_ID}, #${LASER_SETTINGS_ID}, ${LAUNCHERS}`))
      : false;
  };
  let suppressClick = false;
  let suppressClickTimer: ReturnType<typeof setTimeout> | undefined;

  // ---- tool switching ---------------------------------------------------------
  function setTool(next: string) {
    if (!isLaserTool(next)) {
      return;
    }
    const prev = tool;
    if (prev === "mag" && next !== "mag") {
      stopMag();
    }
    tool = next;
    drawing = null;
    points.length = 0;
    syncToolClass();
    syncToolbar();
    showHint(LASER_TOOLS[next].hint);
    // Screen capture runs only while the overlay is on; on() starts it otherwise.
    if (next === "mag" && prev !== "mag" && active) {
      void startMag();
    }
  }

  // ---- pointer + keyboard (bound only while active) -------------------------
  const onMove = (event: PointerEvent) => {
    const t = now();
    cursor.x = event.clientX;
    cursor.y = event.clientY;
    cursor.sx = event.screenX;
    cursor.sy = event.screenY;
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
    if (event.button !== 0 || isToolboxUi(event.target)) {
      return;
    }
    if (isInkTool(tool)) {
      // Prevent native text selection / link drag so pen & highlighter draw cleanly in WebKit/Chromium.
      event.preventDefault();
      suppressClick = true;
      clearTimeout(suppressClickTimer);
      drawing = {
        kind: tool,
        width: inkWidth(tool, settings),
        style: inkStrokeStyle(laserPalette(settings), tool, settings.hlAlpha),
        pts: [{ x: event.clientX, y: event.clientY }],
      };
      redoStack.length = 0;
      return;
    }
    suppressClick = false;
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
    if (suppressClick) {
      clearTimeout(suppressClickTimer);
      suppressClickTimer = setTimeout(() => {
        suppressClick = false;
      }, 0);
    }
  };
  const onSelectOrDrag = (event: Event) => {
    if (active && isInkTool(tool) && !isToolboxUi(event.target)) {
      event.preventDefault();
    }
  };
  const onClickCapture = (event: MouseEvent) => {
    if (!suppressClick) {
      return;
    }
    suppressClick = false;
    clearTimeout(suppressClickTimer);
    if (!isToolboxUi(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      // The settings dialog owns Escape in capture phase. IME Escape must not
      // fall through to the active overlay when the dialog leaves it untouched.
      if (settingsPanel && event.isComposing) {
        return;
      }
      // Settings panel gets the first Escape; the toolbox itself gets the next.
      if (settingsPanel) {
        closeSettings();
        return;
      }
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
    for (const btn of doc.querySelectorAll(`#${LASER_ENTRY_ID}, #${LASER_RAIL_ENTRY_ID}`)) {
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
  };

  function on() {
    if (active || isMetre()) {
      return;
    }
    active = true;
    root.classList.add(LASER_ON_CLASS);
    syncToolClass();
    canvas = doc.createElement("canvas");
    canvas.id = LASER_CANVAS_ID;
    ctx = canvas.getContext("2d");
    doc.body.append(canvas);
    resize();
    win.addEventListener("resize", resize);
    win.addEventListener("pointermove", onMove, { passive: true });
    win.addEventListener("pointerdown", onDown, { passive: false });
    win.addEventListener("pointerup", onUp, { passive: true });
    win.addEventListener("pointercancel", onUp, { passive: true });
    win.addEventListener("blur", onUp);
    win.addEventListener("selectstart", onSelectOrDrag);
    win.addEventListener("dragstart", onSelectOrDrag);
    win.addEventListener("click", onClickCapture, true);
    win.addEventListener("keydown", onKey);
    win.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("pointerleave", onLeave);
    buildToolbar();
    rafId = win.requestAnimationFrame(frame);
    syncButton();
    showHint(LASER_HINTS.on);
    if (tool === "mag") {
      void startMag();
    }
  }

  function off() {
    if (!active) {
      return;
    }
    active = false;
    root.classList.remove(LASER_ON_CLASS, LASER_INK_CLASS);
    win.cancelAnimationFrame(rafId);
    win.removeEventListener("resize", resize);
    win.removeEventListener("pointermove", onMove);
    win.removeEventListener("pointerdown", onDown);
    win.removeEventListener("pointerup", onUp);
    win.removeEventListener("pointercancel", onUp);
    win.removeEventListener("blur", onUp);
    win.removeEventListener("selectstart", onSelectOrDrag);
    win.removeEventListener("dragstart", onSelectOrDrag);
    win.removeEventListener("click", onClickCapture, true);
    win.removeEventListener("keydown", onKey);
    win.removeEventListener("wheel", onWheel);
    root.removeEventListener("pointerleave", onLeave);
    stopMag();
    clearTimeout(toolbarHideTimer);
    clearTimeout(suppressClickTimer);
    suppressClick = false;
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
    closeSettings();
    removeHint();
    syncButton();
  }

  const toggle = () => (active ? off() : on());

  // ---- launchers ----------------------------------------------------------------
  // Left-click toggles the overlay, right-click toggles the settings panel.
  const launcher = (id: string, className: string, icon: string) => {
    const btn = doc.createElement("button");
    btn.id = id;
    btn.type = "button";
    btn.className = className;
    btn.title = ENTRY_TITLE;
    btn.setAttribute("aria-label", ENTRY_LABEL);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    btn.innerHTML = icon;
    btn.addEventListener("click", toggle);
    btn.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openSettings(btn);
    });
    return btn;
  };

  // The toolbox is global, not tied to one mode's workspace rail: it mounts
  // into the sidebar footer icon bar. Metre has no laser pointer.
  const mountLauncher = () => {
    const footer = doc.querySelector(".sidebar-shell__footer");
    const bar =
      footer?.querySelector(".sidebar-footer-actions") ??
      footer?.querySelector(".sidebar-footer-bar") ??
      footer;
    const existing = doc.getElementById(LASER_ENTRY_ID);
    const metre = isMetre();
    if (metre) {
      // The fallback poll also closes settings when no overlay was active.
      off();
      closeSettings();
    }
    if (!bar || metre) {
      existing?.remove();
      return;
    }
    if (existing?.parentElement === bar) {
      return;
    }
    existing?.remove();
    const btn = launcher(
      LASER_ENTRY_ID,
      "sidebar-brand__icon sidebar-footer-icon",
      laserSvg(LASER_TOOLS.laser.icon),
    );
    const more = bar.querySelector(".laolao-footer-more");
    if (more) {
      more.before(btn);
    } else {
      bar.append(btn);
    }
  };

  // The right rail gets the same launcher, right under the day/night toggle,
  // ahead of the browser / party entries.
  const mountRail = () => {
    const rail = doc.querySelector(".chat-workbench > .chat-workspace-rail, .chat-workspace-rail");
    const existing = doc.getElementById(LASER_RAIL_ENTRY_ID);
    if (!rail || isMetre()) {
      existing?.remove();
      return;
    }
    if (existing?.parentElement === rail) {
      return;
    }
    existing?.remove();
    const btn = launcher(
      LASER_RAIL_ENTRY_ID,
      "pinkie-rail-quick",
      pinkieIconMarkup("wand") || laserSvg(LASER_TOOLS.laser.icon),
    );
    if (host.placeInRail?.(rail, btn)) {
      return;
    }
    // Older native domWatch builds do not publish placeInRail yet. Use the
    // same order for this launcher without claiming or mutating that global.
    const anchor = Array.from(rail.children).find((child) =>
      [
        "laolao-browser-workspace-entry",
        "pinkie-whiteboard-entry",
        "pinkie-party-entry",
        "pinkie-roundtable-entry",
        "pinkie-power-entry",
      ].includes(child.id),
    );
    rail.insertBefore(btn, anchor ?? null);
  };

  return {
    toggle,
    on,
    off,
    setTool,
    openSettings,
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
    mountRail,
    dispose() {
      off();
      closeSettings();
      removeHint();
      doc.getElementById(LASER_ENTRY_ID)?.remove();
      doc.getElementById(LASER_RAIL_ENTRY_ID)?.remove();
    },
  };
}
