/** Native counterpart of Super Pinkie's metre interaction helpers.
 * Views call these directly; there is no page observer.
 */
export type MetreSplitterOptions = {
  key: string;
  min: number;
  get: () => number;
  set: (width: number) => void;
};

export type MetreSplitter = {
  cancel: () => boolean;
  update: (width: number, max: number) => void;
};

export type MetreIlluminateOptions = {
  src: HTMLCanvasElement;
  cv: HTMLCanvasElement;
  cols: number;
  rows: number;
  cellCss: number;
  cellDev: number;
  Q: number;
  E8: number;
  S32: number;
  frame: () => PromiseLike<unknown>;
  clamp: (value: number) => number;
  anchor?: number;
  active: () => boolean;
};

export type MetreInteraction = {
  splitter: (grip: HTMLElement, page: HTMLElement, options: MetreSplitterOptions) => MetreSplitter;
  pulse: (node: HTMLElement) => void;
  illuminate: (options: MetreIlluminateOptions) => Promise<void>;
};

const DRAG_FINISH_EVENTS = ["pointerup", "pointercancel", "lostpointercapture"] as const;

function createSplitter(
  win: Window,
  grip: HTMLElement,
  page: HTMLElement,
  { key, min, get, set }: MetreSplitterOptions,
  lifetime: AbortSignal,
  drags: Set<() => boolean>,
): MetreSplitter {
  let endDrag: ((commit: boolean) => void) | null = null;
  let maxWidth = min;
  grip.tabIndex = 0;
  grip.setAttribute("aria-controls", page.id);
  grip.title = "拖动或按左右键调宽度，双击或回车恢复默认";

  const save = () => {
    try {
      const width = get();
      if (width) {
        win.localStorage.setItem(key, String(width));
      } else {
        win.localStorage.removeItem(key);
      }
    } catch {
      // Keep the current width even when storage is unavailable.
    }
  };
  const resize = (value: number) => {
    const next = value ? Math.max(min, Math.min(maxWidth, value)) : 0;
    if (get() !== next) {
      set(next);
    }
  };
  const reset = () => {
    resize(0);
    save();
  };
  const cancel = () => {
    if (!endDrag) {
      return false;
    }
    endDrag(false);
    return true;
  };

  grip.addEventListener("dblclick", reset, { signal: lifetime });
  grip.addEventListener(
    "keydown",
    (event) => {
      if (event.altKey || event.metaKey || event.ctrlKey || !page.classList.contains("is-docked")) {
        return;
      }
      if (endDrag) {
        if (event.key === "Escape") {
          cancel();
          event.preventDefault();
        }
        return;
      }
      const width = Number.parseInt(page.style.width, 10);
      const step = event.shiftKey ? 48 : 16;
      const values = new Map([
        ["ArrowLeft", width + step],
        ["ArrowRight", width - step],
        ["Home", min],
        ["End", maxWidth],
        ["Enter", 0],
      ]);
      const value = values.get(event.key);
      if (value === undefined) {
        return;
      }
      event.preventDefault();
      resize(value);
      save();
    },
    { signal: lifetime },
  );

  grip.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || endDrag || !page.classList.contains("is-docked")) {
        return;
      }
      event.preventDefault();
      const id = event.pointerId;
      const before = get();
      const left = event.clientX;
      const start = Number.parseInt(page.style.width, 10);
      let frame: number | null = null;
      let next = start;
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== id) {
          return;
        }
        next = Math.round(start + left - ev.clientX);
        if (frame === null) {
          frame = win.requestAnimationFrame(() => {
            frame = null;
            resize(next);
          });
        }
      };
      const finish = (ev: PointerEvent) => {
        if (ev.pointerId !== id) {
          return;
        }
        if (ev.type === "pointerup") {
          move(ev);
        }
        endDrag?.(ev.type === "pointerup");
      };

      grip.setPointerCapture(id);
      page.classList.add("is-resizing");
      drags.add(cancel);
      endDrag = (commit) => {
        endDrag = null;
        drags.delete(cancel);
        if (frame !== null) {
          win.cancelAnimationFrame(frame);
        }
        grip.removeEventListener("pointermove", move);
        for (const type of DRAG_FINISH_EVENTS) {
          grip.removeEventListener(type, finish);
        }
        if (grip.hasPointerCapture(id)) {
          grip.releasePointerCapture(id);
        }
        page.classList.remove("is-resizing");
        if (commit && next !== start) {
          resize(next);
          save();
        } else if (get() !== before) {
          set(before);
        }
      };
      grip.addEventListener("pointermove", move);
      for (const type of DRAG_FINISH_EVENTS) {
        grip.addEventListener(type, finish);
      }
    },
    { signal: lifetime },
  );

  return {
    cancel,
    update(width, max) {
      if (lifetime.aborted) {
        return;
      }
      maxWidth = max;
      grip.setAttribute("aria-valuemin", String(min));
      grip.setAttribute("aria-valuemax", String(max));
      grip.setAttribute("aria-valuenow", String(width));
      grip.setAttribute("aria-valuetext", width + " 像素");
    },
  };
}

async function illuminateStage(
  win: Window,
  doc: Document,
  {
    src,
    cv,
    cols,
    rows,
    cellCss,
    cellDev,
    Q,
    E8,
    S32,
    frame,
    clamp,
    anchor,
    active,
  }: MetreIlluminateOptions,
): Promise<void> {
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  const low = doc.createElement("canvas");
  low.width = cols;
  low.height = rows;
  const lowCtx = low.getContext("2d", { willReadFrequently: true });
  if (!ctx || !lowCtx || !cols || !rows) {
    return;
  }
  lowCtx.imageSmoothingEnabled = false;
  const rootStyle = win.getComputedStyle(doc.documentElement);
  const [br, bg, bb] = (rootStyle.backgroundColor.match(/[\d.]+/g) || [247, 246, 243]).map(Number);
  const bandCss =
    Number.parseFloat(rootStyle.getPropertyValue("--metre-band")) || rows * cellCss * 0.4;
  const bandRows = Math.round(bandCss / cellCss);
  const y0 = rows - bandRows;
  const floorY = y0 + Math.round(bandRows * 0.4);
  const center = cols / 2;
  const off = 0.12;
  const podiumAt = Q * 1.5;
  const podiumX = typeof anchor === "number" && Number.isFinite(anchor) ? anchor : center;
  const floorHeight = rows - floorY;
  const lampY = floorY + floorHeight * 0.55;
  const lamps = Array.from({ length: 8 }, (_, i) => ({
    x: ((i + 0.5) / 8) * cols,
    y: lampY,
    rx: (cols / 8) * 0.9,
    ry: floorHeight * 0.9,
    at: E8 + i * S32,
  })).filter((lamp) => Math.abs(lamp.x - podiumX) > cols * 0.08);
  lamps.push({ x: podiumX, y: lampY, rx: cols * 0.1, ry: floorHeight * 1.05, at: podiumAt });

  const pixelCount = cols * rows;
  const zone = new Uint8Array(pixelCount);
  const wallAt = new Float32Array(pixelCount);
  const near = new Uint8Array(pixelCount);
  const dist = new Float32Array(pixelCount);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const p = y * cols + x;
      if (y < floorY) {
        wallAt[p] = (Math.abs(x - center) / center) * 260;
        continue;
      }
      zone[p] = 1;
      let best = 9;
      let bestIndex = 0;
      for (let i = 0; i < lamps.length; i++) {
        const lamp = lamps[i];
        const dx = (x - lamp.x) / lamp.rx;
        const dy = (y - lamp.y) / lamp.ry;
        const distance = dx * dx + dy * dy;
        if (distance < best) {
          best = distance;
          bestIndex = i;
        }
      }
      near[p] = bestIndex;
      dist[p] = Math.sqrt(best);
    }
  }

  const soft = (d: number) => (d < 0 ? off : d < 70 ? 0.4 : d < 140 ? 0.75 : 1);
  const pop = (d: number) => (d < 0 ? 0 : d < 50 ? 0.6 : d < 130 ? 1.25 : 1);
  const pool = (d: number) => (d < 0.45 ? 1 : d < 0.75 ? 0.62 : d < 1 ? 0.34 : 0);
  const mix = (c: number, b: number, f: number) => Math.max(0, Math.min(255, b + (c - b) * f));
  src.style.opacity = "0";
  const start = win.performance.now();
  const end = podiumAt + 380;
  let elapsed: number;
  let previous = -Infinity;
  while (active() && src.isConnected && (elapsed = win.performance.now() - start) < end) {
    // Limit full canvas readback to roughly 30 fps on high-refresh displays.
    if (elapsed - previous < 32) {
      await frame();
      continue;
    }
    previous = elapsed;
    const all = clamp((elapsed - podiumAt - 60) / 240);
    lowCtx.clearRect(0, 0, cols, rows);
    lowCtx.drawImage(src, 0, 0, cols * cellDev, rows * cellDev, 0, 0, cols, rows);
    const image = lowCtx.getImageData(0, 0, cols, rows);
    const data = image.data;
    for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
      if (!data[i + 3]) {
        continue;
      }
      const factor = zone[p]
        ? Math.max(
            off + (1 - off) * all,
            off + (1 - off) * pool(dist[p]) * pop(elapsed - lamps[near[p]].at),
          )
        : soft(elapsed - wallAt[p]);
      if (factor !== 1) {
        data[i] = mix(data[i], br, factor);
        data[i + 1] = mix(data[i + 1], bg, factor);
        data[i + 2] = mix(data[i + 2], bb, factor);
      }
    }
    ctx.putImageData(image, 0, 0);
    await frame();
  }
}

export function createMetreInteraction(win: Window, doc: Document) {
  const lifetime = new AbortController();
  const drags = new Set<() => boolean>();
  const pulses = new Set<Animation>();
  const stopPulses = () => {
    for (const effect of pulses) {
      effect.cancel();
      pulses.delete(effect);
    }
  };
  const reduced = () =>
    doc.documentElement.hasAttribute("data-pinkie-reduce-motion") ||
    win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  const onMotionChange = () => {
    if (reduced()) {
      stopPulses();
    }
  };
  win.addEventListener("pinkie:motion-change", onMotionChange);
  const api = Object.freeze<MetreInteraction>({
    splitter: (grip, page, options) =>
      createSplitter(win, grip, page, options, lifetime.signal, drags),
    pulse(node) {
      if (lifetime.signal.aborted || reduced()) {
        return;
      }
      const effect = node.animate?.(
        [
          { opacity: 0.68, translate: "0 3px" },
          { opacity: 1, translate: "0 0" },
        ],
        { duration: 200, easing: "cubic-bezier(.2,.75,.2,1)" },
      );
      if (effect) {
        pulses.add(effect);
        const remove = () => {
          pulses.delete(effect);
        };
        effect.addEventListener("finish", remove, { once: true });
        effect.addEventListener("cancel", remove, { once: true });
      }
    },
    illuminate: (options) =>
      lifetime.signal.aborted || reduced()
        ? Promise.resolve()
        : illuminateStage(win, doc, {
            ...options,
            // The stage owner restores the source opacity when its transition ends.
            active: () => !lifetime.signal.aborted && !reduced() && options.active(),
          }),
  });
  return {
    api,
    dispose() {
      lifetime.abort();
      drags.forEach((cancel) => cancel());
      win.removeEventListener("pinkie:motion-change", onMotionChange);
      stopPulses();
    },
  };
}
