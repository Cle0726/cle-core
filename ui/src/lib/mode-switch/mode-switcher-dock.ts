import { resolveTargetSession, type ModeEntry } from "./mode-switcher-catalog.ts";

type UnknownRecord = Record<string, unknown>;
type Callable = (this: unknown, ...args: unknown[]) => unknown;

export interface DockBridge {
  postMessage: (payload: Record<string, unknown>) => void;
}

export interface ModeSwitcherDockController {
  openWorkspaceDock: (mode: ModeEntry) => Promise<void>;
  closeWorkspaceDock: () => void;
  syncDockExitButton: () => void;
  syncDockTrigger: (
    identity: Element,
    openDockMenu: (anchor: HTMLButtonElement) => void,
  ) => HTMLButtonElement | null;
  dispose: () => void;
}

const DOCK_EXIT_ID = "laolao-dock-exit";
const DOCK_TRIGGER_CLASS = "laolao-mode-dock-trigger";
const TOOLBAR_SELECTORS = [
  ".topnav-shell__actions",
  ".dashboard-header__actions",
  ".pk-workspace-header",
  "header.topbar",
] as const;
const DOCK_EXIT_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"></rect><path d="M13.5 4.5v15"></path><path d="m17.5 9-3 3 3 3"></path></svg><span class="laolao-dock-exit__label" role="tooltip">退出分屏</span>';
// A single framed split reads as "one window, two work areas" at this size,
// instead of looking like duplicated buttons in the sidebar header.
const DOCK_TRIGGER_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"></rect><path d="M12 4.5v15"></path><path d="M6.5 8h2"></path><path d="M15.5 8h2"></path></svg>';

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === "object" && value !== null;

const isCallable = (value: unknown): value is Callable => typeof value === "function";

const readPath = (root: unknown, keys: readonly string[]): unknown =>
  keys.reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), root);

// DockBridge is a native shell channel, not Window.postMessage, so there is
// no targetOrigin to pass. Route every send through here to keep that in one place.
const sendToShell = (bridge: DockBridge, payload: Record<string, unknown>): void => {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  bridge.postMessage(payload);
};

// Some Windows shells declare other handlers first in their bridge literal and
// silently drop the dock one. pywebview's own api object carries
// open_workspace_dock regardless, so accept it and adapt it to the same
// postMessage shape. Without this a working shell looks like it has no dock.
export function getDockBridge(win: Window & Record<string, unknown>): DockBridge | null {
  const native = readPath(win, ["webkit", "messageHandlers", "laolaoWorkspaceDock"]);
  if (isRecord(native) && isCallable(native["postMessage"])) {
    const post = native["postMessage"];
    return {
      postMessage: (payload) => {
        post.call(native, payload);
      },
    };
  }
  const api = readPath(win, ["pywebview", "api"]);
  if (isRecord(api) && isCallable(api["open_workspace_dock"])) {
    const openDock = api["open_workspace_dock"];
    const closeDock = api["close_workspace_dock"];
    return {
      postMessage: (payload) => {
        if (payload["action"] === "close") {
          if (isCallable(closeDock)) {
            void closeDock.call(api);
          }
          return;
        }
        if (payload["action"] === "open") {
          void openDock.call(api, { mode: payload["mode"], sessionKey: payload["sessionKey"] });
        }
      },
    };
  }
  return null;
}

export function hasWorkspaceDock(win: Window & Record<string, unknown>): boolean {
  return getDockBridge(win) !== null;
}

export function isDockedWorkspace(_win: Window, doc: Document): boolean {
  return doc.documentElement.getAttribute("data-laolao-workspace-dock") === "1";
}

export function hasPrimaryWorkspaceSplit(
  win: Window & Record<string, unknown>,
  doc: Document,
): boolean {
  return (
    hasWorkspaceDock(win) && doc.documentElement.getAttribute("data-laolao-workspace-split") === "1"
  );
}

export function createModeSwitcherDock(options: {
  win: Window & Record<string, unknown>;
  doc: Document;
  closeMenu: () => void;
  ensureModeUnlocked: (mode: ModeEntry) => Promise<boolean>;
}): ModeSwitcherDockController {
  const { win, doc, closeMenu, ensureModeUnlocked } = options;
  const listeners = new AbortController();
  const { signal } = listeners;
  let ownedExit: HTMLElement | null = null;
  let ownedTrigger: HTMLButtonElement | null = null;
  let currentOpenDockMenu: ((anchor: HTMLButtonElement) => void) | null = null;
  let disposed = false;

  // A dock is a clean second workspace, not a copy of a cached recent chat.
  const openWorkspaceDock = async (mode: ModeEntry): Promise<void> => {
    if (disposed || !hasWorkspaceDock(win) || isDockedWorkspace(win, doc)) {
      return;
    }
    if (!(await ensureModeUnlocked(mode)) || disposed) {
      return;
    }
    closeMenu();
    const sessionKey = (await resolveTargetSession(win, mode)) ?? mode.sessionKey;
    const bridge = getDockBridge(win);
    if (disposed || !bridge || isDockedWorkspace(win, doc)) {
      return;
    }
    const url = new URL(win.location.href);
    url.searchParams.set("laolao-dock", "1");
    url.searchParams.set("session", sessionKey);
    sendToShell(bridge, { action: "open", mode: mode.id, sessionKey, url: url.toString() });
  };

  // Either half may ask the shell to drop the companion: the shell's "close"
  // branch is source-agnostic, and the docked half hosts the exit button.
  const closeWorkspaceDock = (): void => {
    const bridge = getDockBridge(win);
    if (disposed || !bridge) {
      return;
    }
    closeMenu();
    sendToShell(bridge, { action: "close" });
  };

  const isVisible = (node: Element | null): node is Element =>
    node !== null &&
    !node.closest("[hidden]") &&
    node.getBoundingClientRect().height > 0 &&
    win.getComputedStyle(node).visibility !== "hidden";

  // Keep this control in existing chrome. A fixed body overlay covers text,
  // countdowns and selection targets in the companion workspace.
  const positionDockExit = (button: HTMLElement): void => {
    const rail =
      doc.documentElement.getAttribute("data-pinkie-study-desk") === "desk"
        ? doc.querySelector("#pinkie-study-desk .rail")
        : null;
    const toolbar = TOOLBAR_SELECTORS.map((selector) => doc.querySelector(selector)).find(
      (node) =>
        isVisible(node) ||
        (node !== null &&
          win.getComputedStyle(node).display !== "none" &&
          !node.closest("[hidden]") &&
          isVisible(node.closest("header.topbar, .pk-workspace-header"))),
    );
    const host = isVisible(rail) ? rail : (toolbar ?? null);
    if (!host) {
      button.remove();
      return;
    }
    const placement = host === rail ? "rail" : "toolbar";
    if (button.dataset["pinkiePlacement"] !== placement) {
      button.dataset["pinkiePlacement"] = placement;
    }
    if (button.parentElement !== host) {
      if (placement === "rail") {
        host.insertBefore(button, host.querySelector(".rail-nav"));
      } else {
        host.append(button);
      }
    }
    if (button.style.top) {
      button.style.removeProperty("top");
    }
  };

  // The sidebar dock picker collapses into an overlay once the halves get
  // narrow, so the docked half gets its own exit that never depends on it.
  const syncDockExitButton = (): void => {
    if (disposed) {
      return;
    }
    const existing = doc.getElementById(DOCK_EXIT_ID);
    if (!isDockedWorkspace(win, doc) || !hasWorkspaceDock(win)) {
      existing?.remove();
      if (existing === ownedExit) {
        ownedExit = null;
      }
      return;
    }
    if (existing) {
      positionDockExit(existing);
      return;
    }
    const button = doc.createElement("button");
    button.type = "button";
    button.id = DOCK_EXIT_ID;
    button.className = "laolao-dock-exit";
    button.setAttribute("aria-label", "退出分屏，收起右侧模式");
    button.innerHTML = DOCK_EXIT_ICON;
    button.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeWorkspaceDock();
      },
      { signal },
    );
    ownedExit = button;
    positionDockExit(button);
  };

  win.addEventListener("resize", syncDockExitButton, { signal });

  const syncDockTrigger = (
    identity: Element,
    openDockMenu: (anchor: HTMLButtonElement) => void,
  ): HTMLButtonElement | null => {
    if (disposed) {
      return null;
    }
    let trigger = doc.querySelector<HTMLButtonElement>(`.${DOCK_TRIGGER_CLASS}`);
    if (isDockedWorkspace(win, doc) || !hasWorkspaceDock(win)) {
      trigger?.remove();
      if (trigger === ownedTrigger) {
        ownedTrigger = null;
      }
      return null;
    }
    currentOpenDockMenu = openDockMenu;
    if (trigger && trigger.parentElement !== identity) {
      identity.append(trigger);
    }
    if (!trigger) {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = DOCK_TRIGGER_CLASS;
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      button.innerHTML = DOCK_TRIGGER_ICON;
      button.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          currentOpenDockMenu?.(button);
        },
        { signal },
      );
      identity.append(button);
      ownedTrigger = button;
      trigger = button;
    }
    trigger.setAttribute("aria-label", "分屏工作区：在右侧打开另一个模式");
    trigger.title = "分屏工作区";
    return trigger;
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    listeners.abort();
    currentOpenDockMenu = null;
    ownedExit?.remove();
    ownedExit = null;
    ownedTrigger?.remove();
    ownedTrigger = null;
  };

  return { openWorkspaceDock, closeWorkspaceDock, syncDockExitButton, syncDockTrigger, dispose };
}
