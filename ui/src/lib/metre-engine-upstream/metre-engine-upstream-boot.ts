/**
 * K6 metre-engine-upstream boot: installs the Metre engine menu's "whose
 * model" row (./upstream-menu.ts over the already-migrated
 * ./metre-engine-upstream.ts) in place of laolao-metre-engine-upstream.js.
 *
 * Publishes `Pinkie.metreEngineUpstream` with the injection's shape
 * (`modelLabel`) plus `dispose()`; the engine menu (laolao-metre-engine.js)
 * reads `modelLabel` from it on every paint, and dispatches the
 * `pk-eng-upstream` event this listens for on `document`.
 *
 * The injection has no guard: a `defer` script after the app module, it
 * assigns its own `Pinkie.metreEngineUpstream` and adds its own listener
 * unconditionally. So the property is a plain writable one it can overwrite,
 * and on every event this checks that `Pinkie.metreEngineUpstream` is still
 * its own bridge; once the injection replaced it, this yields and the menu
 * gets exactly one row. Inert when the property is already there at install.
 * No timers, no observers, no new `window.__*` global.
 */
import { modelLabel } from "./metre-engine-upstream.ts";
import { handleUpstreamEvent } from "./upstream-menu.ts";

/** Public shape of `Pinkie.metreEngineUpstream`. */
export type MetreEngineUpstreamBridge = Readonly<{
  modelLabel: typeof modelLabel;
  dispose: () => void;
}>;

type AnyRecord = Record<string, unknown>;

export function installMetreEngineUpstream(win: Window = window): MetreEngineUpstreamBridge | null {
  const target = win as unknown as AnyRecord;
  const existing = target.Pinkie;
  if (existing != null && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metreEngineUpstream")) {
    return null;
  }
  const doc = win.document;
  const pinkie = (existing as AnyRecord | undefined) ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  const onUpstream = (event: Event): void => {
    const current = (target.Pinkie as AnyRecord | undefined)?.metreEngineUpstream;
    if (current !== bridge) {
      return; // the legacy injection took over: it draws the row
    }
    handleUpstreamEvent(doc, event);
  };
  const bridge: MetreEngineUpstreamBridge = Object.freeze({
    modelLabel,
    dispose: () => {
      doc.removeEventListener("pk-eng-upstream", onUpstream);
      if (pinkie.metreEngineUpstream === bridge) {
        delete pinkie.metreEngineUpstream;
      }
    },
  });
  pinkie.metreEngineUpstream = bridge;
  doc.addEventListener("pk-eng-upstream", onUpstream);
  return bridge;
}
