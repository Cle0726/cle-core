import { TOOL_KIND_LABELS } from "./tool-stream-display.ts";

type ToolStreamBridge = Readonly<{
  KIND_CN: typeof TOOL_KIND_LABELS;
  refresh: () => void;
}>;

// Keep owner identity on the API object rather than in a module-local cache:
// a hot reload must not mistake the already-installed native owner for legacy.
const nativeOwner = Symbol.for("cle.tool-stream.native-owner");
const key = "__laolaoToolStream";

/** A reader may still use the legacy API. Only a real legacy writer owns DOM
 * decoration; the native bridge must never cause native rows to yield. */
export function hasLegacyToolStreamOwner(win: Window): boolean {
  const current = Reflect.get(win, key);
  return Boolean(
    current && (typeof current !== "object" || Reflect.get(current, nativeOwner) !== true),
  );
}

export function installToolStreamBridge(win: Window): void {
  if (Reflect.get(win, key) !== undefined) {
    return;
  }
  let pending = false;
  const bridge: ToolStreamBridge = {
    KIND_CN: Object.freeze({ ...TOOL_KIND_LABELS }),
    refresh() {
      if (pending || Reflect.get(win, key) !== bridge) {
        return;
      }
      pending = true;
      // Coalesce callers like the old schedule(), but let Lit own the rows
      // and disclosure. No scanning historical groups, polling, or clicks.
      win.setTimeout(() => {
        pending = false;
        if (Reflect.get(win, key) !== bridge) {
          return;
        }
        for (const pane of win.document.querySelectorAll<
          HTMLElement & { requestUpdate?: () => void }
        >("openclaw-chat-pane")) {
          pane.requestUpdate?.();
        }
      }, 80);
    },
  };
  Object.defineProperty(bridge, nativeOwner, { value: true });
  Object.freeze(bridge);
  try {
    Reflect.set(win, key, bridge);
  } catch {
    // An immutable compatibility slot remains owned by its host.
  }
}
