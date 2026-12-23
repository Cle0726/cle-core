/**
 * K6 composer-tray boot: native replacement for super-pinkie
 * `ui/injections/laolao-composer-tray.js` (+ `.css`, now
 * `styles/composer-extensions.css`).
 *
 * Starts the 「工具箱」 controller from `tray.ts`: it prepends the tray button to
 * every `.agent-chat__input .agent-chat__composer-actions`, marks
 * `html[data-pinkie-tray="1"]` so the stylesheet folds default-state switches
 * into the menu, and re-mounts on the same 1s poll the injection used (the
 * native dom-watch timer, no MutationObserver). Keeps the existing tray
 * forwarding contract; inert while a legacy injection owns it.
 */
import { poll } from "../dom-watch/dom-watch.ts";
import { createComposerTrayController, type TrayController } from "./tray.ts";

type TrayTarget = Record<string, unknown> & { document?: Document };

export function installComposerTray(
  target: TrayTarget = globalThis as unknown as TrayTarget,
): TrayController | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, "__pinkieComposerTray")) {
    return null;
  }
  const controller = createComposerTrayController({
    document: doc,
    window: target as unknown as Window,
    pollDom: (callback, intervalMs) => {
      const handle = poll(callback, intervalMs);
      return () => handle.stop();
    },
  });
  // Retained side-by-side script synchronously checks forwards(node) before
  // awaiting its state update. The old tray also yields when this owner exists.
  const api = {
    mount: controller.mount,
    close: controller.close,
    rows: controller.rows,
    forwards: controller.forwards,
  };
  Reflect.set(target, "__pinkieComposerTray", api);
  return {
    ...controller,
    dispose: () => {
      controller.dispose();
      if (Reflect.get(target, "__pinkieComposerTray") === api) {
        Reflect.deleteProperty(target, "__pinkieComposerTray");
      }
    },
  };
}
