/**
 * K6 metre-engine-upstream boot: native replacement for super-pinkie's
 * `ui/injections/laolao-metre-engine-upstream.js` -- the "whose model is this"
 * row at the bottom of the Metre engine menu's model submenu.
 *
 * The engine menu itself is still painted by `laolao-metre-engine.js`. After
 * it fills a model list it dispatches a bubbling `pk-eng-upstream` event on
 * the menu body, carrying the engine row, the whole engine list and `go(id)`
 * (open that row's model list). This boot listens on the document and appends
 * one row, using the pure decision in `metre-engine-upstream.ts`:
 * - a switchable engine: 「改用本机网关」, going straight to that row;
 * - the gateway row itself: 「改回我自己的账号」;
 * - a non-switchable engine with a reason: the same row, dimmed
 *   (aria-disabled, still a button), with the supplied explanatory reason;
 * - no switch target and no reason: nothing (never guess).
 *
 * It also keeps the legacy `window.Pinkie.metreEngineUpstream.modelLabel`
 * reading bridge alive, which `laolao-metre-engine.js` still calls to
 * beautify model slugs in the chip and the menu. No new global name.
 *
 * Inert when the legacy injection is loaded: the decision waits until every
 * deferred script has run -- DOMContentLoaded or window load, whichever comes
 * first, and right away only when `readyState` is "complete". The entry module
 * is itself deferred, so it runs while the document is already "interactive"
 * but before the legacy defer injections later in the head; by the time we
 * decide, the legacy one has claimed `Pinkie.metreEngineUpstream` and the row
 * is never drawn twice. No observers, no timers.
 *
 * Source: ui/injections/laolao-metre-engine-upstream.js
 */
import {
  decideUpstreamAction,
  esc,
  modelLabel,
  type UpstreamRow,
} from "./metre-engine-upstream.ts";

/** Event the engine menu dispatches after drawing a model list. */
export const UPSTREAM_EVENT = "pk-eng-upstream";

const LABEL = "本机网关";
const BRIDGE_KEY = "metreEngineUpstream";

export type MetreEngineUpstreamBridge = Readonly<{ modelLabel: typeof modelLabel }>;

const BRIDGE: MetreEngineUpstreamBridge = Object.freeze({ modelLabel });

type UpstreamDetail = {
  row?: UpstreamRow | null;
  rows?: readonly UpstreamRow[] | null;
  go?: unknown;
};

/** The globals this boot touches; `window` in production, a stub in tests. */
export interface MetreEngineUpstreamTarget {
  document: Document;
  [key: string]: unknown;
}

export interface MetreEngineUpstreamBoot {
  dispose(): void;
}

/** One menu row, identical to the injection's markup (classes, role, note). */
export function buildUpstreamItem(
  doc: Document,
  name: string,
  note: string,
  off = false,
): HTMLButtonElement {
  const node = doc.createElement("button");
  node.type = "button";
  node.className =
    "pk-eng-menu__item pk-eng-menu__item--upstream" + (off ? " pk-eng-menu__item--dim" : "");
  node.setAttribute("role", "menuitem");
  const noteHtml = note
    ? `<span class="pk-eng-menu__note">${esc(note).replace(/(?:API )?密钥/g, '<span style="white-space:nowrap">$&</span>')}</span>`
    : "";
  node.innerHTML = `<span class="pk-eng-menu__name">${esc(name)}</span>${noteHtml}`;
  if (off) {
    // Still a button: WebKit's Option+Tab stops on the dimmed row (#127).
    node.setAttribute("aria-disabled", "true");
    node.tabIndex = -1;
  }
  return node;
}

/** Handles one `pk-eng-upstream` event: appends at most one row to the menu body. */
export function handleUpstreamEvent(event: Event): void {
  const detail = ((event as CustomEvent<UpstreamDetail>).detail || {}) as UpstreamDetail;
  const { row, go } = detail;
  const rows = detail.rows || [];
  const menu = event.target as Element | null;
  if (!row || typeof go !== "function" || !menu || (menu as Node).nodeType !== 1) {
    return;
  }
  const open = go as (id: string) => void;
  const doc = menu.ownerDocument;
  const action = decideUpstreamAction(row, rows);
  if (action.kind === "back-to-own") {
    const back = buildUpstreamItem(doc, "改回我自己的账号", "");
    back.addEventListener("click", () => open(action.targetId));
    menu.append(back);
    return;
  }
  if (action.kind === "switch") {
    const next = buildUpstreamItem(
      doc,
      `改用${LABEL}`,
      action.targetReady ? "" : `${LABEL}那一行还没准备好`,
    );
    next.addEventListener("click", () => open(action.targetId));
    menu.append(next);
    return;
  }
  if (action.kind === "disabled") {
    menu.append(buildUpstreamItem(doc, `改用${LABEL}`, `用不了：${action.why}`, true));
  }
}

function claimPinkie(target: MetreEngineUpstreamTarget): Record<string, unknown> | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, BRIDGE_KEY)) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  return pinkie;
}

/**
 * Installs immediately. Returns null when something else (the legacy
 * injection) already owns `Pinkie.metreEngineUpstream`.
 */
export function startMetreEngineUpstream(
  target: MetreEngineUpstreamTarget,
): MetreEngineUpstreamBoot | null {
  const pinkie = claimPinkie(target);
  if (!pinkie) {
    return null;
  }
  // No-op setter: a stray late `Pinkie.metreEngineUpstream = ...` stays silent
  // instead of throwing in strict mode (same reasoning as model-name-util-boot).
  Object.defineProperty(pinkie, BRIDGE_KEY, {
    get: () => BRIDGE,
    set: () => {},
    enumerable: true,
    configurable: true,
  });
  const doc = target.document;
  doc.addEventListener(UPSTREAM_EVENT, handleUpstreamEvent);
  return {
    dispose() {
      doc.removeEventListener(UPSTREAM_EVENT, handleUpstreamEvent);
      delete pinkie[BRIDGE_KEY];
    },
  };
}

/**
 * Runs `run` once every deferred script has run. Only "complete" is safe to act
 * on immediately: "interactive" is exactly when the deferred entry module runs,
 * ahead of the legacy defer injections. Otherwise the first of DOMContentLoaded
 * / window load wins, exactly once. Returns a canceller.
 */
function whenDeferredScriptsRan(doc: Document, run: () => void): () => void {
  if (doc.readyState === "complete") {
    run();
    return () => {};
  }
  const win = doc.defaultView;
  let settled = false;
  const detach = () => {
    doc.removeEventListener("DOMContentLoaded", onReady);
    win?.removeEventListener("load", onReady);
  };
  const onReady = () => {
    if (settled) {
      return;
    }
    settled = true;
    detach();
    run();
  };
  doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  win?.addEventListener("load", onReady, { once: true });
  return () => {
    settled = true;
    detach();
  };
}

/**
 * Production entry: decides once every deferred script has run (see
 * `whenDeferredScriptsRan`), so a legacy injection always wins. Returns a
 * stopper that cancels a pending start or disposes a started boot.
 */
export function installMetreEngineUpstream(
  target: MetreEngineUpstreamTarget = globalThis as unknown as MetreEngineUpstreamTarget,
): () => void {
  const doc = target.document;
  if (!doc) {
    return () => {};
  }
  let boot: MetreEngineUpstreamBoot | null = null;
  const cancel = whenDeferredScriptsRan(doc, () => {
    boot = startMetreEngineUpstream(target);
  });
  return () => {
    cancel();
    boot?.dispose();
    boot = null;
  };
}
