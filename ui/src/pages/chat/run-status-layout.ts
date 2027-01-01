import { leaseNativeRunDock, type NativeRunDockLease } from "../../lib/composer-extensions/dock.ts";

// Publish composer placement from one active native owner.
const nativeLeases = new WeakMap<HTMLElement, NativeRunDockLease>();

export function syncNativeRunStatusDock(section: HTMLElement) {
  const lease = nativeLeases.get(section);
  if (lease && !lease.sync()) {
    releaseNativeRunStatusDock(section);
  }
}

export function releaseNativeRunStatusDock(section: HTMLElement) {
  const lease = nativeLeases.get(section);
  if (lease) {
    nativeLeases.delete(section);
    lease.release();
  }
}
const SPACE = "--metre-run-space";
const SHOWN = "pk-run-on";
type ChatPane = HTMLElement & { active?: boolean };

export function createRunStatusPlacement(
  host: Window,
  activeVisible: () => object | undefined,
  ownsBridge: () => boolean,
) {
  const doc = host.document;
  const root = doc.documentElement;
  let frame: number | undefined;
  let previousSource: object | undefined;
  let previousEngine = false;
  let lastMeasure = 0;
  let previous: { space: string; priority: string; shown: boolean } | undefined;
  let writtenSpace = "";
  let writtenShown = false;
  let disposed = false;
  let nativeLease: NativeRunDockLease | null = null;

  function clearMetre() {
    if (previous && ownsBridge()) {
      if (root.style.getPropertyValue(SPACE) === writtenSpace) {
        if (previous.space) {
          root.style.setProperty(SPACE, previous.space, previous.priority);
        } else {
          root.style.removeProperty(SPACE);
        }
      }
      if (root.classList.contains(SHOWN) === writtenShown) {
        root.classList.toggle(SHOWN, previous.shown);
      }
    }
    previous = undefined;
    previousSource = undefined;
    lastMeasure = 0;
  }
  function clearNativeDock() {
    if (nativeLease) {
      if (nativeLeases.get(nativeLease.section) === nativeLease) {
        releaseNativeRunStatusDock(nativeLease.section);
      }
      nativeLease = null;
    }
  }

  function clear() {
    if (frame !== undefined) {
      host.cancelAnimationFrame(frame);
      frame = undefined;
    }
    clearMetre();
    clearNativeDock();
  }

  function measure() {
    frame = undefined;
    const source = activeVisible();
    if (disposed || !ownsBridge() || !source) {
      clear();
      return;
    }
    const pane = (
      Array.from(
        typeof doc.getElementsByTagName === "function"
          ? doc.getElementsByTagName("openclaw-chat-pane")
          : doc.querySelectorAll("openclaw-chat-pane"),
      ) as ChatPane[]
    ).find((candidate) => candidate.active === true);
    if (!pane) {
      clear();
      return;
    }
    if (root.dataset.laolaoMode !== "metre") {
      clearMetre();
      const section = pane.querySelector<HTMLElement>(
        ".agent-chat__composer-shell > .pinkie-run-native-container > .pinkie-run-native",
      );
      if (
        nativeLease &&
        (nativeLease.section !== section || nativeLeases.get(nativeLease.section) !== nativeLease)
      ) {
        clearNativeDock();
      }
      if (nativeLease) {
        if (!nativeLease.sync()) {
          clearNativeDock();
        }
      } else if (section) {
        nativeLease = leaseNativeRunDock(host, section);
        if (nativeLease) {
          nativeLeases.set(section, nativeLease);
        }
      }
      return;
    }
    clearNativeDock();
    const engine = root.dataset.pkEngine === "on";
    const anchor =
      (engine && (pane.querySelector(".pk-eng-input") ?? doc.querySelector(".pk-eng-input"))) ||
      pane.querySelector(".agent-chat__input") ||
      pane.querySelector(".agent-chat__composer-shell");
    const rect = anchor && anchor.getBoundingClientRect();
    if (!rect || !rect.width || !Number.isFinite(rect.top)) {
      clear();
      return;
    }
    const width =
      pane.querySelector(".pinkie-run-native-container")?.getBoundingClientRect().width ||
      rect.width;
    previous ??= {
      space: root.style.getPropertyValue(SPACE),
      priority: root.style.getPropertyPriority(SPACE),
      shown: root.classList.contains(SHOWN),
    };
    writtenSpace = `${Math.ceil(host.innerHeight - rect.top + 78)}px`;
    writtenShown = width >= 520;
    if (root.style.getPropertyValue(SPACE) !== writtenSpace) {
      root.style.setProperty(SPACE, writtenSpace);
    }
    root.classList.toggle(SHOWN, writtenShown);
    previousSource = source;
    previousEngine = engine;
    lastMeasure = Date.now();
  }
  function sync(force = false) {
    const source = activeVisible();
    if (disposed || !ownsBridge() || !source) {
      clear();
      return;
    }
    if (root.dataset.laolaoMode !== "metre") {
      clearMetre();
      // Run after Lit commits the active pane's bar; a pending frame is enough
      // for repeated view renders and session/resize signals.
      if (frame === undefined) {
        frame = host.requestAnimationFrame(measure);
      }
      return;
    }
    clearNativeDock();
    if (
      !force &&
      previousSource === source &&
      previousEngine === (root.dataset.pkEngine === "on") &&
      Date.now() - lastMeasure < 5000
    ) {
      return;
    }
    if (frame === undefined) {
      frame = host.requestAnimationFrame(measure);
    }
  }
  const refresh = () => sync(true);
  const onInput = (event: Event) => {
    if (
      event.target instanceof Element &&
      event.target.closest(".agent-chat__input, .pk-eng-input")
    ) {
      refresh();
    }
  };
  const onVisibility = () => {
    if (!doc.hidden) {
      refresh();
    }
  };
  host.addEventListener("resize", refresh);
  host.addEventListener("laolao:modechange", refresh);
  host.addEventListener("pinkie:motion-change", refresh);
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("visibilitychange", onVisibility);
  return {
    sync,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      clear();
      host.removeEventListener("resize", refresh);
      host.removeEventListener("laolao:modechange", refresh);
      host.removeEventListener("pinkie:motion-change", refresh);
      doc.removeEventListener("input", onInput, true);
      doc.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
