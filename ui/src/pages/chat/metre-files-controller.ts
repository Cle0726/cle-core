/**
 * N11 metre-files runtime controller.
 *
 * Feeds gateway events into the pure decisions of `lib/metre-files` and keeps
 * the workbench's public `held` map in sync: a file a write tool starts on is
 * held read-only until the turn's lifecycle ends/errors, the run view goes
 * inactive, the UI leaves Metre, or the session is switched.
 *
 * Dependency: the held map is NOT owned by this controller. It is read (never
 * created) from the workbench that is actually in use, i.e. the object
 * `window.__pinkieWorkbench` exposes (`held`, `rel`, `open`, `refresh`,
 * `state`). The native workbench has no holder of its own yet, so until that
 * object exposes `held` as a Map this controller is a no-op. This module adds
 * no `window.__*` global; the host injects a `getWorkbench` accessor.
 * Ported from super-pinkie `laolao-metre-files.js` (R5 ②).
 */

import {
  shouldReleaseOnLifecycle,
  shouldReleaseOnRunView,
  toolArgsOf,
  writeToolStartPath,
} from "../../lib/metre-files/index.ts";

export const METRE_FILES_HELD_REASON = "Metre 正在改这个文件，这一轮结束后可以编辑";

/** The subset of the workbench's public surface this controller touches. */
export type MetreFilesWorkbench = {
  held?: Map<string, string>;
  rel?: (path: string) => string;
  open?: (path: string, options?: { focus?: boolean; pinned?: boolean }) => unknown;
  refresh?: () => unknown;
  state?: { active?: string; visible?: boolean };
};

export type MetreFilesGatewayPayload = {
  sessionKey?: unknown;
  stream?: unknown;
  data?: unknown;
};

export type MetreFilesControllerOptions = {
  /** Returns the workbench in use (read-only access), or undefined if absent. */
  getWorkbench: () => MetreFilesWorkbench | undefined;
  /** True only while the UI is in Metre mode. */
  isMetre: () => boolean;
  /** The session this pane currently shows. */
  getSessionKey: () => string;
  /**
   * Re-checked before every new hold: true once the legacy injection runs on
   * this page, so the two never write the same held map. Defaults to false.
   */
  legacyPresent?: () => boolean;
};

export type MetreFilesControllerApi = {
  handleGatewayEvent: (eventName: string, payload: MetreFilesGatewayPayload | null) => void;
  handleRunView: (liveActive: boolean | undefined) => void;
  handleSessionSelected: () => void;
  /** `laolao:modechange`: release everything once the UI is no longer in Metre. */
  handleModeChange: () => void;
  releaseAll: () => void;
  /** Drops this controller's holds without redrawing or re-reading the workbench. */
  dispose: () => void;
};

/**
 * Read-only check: has the legacy `laolao-metre-files.js` injection run?
 * Its guard and its only published surface is `window.Pinkie.metreFiles`
 * (`Object.freeze({filesFor, paint, openChip})`). A `<script src>` node is not
 * evidence: a page (or a screenshot route) may keep the tag but serve nothing.
 */
export function isLegacyMetreFilesPresent(win: object | undefined): boolean {
  if (!win) {
    return false;
  }
  const ns: unknown = Reflect.get(win, "Pinkie");
  return typeof ns === "object" && ns !== null && Reflect.get(ns, "metreFiles") != null;
}

type ReadyDocument = Pick<Document, "readyState" | "addEventListener" | "removeEventListener">;
type LoadTarget = Pick<Window, "addEventListener" | "removeEventListener">;

/**
 * Runs `run` once the page's deferred scripts have executed. A module entry
 * runs while `readyState` is already "interactive" but before later `defer`
 * scripts (the legacy injections), so only "complete" starts immediately;
 * otherwise the first of DOMContentLoaded / load starts it, exactly once.
 * Returns a disposer that cancels a pending start.
 */
export function whenDeferredScriptsRan(
  doc: ReadyDocument,
  win: LoadTarget,
  run: () => void,
): () => void {
  let settled = false;
  const detach = () => {
    doc.removeEventListener("DOMContentLoaded", fire);
    win.removeEventListener("load", fire);
  };
  function fire(): void {
    if (settled) {
      return;
    }
    settled = true;
    detach();
    run();
  }
  if (doc.readyState === "complete") {
    fire();
    return () => {};
  }
  doc.addEventListener("DOMContentLoaded", fire, { once: true });
  win.addEventListener("load", fire, { once: true });
  return () => {
    settled = true;
    detach();
  };
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Calls a workbench method that may be async; swallows sync throws and rejections. */
function quietly(call: () => unknown): void {
  try {
    const result = call();
    if (result && typeof (result as PromiseLike<unknown>).then === "function") {
      (result as Promise<unknown>).catch(() => {});
    }
  } catch {
    // The workbench owns its own error reporting.
  }
}

export function createMetreFilesController(
  options: MetreFilesControllerOptions,
): MetreFilesControllerApi {
  // key (rel(path)) -> the workbench that was in use when it was held. Release
  // goes back to that workbench's map, even if a new workbench mounted since.
  const holding = new Map<string, MetreFilesWorkbench>();
  let disposed = false;

  // Redraw the active tab so lock / notice bar / read-only state follow `held`.
  // focus:false — the user may be typing in the composer mid-turn.
  function redraw(bench: MetreFilesWorkbench): void {
    const active = bench.state?.active;
    if (active && bench.state?.visible && bench.open) {
      quietly(() => bench.open?.(active, { focus: false }));
    }
  }

  /** Deletes our keys from the maps they were written to; returns the benches touched. */
  function dropHolds(): Set<MetreFilesWorkbench> {
    const touched = new Set<MetreFilesWorkbench>();
    for (const [key, bench] of holding) {
      // Only delete what is still our entry; never unlock someone else's hold.
      if (bench.held?.get(key) === METRE_FILES_HELD_REASON) {
        bench.held.delete(key);
      }
      touched.add(bench);
    }
    holding.clear();
    return touched;
  }

  function releaseAll(): void {
    if (holding.size === 0) {
      return;
    }
    const current = options.getWorkbench();
    for (const bench of dropHolds()) {
      // A workbench that was replaced mid-turn is gone; only redraw the live one.
      if (bench !== current) {
        continue;
      }
      redraw(bench);
      // Re-read from disk through the workbench's own mtime check.
      if (bench.refresh) {
        quietly(() => bench.refresh?.());
      }
    }
  }

  function handleGatewayEvent(eventName: string, payload: MetreFilesGatewayPayload | null): void {
    if (disposed || !payload || (eventName !== "agent" && eventName !== "session.tool")) {
      return;
    }
    const sessionKey = str(payload.sessionKey);
    if (sessionKey && sessionKey !== options.getSessionKey()) {
      return;
    }
    const stream = str(payload.stream);
    const data =
      payload.data && typeof payload.data === "object"
        ? (payload.data as Record<string, unknown>)
        : {};
    const phase = str(data.phase);
    // Releasing is never gated on the mode: the mode attribute may change
    // before the turn's end event arrives.
    if (shouldReleaseOnLifecycle(stream, phase)) {
      releaseAll();
      return;
    }
    if (!options.isMetre() || options.legacyPresent?.()) {
      return;
    }
    const toolName = str(data.name) || str(data.toolName);
    const path = writeToolStartPath(
      stream,
      phase,
      toolName,
      toolArgsOf({ arguments: data.args ?? data.arguments ?? data.input }),
    );
    const bench = options.getWorkbench();
    if (!path || !bench || !(bench.held instanceof Map)) {
      return;
    }
    const key = bench.rel ? bench.rel(path) : path;
    // Already ours, or held by the workbench / another source: do not take over.
    if (!key || holding.has(key) || bench.held.has(key)) {
      return;
    }
    holding.set(key, bench);
    bench.held.set(key, METRE_FILES_HELD_REASON);
    redraw(bench);
  }

  function handleRunView(liveActive: boolean | undefined): void {
    if (!disposed && shouldReleaseOnRunView(holding.size > 0, liveActive)) {
      releaseAll();
    }
  }

  return {
    handleGatewayEvent,
    handleRunView,
    handleModeChange: () => {
      if (!disposed && !options.isMetre()) {
        releaseAll();
      }
    },
    handleSessionSelected: () => {
      if (!disposed) {
        releaseAll();
      }
    },
    releaseAll,
    dispose: () => {
      // Teardown: unlock only, no redraw / disk re-read while the pane unmounts.
      dropHolds();
      disposed = true;
    },
  };
}

// A mounted chat pane consumes its own gateway stream. Until it mounts,
// the sidebar can already send workbench events through the window.
const connectedPanes = new WeakSet<Element>();
let sidebarController: MetreFilesControllerApi | undefined;
type ChatPane = HTMLElement & { state?: { sessionKey?: string } };
const activePane = (): ChatPane | null => {
  const list = document.getElementsByTagName("openclaw-chat-pane");
  if (!list.length) {
    return null;
  }
  for (const node of Array.from(list)) {
    const el = node as ChatPane & { active?: boolean };
    if (el.active === true || el.hasAttribute("active")) {
      return el;
    }
  }
  return list[0] as ChatPane;
};
let owner: Element | null = null;

export function connectMetreFilesPane(pane: Element) {
  const controller = installSidebarMetreFiles();
  connectedPanes.add(pane);
  if (activePane() === pane) {
    owner = pane;
  }
  return {
    handleGatewayEvent(event: string, payload: MetreFilesGatewayPayload | null) {
      if (document.documentElement.getAttribute("data-laolao-mode") !== "metre") {
        return;
      }
      if (activePane() !== pane || !connectedPanes.has(pane)) {
        return;
      }
      owner = pane;
      controller.handleGatewayEvent(event, payload);
    },
    dispose() {
      connectedPanes.delete(pane);
      if (owner === pane) {
        owner = null;
        controller.releaseAll();
      }
    },
  };
}

export function installSidebarMetreFiles(): MetreFilesControllerApi {
  if (sidebarController) {
    return sidebarController;
  }
  const controller = createMetreFilesController({
    getWorkbench: () => Reflect.get(window, "__pinkieWorkbench") as MetreFilesWorkbench | undefined,
    isMetre: () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
    getSessionKey: () =>
      activePane()?.state?.sessionKey || new URLSearchParams(location.search).get("session") || "",
    legacyPresent: () => isLegacyMetreFilesPresent(window),
  });
  sidebarController = controller;
  window.addEventListener("pinkie:gateway-event", (event) => {
    const current = activePane();
    if (current && connectedPanes.has(current)) {
      return;
    }
    const detail = (event as CustomEvent<{ event: string; payload: MetreFilesGatewayPayload }>)
      .detail;
    if (detail) {
      owner = current;
      controller.handleGatewayEvent(detail.event, detail.payload);
    }
  });
  window.addEventListener("pinkie:run-view", (event) =>
    controller.handleRunView(
      (event as CustomEvent<{ live?: { active?: boolean } }>).detail?.live?.active,
    ),
  );
  window.addEventListener("pinkie:session-selected", controller.handleSessionSelected);
  window.addEventListener("laolao:modechange", controller.handleModeChange);
  return controller;
}
