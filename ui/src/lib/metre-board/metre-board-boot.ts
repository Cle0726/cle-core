/**
 * K6 metre-board boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-board.js`, the Metre「总谱」console host.
 *
 * Publishes `window.__pinkieMetreBoard` with the injection's API shape, read by
 * `pages/chat/session-board-controller.ts` (SESSION_BOARD_METRE_HOST_KEY, fills the
 * 「全部会话」slot), metre-lock (`close()` on lock) and metre-board-data
 * (`fill` / `setStat` / `keepPlace` / `enableActions`).
 *
 * Dependencies are read lazily, like the injection:
 * - `window.Pinkie.domWatch.createObserver` (shared shell observer) at start;
 * - `window.__pinkieMetreBrand.mark({ title: '' })` when the panel is first built.
 *
 * Inert when a legacy injection already owns `__pinkieMetreBoard`. When this boot
 * runs first, the (deferred) injection sees the slot taken
 * (`if (window.__pinkieMetreBoard) return;`) and stays inert itself, so the two
 * never both draw. Styles still come from `laolao-metre-board.css` in this step;
 * they move to `styles/` in a follow-up (two forced-priority rules need rework).
 */
import { createMetreBoard, type MetreBoard, type MetreBoardDeps } from "./metre-board.ts";

export const METRE_BOARD_HOST_KEY = "__pinkieMetreBoard";
export const METRE_BRAND_KEY = "__pinkieMetreBrand";

type MetreBoardTarget = Record<string, unknown> & {
  document?: Document;
};

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Installs the native board host. Returns it, or null (no document / legacy owns it). */
export function installMetreBoard(
  target: MetreBoardTarget = globalThis as unknown as MetreBoardTarget,
): MetreBoard | null {
  const doc = target.document;
  if (!doc || target[METRE_BOARD_HOST_KEY]) {
    return null;
  }

  const createObserver: MetreBoardDeps["createObserver"] = (handler) => {
    const domWatch = asObject(asObject(target.Pinkie)?.domWatch);
    const create = domWatch?.createObserver;
    return typeof create === "function"
      ? (create.call(domWatch, handler) as ReturnType<
          NonNullable<MetreBoardDeps["createObserver"]>
        >)
      : undefined;
  };
  const brandMark: MetreBoardDeps["brandMark"] = () => {
    const brand = asObject(target[METRE_BRAND_KEY]);
    const mark = brand?.mark;
    if (typeof mark !== "function") {
      return undefined;
    }
    const out: unknown = mark.call(brand, { title: "" });
    return typeof out === "string" ? out : undefined;
  };

  const board = createMetreBoard({
    doc,
    win: target as unknown as Window,
    createObserver,
    brandMark,
  });
  target[METRE_BOARD_HOST_KEY] = board.api;
  const onReady = () => board.start();
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    board.start();
  }
  return {
    ...board,
    dispose: () => {
      doc.removeEventListener("DOMContentLoaded", onReady);
      board.dispose();
      if (target[METRE_BOARD_HOST_KEY] === board.api) {
        delete target[METRE_BOARD_HOST_KEY];
      }
    },
  };
}
