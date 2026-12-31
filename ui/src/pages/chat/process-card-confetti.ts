// The completion-sticker burst from laolao-process-card.js, scoped to the
// active native owner's rendered face. Its canvas and resize listener exist
// only for the finite lifetime of the particles.
import { processTuningNumber, processTuningPixelRatio } from "./process-card-tuning.ts";

const COLORS = ["#e94f91", "#69bdea", "#ffd84d", "#ff9cc6"];
const activeByDocument = new WeakMap<Document, () => void>();
type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  vr: number;
  w: number;
  h: number;
  c: string;
  life: number;
};

function prefersReducedMotion(doc: Document, win: Window): boolean {
  if (
    doc.documentElement.hasAttribute("data-pinkie-reduce-motion") ||
    (win as Window & { __pinkieMotion?: { reduce?: boolean } })["__pinkieMotion"]?.reduce === true
  ) {
    return true;
  }
  try {
    return win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    return false;
  }
}

/** The caller owns the returned cancellation, including the 140ms delay. */
export function scheduleProcessCardConfetti(
  anchor: Element,
  ownsCompletion: () => boolean,
): () => void {
  const doc = anchor.ownerDocument;
  const win = doc.defaultView;
  if (!win) {
    return () => undefined;
  }
  const eligible = () => anchor.isConnected && ownsCompletion() && !prefersReducedMotion(doc, win);
  let cancelled = false;
  let timeout: number | null = null;
  let safetyTimeout: number | null = null;
  let frame: number | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let fit: (() => void) | null = null;

  const cancel = () => {
    if (cancelled) {
      return;
    }
    cancelled = true;
    if (timeout !== null) {
      win.clearTimeout(timeout);
    }
    if (safetyTimeout !== null) {
      win.clearTimeout(safetyTimeout);
    }
    if (frame !== null) {
      win.cancelAnimationFrame(frame);
    }
    if (fit) {
      win.removeEventListener("resize", fit);
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas.remove();
      canvas = null;
    }
    if (activeByDocument.get(doc) === cancel) {
      activeByDocument.delete(doc);
    }
  };

  if (!eligible()) {
    return cancel;
  }
  timeout = win.setTimeout(() => {
    timeout = null;
    if (cancelled || !eligible()) {
      cancel();
      return;
    }
    const rect = anchor.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      cancel();
      return;
    }
    const overlay = doc.createElement("canvas");
    overlay.className = "pinkie-confetti";
    overlay.setAttribute("aria-hidden", "true");
    let ctx: CanvasRenderingContext2D | null;
    try {
      ctx = overlay.getContext("2d");
    } catch {
      // A missing canvas adapter should not break the status pill.
      cancel();
      return;
    }
    if (!ctx) {
      cancel();
      return;
    }
    const context = ctx;
    activeByDocument.get(doc)?.();
    activeByDocument.set(doc, cancel);
    canvas = overlay;
    doc.body.append(overlay);
    const isWindowsWebView =
      doc.documentElement.dataset.pinkiePlatform === "windows" ||
      typeof (win as unknown as { chrome?: { webview?: unknown } }).chrome?.webview !== "undefined";
    fit = () => {
      const ratio = isWindowsWebView
        ? Math.min(1, processTuningPixelRatio(win))
        : processTuningPixelRatio(win);
      overlay.width = Math.max(1, Math.floor(win.innerWidth * ratio));
      overlay.height = Math.max(1, Math.floor(win.innerHeight * ratio));
    };
    fit();
    win.addEventListener("resize", fit);
    safetyTimeout = win.setTimeout(cancel, 4_000);
    // The tuning store only exposes the documented 0.5–2 density presets.
    const density = Math.max(0.5, Math.min(2, processTuningNumber(win, "effects.particles", 1)));
    const count = Math.max(1, Math.round(22 * density));
    let particles: Particle[] = Array.from({ length: count }, (_, index) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
      const speed = 2 + Math.random() * 2.8;
      return {
        x: rect.left + rect.width * 0.6,
        y: rect.top + 8,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: Math.random() * 6,
        vr: (Math.random() - 0.5) * 0.3,
        w: 2.6 + Math.random() * 2.4,
        h: 4 + Math.random() * 3,
        c: COLORS[index % COLORS.length],
        life: 1,
      };
    });
    const tick = () => {
      frame = null;
      if (cancelled || !eligible()) {
        cancel();
        return;
      }
      const ratio = overlay.width / Math.max(1, win.innerWidth);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, win.innerWidth, win.innerHeight);
      particles = particles.filter((particle) => particle.life > 0);
      for (const particle of particles) {
        particle.vy += 0.08;
        particle.vx *= 0.98;
        particle.x += particle.vx;
        particle.y += particle.vy;
        particle.r += particle.vr;
        particle.life -= 0.014;
        context.save();
        context.globalAlpha = Math.min(1, particle.life * 1.5);
        context.translate(particle.x, particle.y);
        context.rotate(particle.r);
        context.fillStyle = particle.c;
        context.fillRect(
          -particle.w / 2,
          -particle.h / 2,
          particle.w,
          particle.h * Math.abs(Math.cos(particle.r * 2)) + 0.8,
        );
        context.restore();
      }
      if (particles.length) {
        frame = win.requestAnimationFrame(tick);
      } else {
        cancel();
      }
    };
    frame = win.requestAnimationFrame(tick);
  }, 140);
  return cancel;
}
