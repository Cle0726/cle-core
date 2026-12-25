import { modeIdForSessionKey, type ModeId } from "./mode-session.ts";
import {
  MODE_HANDOFF_KEY,
  MODE_STORAGE_KEY,
  SKIP_ENTRY_SPLASH_KEY,
  SKIP_ENTRY_SPLASH_PARAM,
  createModeCatalog,
  getModeById,
  isModeFxReduced,
  rememberModeSession,
  resolveActiveModeId,
  resolveAssetUrl,
  resolveCurrentSessionKey,
  resolveTargetSession,
  type ModeEntry,
} from "./mode-switcher-catalog.ts";
import { createModeSwitcherDock, hasWorkspaceDock } from "./mode-switcher-dock.ts";
import { createModeSwitcherMenu, shouldIgnoreModeMenuKey } from "./mode-switcher-menu.ts";
import { createModeSwitcherTransition } from "./mode-switcher-transition.ts";

export interface InstallModeSwitcherOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface PinkieModeSwitcherApi {
  activeMode: () => ModeId;
  switchMode: (modeId: ModeId, requestedKey?: string) => Promise<void>;
  render: () => void;
  closeMenu: () => void;
}

export interface ModeSwitcherBootHandle {
  publicApi: Readonly<PinkieModeSwitcherApi>;
  dispose: () => void;
}

interface DomWatchObserver {
  watch?: (target: Node, init: MutationObserverInit) => void;
  observe?: (target: Node, init: MutationObserverInit) => void;
  disconnect?: () => void;
}

interface DomWatch {
  createObserver?: (
    callback: (records: MutationRecord[]) => void,
  ) => DomWatchObserver | null | undefined;
}

interface SidebarBridge {
  toast?: (message: string) => void;
  navigateSession?: (sessionKey: string) => void;
}

interface PendingPortraitFx {
  from: string;
  to: ModeId;
  armed: boolean;
}

type TargetMode = ModeEntry & { sessionKey: string };

const WATCHED_ATTRIBUTES = [
  "src",
  "data-pk-wb-compact",
  "data-pinkie-study-desk",
  "data-laolao-workspace-split",
  "data-laolao-workspace-dock",
  "data-pinkie-platform",
];
const MOUNT_SELECTOR =
  ".laolao-mode-switcher, .laolao-mode-dock-trigger, .sidebar-brand__identity, .sidebar-brand, .pk-workspace-header__identity, .dashboard-header__breadcrumb-link, .topnav-shell__actions, #pinkie-study-desk, #pinkie-study-desk .rail, img.chat-avatar.assistant, .agent-chat__welcome, .laolao-classic-breadcrumb__mode";
const AVATAR_SELECTOR = [
  "img.chat-avatar.assistant",
  ".agent-chat__welcome > img",
  ".agent-chat__welcome img[alt='碧琪']",
  ".agent-chat__welcome img[alt='助手']",
].join(", ");
// super-pinkie still ships laolao-mode-switcher.js (regions.json "mode-switcher"). It has no
// guard: it mounts its own trigger and menu, so with this boot also running one click opens two
// menus. While its script tag is on the page it owns the switcher and this boot steps aside.
const LEGACY_SCRIPT_SELECTOR = 'script[src*="/laolao-mode-switcher.js"]';

export function installModeSwitcher(
  options: InstallModeSwitcherOptions = {},
): ModeSwitcherBootHandle | null {
  const win = options.win ?? (window as unknown as Window & Record<string, unknown>);
  const doc = options.doc ?? win.document;
  const root = doc.documentElement;
  const existing = win["Pinkie"];
  const hub: Record<string, unknown> =
    typeof existing === "object" && existing !== null ? (existing as Record<string, unknown>) : {};
  if (hub !== existing) {
    win["Pinkie"] = hub;
  }
  if (hub["modeSwitcher"]) {
    return null;
  }
  const hasLegacyScript = (): boolean =>
    Array.from(doc.querySelectorAll<HTMLScriptElement>(LEGACY_SCRIPT_SELECTOR)).some(
      (script) => script.type.toLowerCase() !== "application/x-pinkie-legacy",
    );
  // Respect a parsed legacy owner before it has published its global.
  if (hasLegacyScript()) {
    return null;
  }

  const modes = createModeCatalog((path) => resolveAssetUrl(win, path));
  const menu = createModeSwitcherMenu({ win, doc });
  const transition = createModeSwitcherTransition({ win, doc, closeMenu: () => menu.closeMenu() });
  const dock = createModeSwitcherDock({
    win,
    doc,
    closeMenu: () => menu.closeMenu(),
    ensureModeUnlocked: (m) => transition.ensureModeUnlocked(m),
  });

  const cleanups: Array<() => void> = [];
  const timers = new Set<number>();
  const frames = new Set<number>();
  const boundTriggers = new WeakSet<Element>();
  const boundList: HTMLButtonElement[] = [];
  let idleHandle: number | null = null;
  let disposed = false;
  let switching = false;
  let renderQueued = false;
  let dockSettling = false;
  let transitionTargetId: ModeId | null = null;
  let deferredModeChangeId: ModeId | null = null;
  let presentedModeId: string | null = null;
  let pendingPortraitFx: PendingPortraitFx | null = null;
  let trigger: HTMLButtonElement | null = null;
  let ownedTrigger: HTMLButtonElement | null = null;

  const listen = (
    target: EventTarget,
    type: string,
    handler: EventListener,
    opts?: AddEventListenerOptions,
  ) => {
    target.addEventListener(type, handler, opts);
    cleanups.push(() => target.removeEventListener(type, handler, opts));
  };
  const later = (fn: () => void, ms = 0) => {
    const id = win.setTimeout(() => {
      timers.delete(id);
      if (!disposed) {
        fn();
      }
    }, ms);
    timers.add(id);
  };
  const nextFrame = (fn: () => void) => {
    const id = win.requestAnimationFrame(() => {
      frames.delete(id);
      if (!disposed) {
        fn();
      }
    });
    frames.add(id);
  };
  let releaseFrameWait: (() => void) | null = null;
  const waitFrames = () =>
    new Promise<void>((resolve) => {
      releaseFrameWait = () => {
        releaseFrameWait = null;
        resolve();
      };
      nextFrame(() => nextFrame(() => releaseFrameWait?.()));
    });
  const emit = (type: string, detail: Record<string, unknown>) => {
    win.dispatchEvent(new CustomEvent(type, { detail }));
  };
  const sidebar = () => win["__laolaoSidebar"] as SidebarBridge | undefined;
  const activeMode = (): ModeId => resolveActiveModeId(win, doc);
  const modeById = (id: string | null | undefined): ModeEntry => getModeById(modes, id);
  const nextUrl = (sessionKey: string) => {
    const next = new URL(win.location.href);
    next.searchParams.set("session", sessionKey);
    next.searchParams.delete(SKIP_ENTRY_SPLASH_PARAM);
    next.searchParams.delete("draft");
    return next;
  };

  const syncModePresentation = (mode: ModeEntry) => {
    const defer = transitionTargetId === mode.id;
    const previous = presentedModeId ?? root.getAttribute("data-laolao-mode");
    if (previous !== mode.id) {
      // Hold the old portrait until the new chat is ready; the token is consumed once.
      if (previous && !isModeFxReduced(win)) {
        pendingPortraitFx = { from: previous, to: mode.id, armed: !switching };
      }
      if (defer) {
        deferredModeChangeId = mode.id;
      } else {
        root.setAttribute("data-laolao-mode", mode.id);
        root.removeAttribute("data-laolao-mode-pending");
        emit("laolao:modechange", { mode: mode.id });
      }
    }
    presentedModeId = mode.id;
    if (defer) {
      root.setAttribute("data-laolao-mode-pending", mode.id);
      return;
    }
    if (root.getAttribute("data-laolao-mode") !== mode.id) {
      root.setAttribute("data-laolao-mode", mode.id);
    }
    root.removeAttribute("data-laolao-mode-pending");
    if (deferredModeChangeId === mode.id) {
      deferredModeChangeId = null;
      emit("laolao:modechange", { mode: mode.id });
    }
    const setAttr = (el: Element, name: string, value: string) => {
      if (el.getAttribute(name) !== value) {
        el.setAttribute(name, value);
      }
    };
    doc.querySelectorAll(".dashboard-header__breadcrumb-link").forEach((el) => {
      setAttr(el, "data-laolao-mode-label", mode.label);
      setAttr(el, "aria-label", mode.label);
    });
    doc.querySelectorAll(AVATAR_SELECTOR).forEach((avatar) => {
      // Message avatars are 24-30 px and get the face crop; the welcome keeps the full scene.
      setAttr(
        avatar,
        "src",
        avatar.classList.contains("chat-avatar") ? mode.avatarSmall : mode.avatar,
      );
      setAttr(avatar, "data-laolao-mode-avatar", mode.id);
      setAttr(avatar, "alt", mode.alt || `碧琪·${mode.label}`);
    });
    menu.syncMinimalWelcome(mode);
    doc.querySelectorAll(".laolao-classic-breadcrumb__mode").forEach((label) => {
      if (label.textContent !== mode.label) {
        label.textContent = mode.label;
      }
    });
  };

  const flushPendingPortraitFx = (mode: ModeEntry) => {
    if (!pendingPortraitFx || pendingPortraitFx.to !== mode.id) {
      return;
    }
    // The router may have rebuilt the sidebar; render() reacquires the live trigger.
    pendingPortraitFx.armed = true;
    render();
  };

  const switchMode = async (
    mode: ModeEntry,
    sourceOption: HTMLElement | null = null,
    requestedKey = "",
  ) => {
    if (switching || disposed) {
      return;
    }
    const fromModeId = activeMode();
    if (mode.id === fromModeId) {
      menu.closeMenu();
      return;
    }
    switching = true;
    try {
      if (!(await transition.ensureModeUnlocked(mode)) || disposed) {
        return;
      }
      transitionTargetId = mode.id;
      const exactTarget = requestedKey ? await resolveTargetSession(win, mode, requestedKey) : null;
      if (disposed) {
        return;
      }
      if (requestedKey && !exactTarget) {
        sidebar()?.toast?.("这条会话已归档或不存在");
        (win["PinkieSessionList"] as { invalidate?: () => void } | undefined)?.invalidate?.();
        return;
      }
      // A dispatched conversation is a session link, not a mode tour: route it directly.
      if (exactTarget && fromModeId === "metre") {
        rememberModeSession(win, resolveCurrentSessionKey(win, doc));
        rememberModeSession(win, exactTarget);
        win.localStorage.setItem(MODE_STORAGE_KEY, mode.id);
        transitionTargetId = null;
        switching = false;
        menu.closeMenu();
        transition.navigateWithinApp(nextUrl(exactTarget));
        later(render);
        emit("pinkie:session-selected", { sessionKey: exactTarget });
        return;
      }
      emit("laolao:mode-transition-start", {
        mode: mode.id,
        fromSessionKey: resolveCurrentSessionKey(win, doc),
      });
      transition.launchSelectionBurst(sourceOption, mode);
      menu.closeMenu();
      rememberModeSession(win, resolveCurrentSessionKey(win, doc));
      // Resolve concurrently, but release the Metre sheet as soon as the cover is up.
      const targetSessionPromise = exactTarget
        ? Promise.resolve(exactTarget)
        : resolveTargetSession(win, mode);
      const ui = await transition.playModeTransition(mode, fromModeId);
      if (disposed || !ui) {
        return;
      }
      transition.releaseMetreExit();
      const targetSessionKey = await targetSessionPromise;
      if (disposed) {
        return;
      }
      if (!targetSessionKey) {
        throw new Error(`no target session for mode ${mode.id}`);
      }
      const targetMode: TargetMode = { ...mode, sessionKey: targetSessionKey };
      win.localStorage.setItem(MODE_STORAGE_KEY, mode.id);
      win.sessionStorage.removeItem(SKIP_ENTRY_SPLASH_KEY);
      win.sessionStorage.removeItem(MODE_HANDOFF_KEY);
      emit("laolao:mode-session-handoff", { mode: mode.id, sessionKey: targetSessionKey });
      transition.navigateWithinApp(nextUrl(targetSessionKey));
      rememberModeSession(win, targetSessionKey);
      root.setAttribute("data-laolao-mode-pending", mode.id);
      syncModePresentation(targetMode);
      await transition.finishModeTransition(targetMode, ui, {
        onBeforeReveal: () => {
          if (disposed) {
            return;
          }
          // Commit the destination mode while the cover still hides the old page.
          // Metre has no shared portrait artwork, so do not carry a Pinkie/Metre
          // portrait swap across this reveal. Pinkie-to-Pinkie swaps stay deferred.
          const involvesMetre = mode.id === "metre" || fromModeId === "metre";
          transitionTargetId = null;
          syncModePresentation(targetMode);
          if (involvesMetre) {
            pendingPortraitFx = null;
            render();
          }
        },
        onComplete: () => undefined,
      });
      if (disposed) {
        return;
      }
      if (!isModeFxReduced(win)) {
        await waitFrames();
      }
      if (disposed) {
        return;
      }
      transitionTargetId = null;
      syncModePresentation(targetMode);
      emit("laolao:mode-transition-finished", { mode: mode.id, sessionKey: targetSessionKey });
      emit("pinkie:session-selected", { sessionKey: targetSessionKey });
      render();
      flushPendingPortraitFx(targetMode);
    } catch (error) {
      if (!disposed) {
        console.error("[laolao-mode-switcher] mode switch failed", error);
      }
    } finally {
      switching = false;
      // A failed transition must never leave the presentation frozen.
      if (!disposed && transitionTargetId === mode.id) {
        transitionTargetId = null;
        doc.querySelector(".laolao-mode-transition")?.remove();
        transition.releaseMetreExit();
        render();
      }
    }
  };

  const onTriggerClick = (event: Event) => {
    const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : trigger;
    if (!anchor) {
      return;
    }
    if (menu.isMenuOpen()) {
      menu.closeMenu();
      return;
    }
    menu.openMenu(
      anchor,
      modes,
      activeMode(),
      (selected: ModeEntry, option?: HTMLElement | null) => {
        void switchMode(selected, option ?? null);
      },
      event instanceof MouseEvent && event.detail === 0,
    );
  };

  const openDockMenu = (anchor: HTMLElement) => {
    menu.openDockMenu(
      anchor,
      modes,
      activeMode(),
      root.hasAttribute("data-laolao-workspace-split"),
      (m: ModeEntry) => void dock.openWorkspaceDock(m),
      () => dock.closeWorkspaceDock(),
    );
  };

  const render = () => {
    if (disposed) {
      return;
    }
    const mode = modeById(activeMode());
    if (transitionTargetId) {
      if (mode.id === transitionTargetId) {
        root.setAttribute("data-laolao-mode-pending", mode.id);
      }
      return;
    }
    rememberModeSession(win, resolveCurrentSessionKey(win, doc));
    syncModePresentation(mode);
    // Before the sidebar lookup: the split exit must survive a hidden sidebar.
    dock.syncDockExitButton();
    const identity =
      (root.dataset["pkWbCompact"] === "1"
        ? doc.querySelector<HTMLElement>(".pk-workspace-header__identity")
        : null) ??
      doc.querySelector<HTMLElement>(".sidebar-brand__identity") ??
      doc.querySelector<HTMLElement>(".sidebar-brand");
    if (!identity) {
      return;
    }
    let button = doc.querySelector<HTMLButtonElement>(".laolao-mode-switcher");
    if (!button) {
      button = doc.createElement("button");
      button.type = "button";
      button.className = "laolao-mode-switcher";
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-expanded", "false");
      identity.append(button);
      ownedTrigger = button;
    }
    trigger = button;
    if (button.parentElement !== identity) {
      menu.closeMenu();
      identity.append(button);
    }
    // Lit may clone the sidebar; clones keep the DOM but never the listener.
    if (!boundTriggers.has(button)) {
      button.addEventListener("click", onTriggerClick);
      boundTriggers.add(button);
      boundList.push(button);
    }
    button.setAttribute("aria-label", `当前是${mode.label}，点这里切换模式`);
    const pending = pendingPortraitFx;
    const holdOldPortrait =
      pending !== null &&
      !pending.armed &&
      pending.to === mode.id &&
      button.dataset["mode"] === pending.from &&
      button.querySelector(".laolao-mode-button__portrait") !== null;
    if (!holdOldPortrait) {
      const swap = Boolean(pending?.armed && pending.to === mode.id);
      menu.renderModeButton(button, mode, {
        current: true,
        force: swap,
        animateSwap: swap,
        ...(swap && pending ? { outgoingMode: modeById(pending.from) } : {}),
      });
      if (swap) {
        pendingPortraitFx = null;
      }
    }
    dock.syncDockTrigger(identity, openDockMenu);
  };

  const queueRender = () => {
    if (renderQueued) {
      return;
    }
    renderQueued = true;
    nextFrame(() => {
      renderQueued = false;
      render();
    });
  };

  // A late native bridge announces itself by event or by stamping data-pinkie-platform.
  const onDockSettled = () => {
    if (!dockSettling || !hasWorkspaceDock(win)) {
      return;
    }
    dockSettling = false;
    render();
  };
  const watchForWorkspaceDock = () => {
    if (!hasWorkspaceDock(win)) {
      dockSettling = true;
    }
  };

  const domWatch = hub["domWatch"] as DomWatch | undefined;
  const observer = domWatch?.createObserver?.((records) => {
    if (dockSettling && records.some((r) => r.type === "attributes" && r.target === root)) {
      onDockSettled();
    }
    // Streaming text does not move the mode controls; only mount points and avatars do.
    const relevant = records.some((r) => {
      if (r.type === "attributes") {
        return (
          r.target === root ||
          (r.target instanceof Element &&
            r.target.matches("img.chat-avatar.assistant, .agent-chat__welcome img"))
        );
      }
      return [...r.addedNodes, ...r.removedNodes].some(
        (node) =>
          node instanceof Element &&
          (node.matches(MOUNT_SELECTOR) || node.querySelector(MOUNT_SELECTOR) !== null),
      );
    });
    if (relevant) {
      queueRender();
    }
  });
  if (observer) {
    (observer.watch ?? observer.observe)?.call(observer, root, {
      childList: true,
      attributes: true,
      attributeFilter: WATCHED_ATTRIBUTES,
    });
  }

  const schedulePreload = () =>
    later(() => {
      if (typeof win.requestIdleCallback === "function") {
        idleHandle = win.requestIdleCallback(
          () => {
            idleHandle = null;
            void transition.preloadTransitions(modes);
          },
          { timeout: 1200 },
        );
      } else {
        void transition.preloadTransitions(modes);
      }
    }, 120);

  listen(win, "laolao:splash-cleared", () => menu.syncMinimalWelcome(modeById(activeMode()), true));
  listen(win, "pinkie:open-session-in-mode", (event) => {
    const detail = (event as CustomEvent<{ sessionKey?: unknown } | null>).detail;
    const key = String(detail?.sessionKey ?? "");
    const modeId = modeIdForSessionKey(key);
    if (!modeId || key.includes(":subagent:") || switching) {
      return;
    }
    if (modeId === activeMode()) {
      sidebar()?.navigateSession?.(key);
      return;
    }
    void switchMode(modeById(modeId), null, key);
  });
  listen(win, "pinkie-native-bridge-ready", onDockSettled);
  listen(win, "popstate", render);
  listen(win, "load", schedulePreload, { once: true });
  listen(
    doc,
    "pointerdown",
    (event) => {
      if (!menu.isMenuOpen() || menu.containsTarget(event.target)) {
        return;
      }
      if (event.target instanceof Node && trigger?.contains(event.target)) {
        return;
      }
      menu.closeMenu();
    },
    { capture: true },
  );
  listen(doc, "keydown", (event) => {
    const key = event as KeyboardEvent;
    if (key.key === "Escape" && !shouldIgnoreModeMenuKey(key)) {
      menu.closeMenu({ restoreFocus: key.target === doc.activeElement });
    }
  });

  const publicApi: Readonly<PinkieModeSwitcherApi> = Object.freeze({
    activeMode,
    switchMode: (modeId: ModeId, requestedKey?: string) =>
      switchMode(modeById(modeId), null, requestedKey ?? ""),
    render,
    closeMenu: () => menu.closeMenu(),
  });
  hub["modeSwitcher"] = publicApi;

  if (doc.readyState === "loading") {
    // Decided at DOMContentLoaded, once the injected script tags have been parsed.
    listen(doc, "DOMContentLoaded", () => (hasLegacyScript() ? dispose() : render()), {
      once: true,
    });
  } else {
    render();
  }
  watchForWorkspaceDock();

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (
      transitionTargetId &&
      root.getAttribute("data-laolao-mode-pending") === transitionTargetId
    ) {
      root.removeAttribute("data-laolao-mode-pending");
    }
    transitionTargetId = null;
    releaseFrameWait?.();
    observer?.disconnect?.();
    timers.forEach((id) => win.clearTimeout(id));
    frames.forEach((id) => win.cancelAnimationFrame(id));
    timers.clear();
    frames.clear();
    if (idleHandle !== null && typeof win.cancelIdleCallback === "function") {
      win.cancelIdleCallback(idleHandle);
    }
    cleanups.splice(0).forEach((fn) => fn());
    boundList.splice(0).forEach((button) => button.removeEventListener("click", onTriggerClick));
    menu.dispose();
    dock.dispose();
    transition.dispose();
    if (ownedTrigger?.isConnected) {
      ownedTrigger.remove();
    }
    ownedTrigger = null;
    trigger = null;
    if (hub["modeSwitcher"] === publicApi) {
      delete hub["modeSwitcher"];
    }
  };

  return { publicApi, dispose };
}
