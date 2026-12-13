/**
 * Classic shell boot: wires breadcrumbs, sidebar navigation tweaks, the
 * fallback workspace rail and the footer menu into the live document.
 *
 * TypeScript port of the render/schedule loop from `laolao-classic-shell.js`.
 * DOM watching goes through `Pinkie.domWatch` and the public API is published
 * on `Pinkie.classicShell`; no new `window.__*` globals are introduced.
 */

import {
  createClassicShellFooter,
  type ClassicShellFooterController,
} from "./classic-shell-footer.ts";
import {
  computeBreadcrumbState,
  renderBreadcrumb,
  resolveActiveModeId,
  type ClassicShellModeId,
} from "./classic-shell.ts";

export interface InstallClassicShellOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface PinkieClassicShellApi {
  render: () => void;
  activeMode: () => ClassicShellModeId;
  closeFooterMenu: () => void;
}

export interface ClassicShellBootHandle {
  publicApi: Readonly<PinkieClassicShellApi>;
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

const SHELL_KEY = "classicShell";
// The old injected `laolao-classic-shell.js` never publishes `Pinkie.classicShell`, so its
// <script> tag is the only reliable sign that it owns the shell.
const LEGACY_SCRIPT_SELECTOR = 'script[src*="/laolao-classic-shell.js"]';
const LAUNCHER_SELECTOR =
  ":scope > #pinkie-party-entry, :scope > #pinkie-roundtable-entry, :scope > #pinkie-power-entry";
const MOUNT_SELECTOR =
  ".shell--chat, .chat-workbench, .sidebar-shell__footer, .sidebar-nav, .dashboard-header__breadcrumb, .agent-chat__input, .sidebar-footer-actions, .topbar-breadcrumbs, .chat-pane__header";
const RAIL_TOGGLE_LABEL = "折叠或展开左侧栏";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isFallbackRail = (node: Element): boolean =>
  node instanceof HTMLElement && node.dataset.laolaoFallbackRail === "1";

const startWatch = (
  obs: DomWatchObserver | null,
  target: Node,
  init: MutationObserverInit,
): void => {
  (obs?.watch ?? obs?.observe)?.call(obs, target, init);
};

/** True while the legacy `laolao-classic-shell.js` injection is on the page. */
export function hasLegacyClassicShellScript(doc: Pick<Document, "querySelector">): boolean {
  return Boolean(doc.querySelector(LEGACY_SCRIPT_SELECTOR));
}

export function installClassicShell(
  options: InstallClassicShellOptions = {},
): ClassicShellBootHandle | null {
  const win = options.win ?? (window as Window & Record<string, unknown>);
  const doc = options.doc ?? win.document;

  const existingPinkie = win["Pinkie"];
  const pinkie: Record<string, unknown> = isRecord(existingPinkie) ? existingPinkie : {};
  if (pinkie[SHELL_KEY] || hasLegacyClassicShellScript(doc)) {
    return null;
  }
  win["Pinkie"] = pinkie;
  doc.documentElement.dataset.laolaoClassicShell = "1";

  let storage: Storage | null = null;
  try {
    storage = win.localStorage ?? null;
  } catch {
    storage = null;
  }

  const domWatchValue = pinkie["domWatch"];
  const domWatch: DomWatch | null = isRecord(domWatchValue) ? (domWatchValue as DomWatch) : null;
  const footer: ClassicShellFooterController = createClassicShellFooter({ win, doc });
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let rafId: number | null = null;
  let mountObserver: DomWatchObserver | null = null;
  let railObserver: DomWatchObserver | null = null;
  let observedWorkbench: Element | null = null;
  let disposed = false;

  const activeMode = (): ClassicShellModeId =>
    resolveActiveModeId({
      documentElementModeAttr: doc.documentElement.getAttribute("data-laolao-mode"),
      locationSearch: win.location?.search ?? "",
      storage,
    });

  const closeFooterMenu = (): void => footer.closeFooterMenu();

  const ensureBreadcrumbs = (modeId: ClassicShellModeId): void => {
    const state = computeBreadcrumbState(modeId);
    doc.querySelectorAll(".chat-pane__header-leading, .topbar-breadcrumbs").forEach((host) => {
      renderBreadcrumb(host, state);
    });
    doc.querySelectorAll(".chat-pane__header").forEach((host) => {
      if (!host.querySelector(".chat-pane__header-leading")) {
        renderBreadcrumb(host, state);
      }
    });
  };

  const ensureNavigation = (): void => {
    const nav = doc.querySelector("aside.sidebar .sidebar-nav");
    if (!nav) {
      return;
    }
    const homeLabel = nav.querySelector(".nav-item--home .nav-item__text");
    if (homeLabel && homeLabel.textContent !== "概览") {
      homeLabel.textContent = "概览";
    }
    nav.querySelectorAll(":scope > .laolao-classic-more").forEach((node) => {
      if (!node.closest(".nav-section--more")) {
        node.remove();
      }
    });
    const more = nav.querySelector(":scope > .nav-section.nav-section--more > .nav-section__label");
    if (more) {
      more.classList.add("laolao-classic-more");
      more.setAttribute("type", "button");
    }
    const create = doc.querySelector(".sidebar-session-toolbar .sidebar-new-session");
    if (create && !create.querySelector(".laolao-classic-new-label")) {
      const label = doc.createElement("span");
      label.className = "laolao-classic-new-label";
      label.textContent = "新会话";
      create.append(label);
    }
  };

  const moveLaunchers = (from: Element, to: Element): void => {
    if (from === to) {
      return;
    }
    from.querySelectorAll(LAUNCHER_SELECTOR).forEach((entry) => to.append(entry));
  };

  const ensureRailToggle = (rail: Element): void => {
    if (rail.querySelector(".laolao-classic-rail__toggle")) {
      return;
    }
    const toggle = doc.createElement("button");
    toggle.type = "button";
    toggle.className = "laolao-classic-rail__toggle";
    toggle.title = RAIL_TOGGLE_LABEL;
    toggle.setAttribute("aria-label", RAIL_TOGGLE_LABEL);
    toggle.addEventListener("click", () => {
      doc
        .querySelector<HTMLElement>(
          'button[aria-label="折叠侧边栏"],button[aria-label="展开侧边栏"]',
        )
        ?.click();
    });
    rail.prepend(toggle);
  };

  const ensureRail = (): void => {
    const workbench = doc.querySelector(".chat-workbench");
    if (workbench !== observedWorkbench) {
      railObserver?.disconnect?.();
      observedWorkbench = workbench;
      railObserver = workbench ? (domWatch?.createObserver?.(() => schedule()) ?? null) : null;
      if (workbench) {
        startWatch(railObserver, workbench, { childList: true });
      }
    }
    if (!workbench) {
      return;
    }

    const rails = [...doc.querySelectorAll(".chat-workspace-rail")];
    const fallbacks = rails.filter(isFallbackRail);
    const nativeRail =
      rails.find((node) => !isFallbackRail(node) && node.parentElement === workbench) ??
      rails.find((node) => !isFallbackRail(node)) ??
      null;

    if (nativeRail) {
      fallbacks.forEach((fallback) => {
        moveLaunchers(fallback, nativeRail);
        fallback.remove();
      });
      return;
    }

    let fallback =
      fallbacks.find((node) => node.parentElement === workbench) ?? fallbacks[0] ?? null;
    if (!fallback) {
      const aside = doc.createElement("aside");
      aside.className = "chat-workspace-rail chat-workspace-rail--collapsed";
      aside.dataset.laolaoFallbackRail = "1";
      aside.setAttribute("aria-label", "会话工作区");
      workbench.append(aside);
      fallback = aside;
    } else if (fallback.parentElement !== workbench) {
      workbench.append(fallback);
    }
    const keep = fallback;
    fallbacks.forEach((other) => {
      if (other === keep) {
        return;
      }
      moveLaunchers(other, keep);
      other.remove();
    });
    ensureRailToggle(keep);
  };

  const render = (): void => {
    rafId = null;
    if (disposed) {
      return;
    }
    // The legacy injection can be added after install; yield before touching any chrome.
    if (hasLegacyClassicShellScript(doc)) {
      teardown();
      return;
    }
    const page = doc.querySelector("openclaw-app-shell .shell, .shell");
    const chat = doc.querySelector(".shell.shell--chat");
    if (!chat && page && /\bshell--(?:onboarding|booting)\b/.test(page.className)) {
      return;
    }
    doc.documentElement.dataset.laolaoClassicShell = "1";
    const modeId = activeMode();
    ensureBreadcrumbs(modeId);
    ensureNavigation();
    footer.ensureFooterBrand(modeId);
    footer.ensureFooterMenu(modeId);
    footer.ensureComposerBrand();
    ensureRail();
  };

  const schedule = (): void => {
    if (rafId !== null) {
      return;
    }
    rafId = win.requestAnimationFrame(render);
  };

  const later = (delay: number): void => {
    const id = setTimeout(() => {
      timers.delete(id);
      schedule();
    }, delay);
    timers.add(id);
  };

  // `schedule()` re-runs `render()`, which refreshes the composer brand too.
  const onModeChange = (): void => {
    schedule();
    later(250);
    later(900);
  };
  const onSessionSelected = (): void => {
    schedule();
    later(250);
  };
  const onResize = (): void => footer.positionFooterMenu();
  const onPointerDown = (event: Event): void => footer.handlePointerDown(event.target);
  const onKeyDown = (event: Event): void => {
    if ((event as KeyboardEvent).key === "Escape") {
      closeFooterMenu();
    }
  };

  const winListeners: Array<[string, (event: Event) => void]> = [
    ["popstate", schedule],
    ["laolao:modechange", onModeChange],
    ["resize", onResize],
    ["pinkie:session-selected", onSessionSelected],
    ["pinkie:sidebar-gateway-ready", schedule],
  ];
  winListeners.forEach(([type, handler]) => win.addEventListener(type, handler));
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKeyDown);
  const waitForDom = doc.readyState === "loading";
  if (waitForDom) {
    doc.addEventListener("DOMContentLoaded", schedule, { once: true });
  }

  mountObserver =
    domWatch?.createObserver?.((records) => {
      const relevant = records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            node instanceof Element &&
            (node.matches(MOUNT_SELECTOR) ||
              node.querySelector(MOUNT_SELECTOR) !== null ||
              // Controls may mount after their footer bar (for example on Settings).
              (record.target instanceof Element &&
                record.target.matches(".sidebar-footer-actions, .sidebar-footer-bar"))),
        ),
      );
      if (relevant) {
        schedule();
      }
    }) ?? null;
  startWatch(mountObserver, doc.documentElement, { childList: true, subtree: true });

  schedule();

  const publicApi: Readonly<PinkieClassicShellApi> = Object.freeze({
    render,
    activeMode,
    closeFooterMenu,
  });
  pinkie[SHELL_KEY] = publicApi;

  // Shared by dispose() and the legacy yield in render(); the yield keeps the
  // data-laolao-classic-shell flag because the legacy shell sets and relies on it too.
  const teardown = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    mountObserver?.disconnect?.();
    railObserver?.disconnect?.();
    mountObserver = null;
    railObserver = null;
    observedWorkbench = null;
    if (rafId !== null) {
      win.cancelAnimationFrame(rafId);
    }
    rafId = null;
    timers.forEach((id) => clearTimeout(id));
    timers.clear();
    winListeners.forEach(([type, handler]) => win.removeEventListener(type, handler));
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("keydown", onKeyDown);
    if (waitForDom) {
      doc.removeEventListener("DOMContentLoaded", schedule);
    }
    footer.dispose();
    if (pinkie[SHELL_KEY] === publicApi) {
      delete pinkie[SHELL_KEY];
    }
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    teardown();
    delete doc.documentElement.dataset.laolaoClassicShell;
  };

  return { publicApi, dispose };
}
