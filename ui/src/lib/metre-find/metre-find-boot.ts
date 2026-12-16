// K6 boot replacement for legacy `laolao-metre-find.js`: wires the native
// metre-find controller and publishes `window.Pinkie.metreFind`. Stays inert
// when legacy (or an earlier install) already owns the namespace slot.
import {
  createMetreFind,
  HL,
  HL_CUR,
  MAX,
  positions,
  type MetreFind,
  type MetreFindState,
  type MetreMatch,
} from "./metre-find.ts";

export interface PinkieMetreFindSurface {
  readonly HL: string;
  readonly HL_CUR: string;
  readonly MAX: number;
  positions(text: string, query: string): MetreMatch[];
  open(): boolean;
  close(): boolean;
  step(dir: number): boolean;
  refresh(): void;
  state(): MetreFindState;
}

export interface MetreFindBootHandle {
  readonly api: PinkieMetreFindSurface;
  readonly controller: MetreFind;
  dispose(): void;
}

export type MetreFindBootRoot = Record<string, unknown> & {
  document?: Document;
  requestAnimationFrame?: (callback: () => void) => number;
  Pinkie?: Record<string, unknown>;
};

export function installMetreFind(
  root: MetreFindBootRoot = globalThis as unknown as MetreFindBootRoot,
): MetreFindBootHandle | null {
  const doc = root.document;
  if (!doc) {
    return null;
  }

  const ns = (
    root.Pinkie && typeof root.Pinkie === "object" ? root.Pinkie : (root.Pinkie = {})
  ) as Record<string, unknown>;

  // Legacy `laolao-metre-find.js` or a previous install owns the surface.
  if (ns.metreFind !== undefined) {
    return null;
  }

  const raf = (cb: () => void): ReturnType<typeof setTimeout> =>
    root.requestAnimationFrame
      ? (root.requestAnimationFrame(cb) as unknown as ReturnType<typeof setTimeout>)
      : setTimeout(cb, 0);

  const controller = createMetreFind({ doc, win: root as unknown as Window, raf });
  controller.attach();

  const api: PinkieMetreFindSurface = Object.freeze({
    HL,
    HL_CUR,
    MAX,
    positions,
    open: () => controller.open(),
    close: () => controller.close(),
    step: (dir: number) => controller.step(dir),
    refresh: () => controller.refresh(),
    state: () => controller.state(),
  });
  ns.metreFind = api;

  return {
    api,
    controller,
    dispose() {
      controller.detach();
      if (ns.metreFind === api) {
        delete ns.metreFind;
      }
    },
  };
}
