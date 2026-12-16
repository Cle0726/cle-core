import { createStatusBar, type StatusBarDeps } from "./status-bar.ts";

type Host = { Pinkie?: { mountWorkbenchStatus?: unknown } };
type Context = Pick<
  StatusBarDeps,
  | "dom"
  | "getState"
  | "findTab"
  | "getEditor"
  | "isHeld"
  | "modeName"
  | "langName"
  | "absolutePath"
  | "actions"
  | "extraStatusItems"
>;

// Mount on demand: the workbench and Monaco can both load after boot.
export function mountWorkbenchStatus(root: HTMLElement, context: Context) {
  const view = root.ownerDocument.defaultView;
  if (!view) {
    return undefined;
  }
  const html = root.ownerDocument.documentElement;
  const bar = createStatusBar({
    ...context,
    getMarkers: () =>
      (
        view as Window & {
          monaco?: {
            editor?: { getModelMarkers?(filter: object): ReturnType<StatusBarDeps["getMarkers"]> };
          };
        }
      ).monaco?.editor?.getModelMarkers?.({}) ?? [],
    assistant: {
      isLive: () => html.hasAttribute("data-cle-live"),
      label: () => (html.getAttribute("data-laolao-mode") === "metre" ? "Metre" : "碧琪"),
    },
    timers: {
      requestAnimationFrame: (fn) => view.requestAnimationFrame(fn),
      cancelAnimationFrame: (id) => view.cancelAnimationFrame(id),
      setTimeout: (fn, delay) => view.setTimeout(fn, delay),
      clearTimeout: (id) => view.clearTimeout(id),
    },
  });
  bar.mount(root);
  return bar;
}

export function installWorkbenchStatus(host: Host = globalThis as unknown as Host) {
  if (!host.Pinkie && !Object.isExtensible(host)) {
    return;
  }
  const ns = (host.Pinkie ??= {});
  if (!ns.mountWorkbenchStatus && Object.isExtensible(ns)) {
    ns.mountWorkbenchStatus = mountWorkbenchStatus;
  }
}
