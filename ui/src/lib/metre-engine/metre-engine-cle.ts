/**
 * K6 metre-engine (2/3: engine stage) — the stage's last line:
 *
 *   [C.le. animation]  正在运行项目测试  12 秒
 *
 * the same three.js particle signature as Metre's own work-process title line
 * (user 11-22:「记得保留 C.le. 思考动画 three.js」). Native port of the C.le.
 * block and `paintLive` in super-pinkie `ui/injections/laolao-metre-engine.js`:
 * while the engine runs the glyph changes shape with each step; when it is
 * done it signs off, goes back to the static signature and gives the WebGL
 * context back. Stopped / failed: no sign-off, the stopped form for 2s, idle
 * for 1s, then the static signature — as laolao-cle-stage does.
 *
 * The boot supplies the shared native space factory and loads Three on demand;
 * the static signature is the native `outline`, same geometry and viewBox.
 */

import { outline } from "../cle-signature/signature-geometry.ts";
import type { CleSpaceFactoryOptions } from "../cle-signature/space.ts";
import {
  CLE_VERB,
  secondsBetween,
  spanText,
  stepOf,
  type StageSummary,
} from "./metre-engine-text.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Sign-off length, including the return to the signature (laolao-cle-stage). */
export const CLE_HOLD = 6900;

export type CleSpaceLike = { set(kind: string): void; dispose(): void };
export type CleSpaceFactory = (
  host: HTMLElement,
  options: CleSpaceFactoryOptions,
) => Promise<CleSpaceLike | null>;

export interface CleLineDeps {
  doc: Document;
  win: Window;
  /** Native factory; null when Three or WebGL cannot load. */
  createSpace: CleSpaceFactory;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface CleLine {
  /** Draws `.pk-eng-live` for this summary (hidden when there is nothing yet). */
  paint(line: HTMLElement | null, summary: StageSummary | null | undefined): void;
  /** Disposes the live glyph (stage unmount). */
  drop(): void;
}

export function createCleLine(deps: CleLineDeps): CleLine {
  const { doc, win } = deps;
  const root = doc.documentElement;
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const cle: {
    loading: symbol | null;
    space: CleSpaceLike | null;
    glyph: HTMLSpanElement | null;
    kind: string;
    finishing: unknown;
    paths: string[] | null;
    gl: boolean | null;
  } = {
    loading: null,
    space: null,
    glyph: null,
    kind: "",
    finishing: 0,
    paths: null,
    gl: null,
  };
  // 最近一次「进行中」的重画。实时签名是异步加载的：加载完照它补画一次，
  // 否则后面没有新事件时，这一行一直停在静态签名上不动。
  let repaint: (() => void) | null = null;
  const webglOK = () => {
    if (cle.gl == null) {
      try {
        const c = doc.createElement("canvas");
        cle.gl = Boolean(c.getContext("webgl2") || c.getContext("webgl"));
      } catch {
        cle.gl = false;
      }
    }
    return cle.gl;
  };
  // 「减少动效」不停思考动画（用户 12-29），和 stage-controller 一致。
  const canAnimate = () => !root.hasAttribute("data-pinkie-lite") && webglOK();

  function staticGlyph(): HTMLSpanElement {
    if (!cle.paths) {
      const host = doc.createElementNS(SVG_NS, "svg");
      host.style.cssText = "position:absolute;width:0;height:0;visibility:hidden";
      doc.body.append(host);
      try {
        cle.paths = outline(host);
      } catch {
        cle.paths = [];
      }
      host.remove();
    }
    const span = doc.createElement("span");
    span.className = "cle-glyph cle-glyph--static";
    if (cle.paths.length) {
      span.innerHTML =
        '<svg viewBox="0 0 200 96" aria-hidden="true" fill="currentColor">' +
        cle.paths.map((d) => `<path d="${d}"/>`).join("") +
        "</svg>";
    }
    return span;
  }

  function liveGlyph(): HTMLSpanElement | null {
    if (cle.glyph) {
      return cle.glyph;
    }
    if (!canAnimate()) {
      return null;
    }
    if (!cle.loading) {
      const pending = Symbol();
      cle.loading = pending;
      const glyph = doc.createElement("span");
      glyph.className = "cle-glyph cle-glyph--live";
      void Promise.resolve()
        .then(() =>
          deps.createSpace(glyph, {
            palette: "cle",
            count: 1100,
            size: 0.17,
            fitW: 10.2,
            fitH: 5.4,
            interactive: false,
            doc,
            win,
          }),
        )
        .then((space) => {
          if (cle.loading !== pending || !canAnimate()) {
            space?.dispose();
            return;
          }
          if (space) {
            cle.space = space;
            cle.glyph = glyph;
            repaint?.();
          }
        })
        .catch(() => {
          // The static signature stays visible if Three or WebGL fails.
        })
        .finally(() => {
          if (cle.loading === pending) {
            cle.loading = null;
          }
        });
    }
    return null;
  }

  function drop() {
    repaint = null;
    cle.loading = null;
    clearTimer(cle.finishing);
    cle.finishing = 0;
    try {
      cle.space?.dispose();
    } catch {
      // A context already lost has nothing left to give back.
    }
    cle.space = null;
    // Swap the static signature in place: a bare remove() would leave the line
    // without .cle-glyph and the next paint would call replaceWith on null.
    if (cle.glyph?.isConnected) {
      cle.glyph.replaceWith(staticGlyph());
    } else {
      cle.glyph?.remove();
    }
    cle.glyph = null;
    cle.kind = "";
  }

  function paint(line: HTMLElement | null, summary: StageSummary | null | undefined) {
    if (!line) {
      return;
    }
    const status = summary?.status;
    if (!summary || !summary.items.length) {
      line.hidden = true;
      drop();
      return;
    }
    line.hidden = false;
    const busy = status === "running" || status === "waiting";
    let kind: string;
    let text = "";
    let mono = false;
    let purpose = "";
    const slot = () => line.querySelector<HTMLElement>(".cle-glyph");
    repaint = busy
      ? () => {
          if (line.isConnected) {
            paint(line, summary);
          }
        }
      : null;
    if (busy) {
      clearTimer(cle.finishing);
      cle.finishing = 0;
      ({ kind, text = "", mono = false, purpose = "" } = stepOf(summary));
      // Commands and tool arguments are already available in the engine feed.
      if (purpose) text = "";
      const glyph = liveGlyph();
      if (glyph && cle.kind !== kind) {
        cle.space?.set(kind);
        cle.kind = kind;
      }
      const current = slot();
      if (glyph && current !== glyph) {
        current?.replaceWith(glyph);
      } else if (!glyph && !current?.classList.contains("cle-glyph--static")) {
        current?.replaceWith(staticGlyph());
      }
    } else {
      // A completed/stopped session cannot acquire a late WebGL space.
      cle.loading = null;
      kind = status === "failed" ? "fail" : status === "stopped" ? "stopped" : "done";
      if (cle.space && !cle.finishing) {
        const finish = () => {
          const current = line.querySelector(".cle-glyph");
          drop();
          current?.replaceWith(staticGlyph());
        };
        // The live space no longer shows the last running step. A new run
        // may start with that same step before the sign-off timer fires.
        cle.kind = "";
        cle.space.set(kind === "done" ? "done" : "stopped");
        cle.finishing =
          kind === "done"
            ? setTimer(finish, CLE_HOLD)
            : setTimer(() => {
                cle.space?.set("idle");
                cle.finishing = setTimer(finish, 1000);
              }, 2000);
      } else if (!cle.space && !line.querySelector(".cle-glyph--static")) {
        slot()?.replaceWith(staticGlyph());
      }
    }
    const secs = secondsBetween(summary.runStartedAt, busy ? null : summary.runCompletedAt, now());
    line.dataset.kind = kind;
    const verb = line.querySelector(".cle-status b");
    if (verb) {
      const label = purpose ? "正在" + purpose : CLE_VERB[kind] || CLE_VERB.think;
      if (verb.textContent !== label) verb.textContent = label;
      verb.parentElement?.toggleAttribute("data-intent", Boolean(purpose));
    }
    const em = line.querySelector<HTMLElement>(".cle-status em");
    if (em?.parentElement) {
      em.textContent = text;
      em.parentElement.hidden = !text;
      em.parentElement.toggleAttribute("data-mono", mono && Boolean(text));
    }
    const clock = line.querySelector(".cle-status i");
    if (clock) {
      clock.textContent = spanText(secs);
    }
  }

  return { paint, drop };
}
