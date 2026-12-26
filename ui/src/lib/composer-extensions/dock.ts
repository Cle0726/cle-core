/* Both fixed widgets share the same reserved slot in the native composer.
 * Keep the native queue and New messages button in normal flow. Never move
 * those DOM nodes: Lit still owns their children and event bindings. */

export const GAP = 6;

export type DockSlotKind = "run" | "work";

export interface LayoutMetrics {
  dot?: boolean;
  height: number;
  extra?: number;
}

export interface LayoutResult {
  runWidth: number;
  workWidth: number;
  workOffset: number;
  reserve: number;
}

export function layout(
  width: number,
  run?: LayoutMetrics | null,
  work?: LayoutMetrics | null,
): LayoutResult {
  const both = Boolean(run && work);
  const inline = both && !run!.extra && !work!.extra && (run!.dot ? width >= 180 : width >= 580);
  const workWidth = work
    ? Math.min(340, inline ? (run!.dot ? width - 34 - GAP : width * 0.41) : width)
    : 0;
  const runWidth = run
    ? run.dot
      ? Math.min(34, width)
      : inline
        ? width - workWidth - GAP
        : width
    : 0;
  const runHeight = run ? run.height + (run.extra ? GAP + run.extra : 0) : 0;
  const workHeight = work ? work.height + (work.extra ? GAP + work.extra : 0) : 0;
  const workOffset = both && !inline ? runHeight + GAP : 0;
  const reserve = Math.max(runHeight, workOffset + workHeight);
  return { runWidth, workWidth, workOffset, reserve: reserve ? reserve + 2 * GAP : 0 };
}

export interface ComposerDockHandle {
  track(kind: DockSlotKind, el: HTMLElement | null, immediate?: boolean): void;
  schedule(): void;
  releaseRun(expected: HTMLElement, updateLayout: boolean): void;
  canClaimRun(section: HTMLElement): boolean;
  dispose(): void;
}

function position(el: HTMLElement, key: string, value: string): void {
  if (el.style.getPropertyValue(key) !== value) {
    el.style.setProperty(key, value);
  }
}

function clear(el?: HTMLElement | null): void {
  if (!el) {
    return;
  }
  el.removeAttribute("data-pinkie-composer-dock");
  el.style.removeProperty("--pinkie-composer-dock-space");
}

function shown(el: HTMLElement | null): boolean {
  return Boolean(el?.isConnected && !el.hidden && el.getClientRects().length > 0);
}

const DOCK_KEY = "__pinkieComposerDock";
type DockWindow = Window & { [DOCK_KEY]?: unknown };
type MountedDock = {
  dock: ComposerDockHandle;
  bindingPending: boolean;
  owner?: unknown;
  section?: HTMLElement;
};
const mountedDocks = new WeakMap<Window, MountedDock>();
const endNarrowDisclosures = new WeakMap<HTMLElement, () => void>();

export function watchNativeRunWiden(section: HTMLElement, close: () => void): () => void {
  endNarrowDisclosures.set(section, close);
  return () => {
    if (endNarrowDisclosures.get(section) === close) {
      endNarrowDisclosures.delete(section);
    }
  };
}

// A native run bar is an in-flow composer row, not the fixed legacy widget.
// Restrict the shared single-slot dock to one visible composer and its active pane.
function nativeFlow(run: HTMLElement | null) {
  const wrapper = run?.parentElement;
  const shell = wrapper?.parentElement;
  const input = shell?.querySelector<HTMLElement>(":scope > .agent-chat__input");
  if (
    !run?.classList.contains("pinkie-run-native") ||
    !wrapper?.classList.contains("pinkie-run-native-container") ||
    !shell?.classList.contains("agent-chat__composer-shell") ||
    !input ||
    !shown(run) ||
    !shown(wrapper) ||
    !shown(input)
  ) {
    return null;
  }
  const pane = shell.closest<HTMLElement & { active?: boolean }>("openclaw-chat-pane");
  if (pane && pane.active !== true) {
    return null;
  }
  const visibleInputs = [
    ...run.ownerDocument.querySelectorAll<HTMLElement>(
      ".agent-chat__composer-shell > .agent-chat__input",
    ),
  ].filter(shown);
  return visibleInputs.length === 1 && visibleInputs[0] === input
    ? { wrapper, shell, input }
    : null;
}

export type NativeRunDockLease = {
  section: HTMLElement;
  sync: () => boolean;
  release: () => void;
};

/** Internal lease on the actually mounted native controller. The public
 * compatibility API remains {track,schedule}; a foreign dock is never called.
 */
export function leaseNativeRunDock(host: Window, section: HTMLElement): NativeRunDockLease | null {
  const mounted = mountedDocks.get(host);
  const current = () =>
    mounted !== undefined &&
    mountedDocks.get(host) === mounted &&
    mounted.owner !== undefined &&
    (host as DockWindow)[DOCK_KEY] === mounted.owner;
  if (!current() || !mounted || !nativeFlow(section) || !mounted.dock.canClaimRun(section)) {
    return null;
  }
  mounted.section = section;
  const lease: NativeRunDockLease = {
    section,
    sync() {
      if (
        !current() ||
        mounted.section !== section ||
        !nativeFlow(section) ||
        !mounted.dock.canClaimRun(section)
      ) {
        return false;
      }
      mounted.dock.track("run", section, true);
      return true;
    },
    release() {
      if (mounted.section === section) {
        mounted.section = undefined;
        mounted.dock.releaseRun(section, current());
      }
    },
  };
  lease.sync();
  return lease;
}

type NativePresentation = {
  section: HTMLElement;
  layoutBefore: string | null;
  layoutWritten: string;
  styles: Map<string, { before: string; priority: string; written: string }>;
};

/** Creates a composer dock controller. Call `track()` as the run/work
 * widgets mount or change, and `dispose()` when the composer unmounts. */
export function createComposerDock(): ComposerDockHandle {
  const slot: Record<DockSlotKind, HTMLElement | null> = { run: null, work: null };
  const details: Record<DockSlotKind, Element[]> = { run: [], work: [] };
  const signature: Record<DockSlotKind, string | null> = { run: "", work: "" };
  let shell: HTMLElement | null = null;
  let input: HTMLElement | null = null;
  let frame = 0;
  let nativePresentation: NativePresentation | undefined;

  function restoreNativeStyle(owner: NativePresentation, name: string) {
    const value = owner.styles.get(name);
    if (value && owner.section.style.getPropertyValue(name) === value.written) {
      if (value.before) {
        owner.section.style.setProperty(name, value.before, value.priority);
      } else {
        owner.section.style.removeProperty(name);
      }
    }
    owner.styles.delete(name);
  }

  function restoreNativePresentation() {
    const owner = nativePresentation;
    if (!owner) {
      return;
    }
    if (owner.section.getAttribute("data-layout") === owner.layoutWritten) {
      if (owner.layoutBefore === null) {
        owner.section.removeAttribute("data-layout");
      } else {
        owner.section.setAttribute("data-layout", owner.layoutBefore);
      }
    }
    for (const name of owner.styles.keys()) {
      restoreNativeStyle(owner, name);
    }
    nativePresentation = undefined;
  }

  function ownNativeStyle(owner: NativePresentation, name: string, value: string) {
    const saved = owner.styles.get(name) ?? {
      before: owner.section.style.getPropertyValue(name),
      priority: owner.section.style.getPropertyPriority(name),
      written: value,
    };
    saved.written = value;
    owner.styles.set(name, saved);
    position(owner.section, name, value);
  }

  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(() => schedule()) : null;

  function schedule(): void {
    if (!frame) {
      frame = requestAnimationFrame(draw);
    }
  }

  function draw(): void {
    frame = 0;
    const mount = mountedDocks.get(window);
    if (
      mount?.dock === controller &&
      !mount.bindingPending &&
      (mount.owner === undefined || (window as DockWindow)[DOCK_KEY] !== mount.owner)
    ) {
      restoreNativePresentation();
      return;
    }
    if (document.documentElement.getAttribute("data-laolao-mode") === "metre") {
      restoreNativePresentation();
      clear(shell);
      return;
    }
    const trackedRun = shown(slot.run) ? slot.run : null;
    const isNative = trackedRun?.classList.contains("pinkie-run-native") === true;
    const flow = isNative ? nativeFlow(trackedRun) : null;
    const run = isNative && !flow ? null : trackedRun;
    if (nativePresentation && (!flow || nativePresentation.section !== run)) {
      restoreNativePresentation();
    }
    const next =
      flow?.input ?? (document.querySelector(".agent-chat__input") as HTMLElement | null);
    if (input !== next) {
      if (input) {
        resize?.unobserve(input);
      }
      clear(shell);
      input = next;
      shell = next?.closest(".agent-chat__composer-shell") as HTMLElement | null;
      if (input) {
        resize?.observe(input);
      }
    }
    const work = shown(slot.work) ? slot.work : null;
    if (!shell || !shown(input) || (!run && !work)) {
      clear(shell);
      return;
    }
    const rect = input!.getBoundingClientRect();
    const left = Math.max(GAP, rect.left);
    const width = Math.floor(Math.min(window.innerWidth - GAP, rect.right) - left);
    if (width < 34) {
      clear(shell);
      return;
    }
    if (!shell.hasAttribute("data-pinkie-composer-dock")) {
      shell.setAttribute("data-pinkie-composer-dock", "");
    }
    // Use full measured container width, not the dot display: retained
    // CSS also reads data-layout and would otherwise lock dot mode on resize.
    const dot = flow
      ? flow.wrapper.getBoundingClientRect().width < 520
      : run?.dataset.layout === "dot";
    const dotBody = (
      run?.classList.contains("is-open") && (!flow || dot)
        ? run.querySelector(".pk-run__body")
        : null
    ) as HTMLElement | null;
    if (flow && run) {
      const nextLayout = dot ? "dot" : "bar";
      const widened = nativePresentation?.layoutWritten === "dot" && nextLayout === "bar";
      nativePresentation ??= {
        section: run,
        layoutBefore: run.getAttribute("data-layout"),
        layoutWritten: nextLayout,
        styles: new Map(),
      };
      nativePresentation.layoutWritten = nextLayout;
      if (run.dataset.layout !== nextLayout) {
        run.dataset.layout = nextLayout;
      }
      if (widened) {
        endNarrowDisclosures.get(run)?.();
      }
      ownNativeStyle(nativePresentation, "--pinkie-composer-dock-width", `${width}px`);
    } else if (run) {
      position(run, "--pinkie-composer-dock-width", `${width}px`);
    }
    const card = (work?.querySelector(".pinkie-work__card:not([hidden])") ??
      null) as HTMLElement | null;
    const pill = (work?.querySelector(".pinkie-work__pill") ?? null) as HTMLElement | null;
    const runHeight = run?.offsetHeight || 0;
    const workHeight = pill?.offsetHeight || 0;
    // Size the work widget once before measuring its expanded card. A
    // popup gets its own row, so the two expansion panels cannot cover it.
    const plan = layout(
      width,
      run && { dot, height: runHeight, extra: dotBody ? 1 : 0 },
      work && { height: workHeight, extra: card ? 1 : 0 },
    );
    if (work) {
      position(work, "width", `${Math.floor(plan.workWidth)}px`);
      position(work, "max-width", `${width}px`);
    }
    const sized = layout(
      width,
      run && { dot, height: runHeight, extra: dotBody?.offsetHeight || 0 },
      work && { height: pill?.offsetHeight || workHeight, extra: card?.offsetHeight || 0 },
    );
    // The native row already participates in the composer grid. Only reserve
    // the unoccupied part of the real dock plan (including its open popup).
    // The legacy fixed widget still reserves the whole plan as before.
    const gap = Number.parseFloat(getComputedStyle(shell).rowGap);
    const occupied = flow
      ? flow.wrapper.getBoundingClientRect().height + (Number.isFinite(gap) ? gap : 0)
      : 0;
    position(shell, "--pinkie-composer-dock-space", `${Math.max(0, sized.reserve - occupied)}px`);
    // The spacer is now part of the native column; measure the input after it
    // has reflowed. Its preceding native controls are above the whole slot.
    const top = input!.getBoundingClientRect().top;
    const bottom = window.innerHeight - top + GAP;
    if (flow && nativePresentation) {
      // Keep the native narrow section full-width for its container-query
      // popup. A wide bar only shrinks when sharing the row with the work slot.
      if (!dot && sized.runWidth < width) {
        ownNativeStyle(nativePresentation, "width", `${Math.floor(sized.runWidth)}px`);
      } else {
        restoreNativeStyle(nativePresentation, "width");
      }
    } else if (run) {
      position(run, "left", `${left}px`);
      position(run, "width", `${Math.floor(sized.runWidth)}px`);
      position(run, "bottom", `${bottom}px`);
    }
    if (work) {
      position(work, "left", `${left + width - Math.floor(sized.workWidth)}px`);
      position(
        work,
        "top",
        `${top - GAP - sized.workOffset - (pill?.offsetHeight || workHeight)}px`,
      );
    }
  }

  function track(kind: DockSlotKind, el: HTMLElement | null, immediate = false): void {
    if (!Object.hasOwn(slot, kind)) {
      return;
    }
    let changed = false;
    if (slot[kind] !== el) {
      if (slot[kind]) {
        resize?.unobserve(slot[kind]!);
      }
      for (const content of details[kind]) {
        resize?.unobserve(content);
      }
      details[kind] = el
        ? Array.from(el.querySelectorAll(".pk-run__body,.pinkie-work__pill,.pinkie-work__card"))
        : [];
      for (const content of details[kind]) {
        resize?.observe(content);
      }
      slot[kind] = el;
      if (el) {
        resize?.observe(el);
      }
      changed = true;
    }
    const next = el
      ? [
          el.hidden,
          el.dataset.layout,
          el.classList.contains("is-open"),
          el.classList.contains("is-expanded"),
        ].join(":")
      : null;
    if (signature[kind] !== next) {
      signature[kind] = next;
      changed = true;
    }
    if (!changed) {
      return;
    }
    if (!immediate) {
      schedule();
      return;
    }
    // Opening a panel reveals interactive content now. Keep it off the
    // native buttons before this paint, even when a WebView throttles rAF.
    if (frame) {
      cancelAnimationFrame(frame);
    }
    draw();
  }

  function releaseRun(expected: HTMLElement, updateLayout: boolean): void {
    if (slot.run !== expected) {
      return;
    }
    if (updateLayout) {
      track("run", null, true);
      return;
    }
    // A new owner replaced the public API. Release only our old observation
    // and presentation; never clear the new owner's composer reservation.
    resize?.unobserve(expected);
    for (const content of details.run) {
      resize?.unobserve(content);
    }
    details.run = [];
    slot.run = null;
    signature.run = null;
    restoreNativePresentation();
  }

  function dispose(): void {
    if (frame) {
      cancelAnimationFrame(frame);
    }
    resize?.disconnect();
    restoreNativePresentation();
  }

  // A late legacy run registered through the public API takes precedence.
  // A stale native lease cannot reclaim that visible slot on its next frame.
  const canClaimRun = (section: HTMLElement): boolean => slot.run === section || !shown(slot.run);
  const controller = { track, schedule, releaseRun, canClaimRun, dispose };
  return controller;
}

export interface ComposerDockMountHandle {
  dispose(): void;
}

/** Wires window-level signals (resize, session switch, mode change) to the
 * dock's `schedule()`. Call `dispose()` when the composer unmounts. */
export function mountComposerDock(
  dock: ComposerDockHandle,
  target: Window = window,
): ComposerDockMountHandle {
  const mounted: MountedDock = { dock, bindingPending: true };
  mountedDocks.set(target, mounted);
  // installComposerDock publishes its frozen compatibility facade immediately
  // after this synchronous mount. Bind that identity, never a later replacement.
  queueMicrotask(() => {
    if (mountedDocks.get(target) !== mounted) {
      return;
    }
    mounted.bindingPending = false;
    const owner = (target as DockWindow)[DOCK_KEY];
    if (
      owner &&
      typeof owner === "object" &&
      Object.isFrozen(owner) &&
      Object.keys(owner).length === 2 &&
      Object.hasOwn(owner, "track") &&
      Object.hasOwn(owner, "schedule") &&
      typeof (owner as { track?: unknown }).track === "function" &&
      typeof (owner as { schedule?: unknown }).schedule === "function"
    ) {
      mounted.owner = owner;
    }
  });
  const handleResize = () => dock.schedule();
  const handleSessionSelected = () => dock.schedule();
  const handleModeChange = () => dock.schedule();
  target.addEventListener("resize", handleResize, { passive: true });
  target.addEventListener("pinkie:session-selected", handleSessionSelected);
  target.addEventListener("laolao:modechange", handleModeChange);
  return {
    dispose: () => {
      if (mountedDocks.get(target) === mounted) {
        if (mounted.section) {
          dock.releaseRun(
            mounted.section,
            mounted.owner !== undefined && (target as DockWindow)[DOCK_KEY] === mounted.owner,
          );
        }
        mountedDocks.delete(target);
      }
      target.removeEventListener("resize", handleResize);
      target.removeEventListener("pinkie:session-selected", handleSessionSelected);
      target.removeEventListener("laolao:modechange", handleModeChange);
    },
  };
}
