/**
 * Native DOM port of the Pinkie "context-compact" injection
 * (super-pinkie/ui/injections/laolao-context-compact.js), wired to the
 * already-landed K6-3c pure controller
 * (../../pages/chat/context-compaction-controller.ts, exported from
 * pinkie-engines.ts as `contextCompaction`). All state/data logic
 * (usage fetch, compaction lifecycle, viewer field computation) lives in
 * that controller via `getSnapshot()` / `subscribe()`; this module owns
 * DOM only, mirroring the legacy script's markup, classes and CSS so the
 * rendered result stays pixel-stable (repo rule: UI screenshot diff must
 * stay under 0.1%).
 *
 * Ported pieces:
 * - The composer-actions "manually compact" button + confirm popover.
 * - The composer-meta context-ring viewer + floating detail panel
 *   (coexists with native's own `.context-usage` ring; this module's CSS
 *   hides that native ring only while `.laolao-context-viewer` is present,
 *   exactly like the legacy script -- the two were never a conflict).
 * - The compaction notice, mounted into the native per-session
 *   `[data-pinkie-compaction]` slot that chat-thread.ts already renders.
 * - Chat-divider label localization for the compaction boundary divider.
 *
 * Known gap (tracked separately, out of K6-3d's scope): the legacy
 * script's animated canvas glyph (laolao-compaction-glyph.js) for the
 * notice icon is not ported. The icon renders as static text ("C.le.")
 * instead of the animated knot.
 */

import {
  defaultIsLegacyActive,
  type ContextCompactionController,
  type ContextCompactionSnapshot,
} from "../../pages/chat/context-compaction-controller.ts";
import type { ContextRow } from "../../pages/chat/context-compaction.ts";

const BUTTON_CLASS = "laolao-context-compact-btn";
const POPOVER_ID = "laolao-context-compact-popover";
const RENDER_POLL_MS = 900;

type ViewerElement = HTMLDetailsElement & { __lcvPanel?: HTMLElement | null };

export interface ContextCompactDomOptions {
  /** The K6-3c controller instance for this pane (already started/disposed by the caller). */
  controller: ContextCompactionController;
  /** True while the Metre skin is active; affects copy only. Defaults to reading the native attribute. */
  isMetre?: () => boolean;
  /** True while this pane has a live stream / visible Stop button. Defaults to a DOM check. */
  isStreaming?: () => boolean;
  /**
   * True while the legacy `laolao-context-compact.js` injection is present
   * and has not been taken over natively. While true, this module renders
   * nothing -- the legacy script already owns the button/viewer/notice DOM,
   * and mounting both would double the button and fight over the same
   * composer-meta/notice slots. Defaults to the controller's own guard
   * (`defaultIsLegacyActive`), the same idempotency check
   * `chat-resume.ts` uses for its three native events.
   */
  isLegacyActive?: () => boolean;
  /** DI for tests. Defaults to the global document. */
  document?: Document;
  /** DI for tests. Defaults to the global window. */
  window?: Window;
}

export interface ContextCompactDomHandle {
  /** Mounts the button, starts the render loop and the controller subscription. Idempotent. */
  mount(): void;
  /** Tears down everything `mount()` attached, including any open popover/panel. Idempotent. */
  dispose(): void;
}

export function createContextCompactDom(
  options: ContextCompactDomOptions,
): ContextCompactDomHandle {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const controller = options.controller;
  const isMetre =
    options.isMetre ?? (() => doc.documentElement.getAttribute("data-laolao-mode") === "metre");
  const isStreaming =
    options.isStreaming ??
    (() => Boolean(ownerForCurrentSession()?.root.querySelector(".chat-send-btn--stop")));
  const isLegacyActive = options.isLegacyActive ?? defaultIsLegacyActive;

  let mounted = false;
  let unsubscribe: (() => void) | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let popover: HTMLElement | null = null;
  let popoverButton: HTMLButtonElement | null = null;
  // Nodes this module created itself. Legacy laolao-context-compact.js uses
  // the very same class names, so withdrawal must never select by class
  // alone or it deletes the legacy viewer (and its open state) every poll.
  const owned = new WeakSet<Element>();
  type Pane = HTMLElement & { state?: { sessionKey?: string } };
  type Binding = { root: Document | Pane; key: string };
  let binding: Binding | null = null;
  let hasSeenNativePane = false;

  function ownerForCurrentSession(): Binding | null {
    const key = controller.currentSessionKey();
    const panes = Array.from(doc.querySelectorAll<Pane>("openclaw-chat-pane"));
    // Standalone callers without chat-pane hosts retain their existing scope.
    if (panes.length === 0) {
      return hasSeenNativePane ? null : { root: doc, key };
    }
    hasSeenNativePane = true;
    const matches = key ? panes.filter((pane) => pane.state?.sessionKey === key) : [];
    // A session can appear twice in split layouts. Never guess the owner.
    return matches.length === 1 ? { root: matches[0], key } : null;
  }

  function isCurrentBinding(owner: Binding, source: Element): boolean {
    const current = ownerForCurrentSession();
    return (
      mounted &&
      !isLegacyActive() &&
      binding === owner &&
      current?.root === owner.root &&
      current.key === owner.key &&
      source.isConnected &&
      owner.root.contains(source) &&
      owned.has(source)
    );
  }

  const panelOf = (viewer: ViewerElement): HTMLElement | null => viewer["__lcvPanel"] ?? null;

  const toast = (message: string): void => {
    const shared = (win as unknown as Record<string, unknown>)["__laolaoToast"];
    if (typeof shared === "function") {
      (shared as (msg: string) => void)(message);
      return;
    }
    win.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
  };

  const closePopover = (): void => {
    popover?.remove();
    popover = null;
    popoverButton?.setAttribute("aria-expanded", "false");
    popoverButton = null;
  };

  // ---- composer-actions button + confirm popover -------------------------

  const runCompact = async (
    button: HTMLButtonElement,
    owner: Binding,
    source: Element = button,
  ): Promise<void> => {
    if (!isCurrentBinding(owner, source)) {
      closePopover();
      return;
    }
    const snapshot = controller.getSnapshot({ metre: isMetre(), streaming: isStreaming() });
    if (snapshot.busy) {
      return;
    }
    if (isStreaming()) {
      toast("当前回复完成后再整理上下文");
      return;
    }
    const sessionKey = owner.key;
    if (!sessionKey || sessionKey.includes(":subagent:")) {
      toast("当前会话还没连接好");
      return;
    }
    closePopover();
    button.classList.add("is-running");
    button.disabled = true;
    button.setAttribute("aria-label", "正在整理上下文");
    try {
      await controller.compact({ sessionKey });
    } finally {
      button.classList.remove("is-running");
      button.disabled = false;
      button.setAttribute("aria-label", "手动整理上下文");
      render();
    }
  };

  const openPopover = (button: HTMLButtonElement, owner: Binding): void => {
    if (!isCurrentBinding(owner, button)) {
      return;
    }
    if (popover) {
      closePopover();
      return;
    }
    if (doc.getElementById(POPOVER_ID)) {
      // Another valid native handle owns the single shared overlay.
      return;
    }
    popoverButton = button;
    popover = doc.createElement("section");
    popover.id = POPOVER_ID;
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "手动整理上下文");
    const copy = doc.createElement("div");
    copy.className = "laolao-context-compact__copy";
    const title = doc.createElement("strong");
    title.textContent = "整理上下文";
    copy.append(title);
    const actions = doc.createElement("div");
    actions.className = "laolao-context-compact__actions";
    const cancel = doc.createElement("button");
    cancel.type = "button";
    cancel.textContent = "取消";
    cancel.addEventListener("click", closePopover);
    const confirm = doc.createElement("button");
    confirm.type = "button";
    confirm.className = "is-primary";
    confirm.textContent = "开始整理";
    confirm.addEventListener("click", () => void runCompact(button, owner));
    actions.append(cancel, confirm);
    popover.append(copy, actions);
    doc.body.append(popover);
    const buttonRect = button.getBoundingClientRect();
    const rect = popover.getBoundingClientRect();
    popover.style.left = `${Math.max(10, Math.min(buttonRect.right - rect.width, win.innerWidth - rect.width - 10))}px`;
    popover.style.top = `${Math.max(10, buttonRect.top - rect.height - 8)}px`;
    button.setAttribute("aria-expanded", "true");
  };

  const makeButton = (owner: Binding): HTMLButtonElement => {
    const button = doc.createElement("button");
    owned.add(button);
    button.type = "button";
    button.className = BUTTON_CLASS;
    button.setAttribute("aria-label", "手动整理上下文");
    button.setAttribute("aria-expanded", "false");
    button.innerHTML =
      "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M5 8h5V3M19 16h-5v5M10 8 4 2M14 16l6 6'/><path d='M14 8h5V3M10 16H5v5'/></svg>";
    button.addEventListener("click", () => openPopover(button, owner));
    return button;
  };

  const renderButton = (owner: Binding): void => {
    doc.querySelectorAll(`.${BUTTON_CLASS}`).forEach((node) => {
      if (
        owned.has(node) &&
        (!owner.root.contains(node) || !node.closest(".agent-chat__composer-actions"))
      ) {
        node.remove();
      }
    });
    const actions = owner.root.querySelector(".agent-chat__composer-actions");
    if (actions && !actions.querySelector(`.${BUTTON_CLASS}`)) {
      const deepThink = actions.querySelector(".laolao-deep-think-btn");
      const button = makeButton(owner);
      if (deepThink) {
        actions.insertBefore(button, deepThink);
      } else {
        actions.append(button);
      }
    }
  };

  // ---- composer-meta context-ring viewer + floating panel ----------------

  const placePanel = (viewer: ViewerElement): void => {
    const panel = panelOf(viewer);
    const summary = viewer.querySelector("summary");
    if (!panel || !summary || panel.parentElement !== doc.body) {
      return;
    }
    const rect = summary.getBoundingClientRect();
    const width = (panel as HTMLElement).offsetWidth;
    const left = `${Math.round(Math.max(12, Math.min(rect.right - width, win.innerWidth - width - 12)))}px`;
    const bottom = `${Math.round(Math.max(12, win.innerHeight - rect.top + 10))}px`;
    if (panel.style.left !== left) {
      panel.style.left = left;
    }
    if (panel.style.bottom !== bottom) {
      panel.style.bottom = bottom;
    }
  };

  // Dock under body to escape the composer's stacking context; preserve any focus lost in the move.
  const dockPanel = (viewer: ViewerElement): void => {
    const panel = panelOf(viewer);
    if (!panel) {
      return;
    }
    if (viewer.open && viewer.isConnected) {
      if (panel.parentElement !== doc.body) {
        const focused = doc.activeElement;
        doc.body.append(panel);
        panel.classList.add("is-floating");
        if (
          doc.activeElement === doc.body &&
          focused &&
          panel.contains(focused) &&
          typeof (focused as HTMLElement).focus === "function"
        ) {
          (focused as HTMLElement).focus({ preventScroll: true });
        }
      }
      placePanel(viewer);
    } else if (panel.parentElement !== viewer) {
      panel.classList.remove("is-floating");
      if (viewer.isConnected) {
        viewer.append(panel);
      } else {
        panel.remove();
      }
    }
  };

  const buildContextViewer = (owner: Binding): ViewerElement => {
    const viewer = doc.createElement("details") as ViewerElement;
    viewer.className = "laolao-context-viewer";
    viewer.innerHTML =
      `<summary><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" class="laolao-context-viewer__track"/><circle cx="8" cy="8" r="6.5" class="laolao-context-viewer__fill"/></svg><span class="laolao-context-viewer__percent"></span></summary>` +
      `<section class="laolao-context-viewer__popover" role="dialog" aria-label="上下文">` +
      `<header class="lcv-head"><strong>上下文</strong><small class="lcv-muted lcv-source"></small></header>` +
      `<div class="lcv-total"><b class="lcv-used"></b><small class="lcv-muted lcv-amount"></small></div>` +
      `<div class="lcv-bar" aria-hidden="true"></div>` +
      `<ul class="lcv-rows"></ul>` +
      `<small class="lcv-muted lcv-note"></small>` +
      `<footer class="lcv-actions"><button type="button" class="laolao-context-viewer__compact">现在整理上下文</button></footer>` +
      `</section>`;
    const panel = viewer.querySelector(".laolao-context-viewer__popover") as HTMLElement;
    viewer["__lcvPanel"] = panel;
    owned.add(viewer);
    owned.add(panel);
    panel.querySelector(".laolao-context-viewer__compact")?.addEventListener("click", (event) => {
      event.preventDefault();
      if (!isCurrentBinding(owner, viewer)) {
        return;
      }
      viewer.removeAttribute("open");
      const button =
        owner.root.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`) ?? makeButton(owner);
      if (!owned.has(button)) {
        return;
      }
      void runCompact(button, owner, viewer);
    });
    viewer.addEventListener("toggle", () => {
      if (!isCurrentBinding(owner, viewer)) {
        return;
      }
      dockPanel(viewer);
      if (viewer.open) {
        void controller.fetchContextCapacity({ force: true });
        renderViewer(owner);
      }
    });
    return viewer;
  };

  const renderViewer = (bindingOwner: Binding): void => {
    const metas = bindingOwner.root.querySelectorAll(".agent-chat__composer-meta");
    const metaSet = new Set(Array.from(metas));
    // Prune only viewers that no longer belong to any live composer-meta
    // slot. A transient Lit re-render can momentarily yield zero or two
    // `.agent-chat__composer-meta` nodes for a single paint (meta swap,
    // Metre board toggling, a model-switch rebuild) without the existing
    // meta -- and the viewer still inside it -- ever being removed from the
    // document. Treating `metas.length !== 1` as a deletion signal nuked
    // that still-valid viewer during the empty window, so the real-page
    // Esc test (closed-viewer-must-not-eat-Esc) intermittently found no
    // viewer at all. Only an orphaned viewer (its owning meta is gone, or
    // was never a current meta) is removed here; whether to *build or
    // update* one still requires exactly one meta, enforced below.
    doc.querySelectorAll(".laolao-context-viewer").forEach((node) => {
      const owner = (node as HTMLElement).closest(".agent-chat__composer-meta");
      if (owned.has(node) && (!owner || !metaSet.has(owner))) {
        node.remove();
        panelOf(node as ViewerElement)?.remove();
      }
    });
    doc.querySelectorAll(".laolao-context-viewer__popover.is-floating").forEach((panel) => {
      const owner = Array.from(doc.querySelectorAll(".laolao-context-viewer")).find(
        (node) => panelOf(node as ViewerElement) === panel,
      ) as ViewerElement | undefined;
      if (owned.has(panel) && !owner?.open) {
        panel.remove();
      }
    });
    if (metas.length !== 1) {
      return;
    }
    const meta = metas[0] as HTMLElement;
    const snapshot: ContextCompactionSnapshot = controller.getSnapshot({
      metre: isMetre(),
      streaming: isStreaming(),
    });
    if (!snapshot.sessionKey) {
      return;
    }
    let viewer = meta.querySelector(".laolao-context-viewer") as ViewerElement | null;
    if (!viewer) {
      viewer = buildContextViewer(bindingOwner);
      meta.append(viewer);
    } else if (!owned.has(viewer)) {
      return;
    }
    const panel = panelOf(viewer);
    const setText = (selector: string, value: string) => {
      const node = viewer?.querySelector(selector) ?? panel?.querySelector(selector);
      if (node && node.textContent !== value) {
        node.textContent = value;
      }
    };
    const v = snapshot.viewer;
    setText(".laolao-context-viewer__percent", v.percentText);
    const percent = snapshot.usage?.percent ?? 0;
    const offset = String(40.84 * (1 - percent / 100));
    const fill = viewer.querySelector(".laolao-context-viewer__fill") as HTMLElement;
    if (fill.style.strokeDashoffset !== offset) {
      fill.style.strokeDashoffset = offset;
    }
    const summary = viewer.querySelector("summary") as HTMLElement;
    if (summary.getAttribute("aria-label") !== v.ariaLabel) {
      summary.setAttribute("aria-label", v.ariaLabel);
    }
    if (viewer.dataset.level !== v.level) {
      viewer.dataset.level = v.level;
    }

    dockPanel(viewer);
    if (!viewer.open) {
      return;
    }
    setText(".lcv-head strong", v.headTitle);
    setText(".lcv-used", v.usedText);
    setText(".lcv-amount", v.amountText);
    setText(".lcv-source", v.sourceText);
    const rows = v.rows;
    const signature = JSON.stringify(
      rows.map((row: ContextRow) => [row.id, row.tokens, row.count || ""]),
    );
    if (viewer.dataset.rows !== signature && panel) {
      viewer.dataset.rows = signature;
      const limit = snapshot.usage?.limit || 1;
      const bar = panel.querySelector(".lcv-bar") as HTMLElement;
      const list = panel.querySelector(".lcv-rows") as HTMLElement;
      bar.replaceChildren(
        ...rows
          .filter((row: ContextRow) => row.id !== "free" && row.tokens > 0)
          .map((row: ContextRow) => {
            const part = doc.createElement("i");
            part.className = `lcv-c-${row.id}`;
            part.style.width = `${Math.max(0.6, (row.tokens / limit) * 100)}%`;
            return part;
          }),
      );
      const sharePercent = (value: number): string => {
        const share = limit > 0 ? (value / limit) * 100 : 0;
        return share > 0 && share < 0.1 ? "<0.1%" : `${share.toFixed(1)}%`;
      };
      const shortTokens = (value: number): string => {
        const number = Math.max(0, value || 0);
        if (number >= 1_000_000) {
          return `${(number / 1_000_000).toFixed(number % 1_000_000 ? 2 : 0).replace(/\.?0+$/, "")}M`;
        }
        if (number >= 1000) {
          return `${(number / 1000).toFixed(1).replace(/\.0$/, "")}k`;
        }
        return String(Math.round(number));
      };
      list.replaceChildren(
        ...rows.map((row: ContextRow) => {
          const item = doc.createElement("li");
          item.className = `lcv-row lcv-c-${row.id}`;
          const dot = doc.createElement("i");
          const name = doc.createElement("span");
          name.className = "lcv-name";
          name.textContent = row.label;
          if (row.count) {
            const count = doc.createElement("small");
            count.className = "lcv-muted";
            count.textContent = row.count;
            name.append(" ", count);
          }
          const amount = doc.createElement("b");
          amount.textContent = shortTokens(row.tokens);
          const share = doc.createElement("small");
          share.className = "lcv-muted";
          share.textContent = sharePercent(row.tokens);
          item.append(dot, name, amount, share);
          return item;
        }),
      );
    }
    setText(".lcv-note", v.notes);
    const main = panel?.querySelector(
      ".laolao-context-viewer__compact",
    ) as HTMLButtonElement | null;
    if (main) {
      if (main.textContent !== v.compactButton.text) {
        main.textContent = v.compactButton.text;
      }
      if (main.disabled !== v.compactButton.disabled) {
        main.disabled = v.compactButton.disabled;
      }
    }
    placePanel(viewer);
  };

  // ---- compaction notice (mounted into the native per-session slot) ------

  const renderNotice = (owner: Binding): void => {
    const snapshot = controller.getSnapshot({ metre: isMetre(), streaming: isStreaming() });
    const key = snapshot.sessionKey;
    const notice = snapshot.notice;
    doc.querySelectorAll(".laolao-compaction-notice").forEach((node) => {
      const host = node.closest("[data-pinkie-compaction]") as HTMLElement | null;
      if (owned.has(node) && (!notice || host?.dataset.pinkieCompaction !== key)) {
        node.remove();
      }
    });
    if (!notice) {
      return;
    }
    const host = Array.from(owner.root.querySelectorAll("[data-pinkie-compaction]")).find(
      (node) => (node as HTMLElement).dataset.pinkieCompaction === key,
    ) as HTMLElement | undefined;
    if (!host) {
      return;
    }
    let node = host.querySelector(".laolao-compaction-notice") as HTMLElement | null;
    // A native handle must neither withdraw nor repaint another handle's
    // notice (or a foreign node if ownership changes during coexistence).
    if (node && !owned.has(node)) {
      return;
    }
    if (!node) {
      node = doc.createElement("div");
      owned.add(node);
      node.className = "laolao-compaction-notice";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      const icon = doc.createElement("span");
      icon.className = "laolao-compaction-notice__icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "C.le.";
      const copy = doc.createElement("strong");
      copy.className = "laolao-compaction-notice__copy";
      const note = doc.createElement("span");
      note.className = "laolao-compaction-notice__note";
      const elapsed = doc.createElement("span");
      elapsed.className = "laolao-compaction-notice__elapsed";
      elapsed.setAttribute("aria-hidden", "true");
      node.append(icon, copy, note, elapsed);
      node.dataset.motion = doc.hidden ? "paused" : "running";
    }
    if (node.parentElement !== host) {
      host.prepend(node);
    }
    const phase = snapshot.compactionState?.phase ?? "";
    if (node.dataset.phase !== phase) {
      node.dataset.phase = phase;
    }
    const copy = node.querySelector(".laolao-compaction-notice__copy") as HTMLElement;
    const note = node.querySelector(".laolao-compaction-notice__note") as HTMLElement;
    const elapsed = node.querySelector(".laolao-compaction-notice__elapsed") as HTMLElement;
    if (copy.textContent !== notice.message) {
      copy.textContent = notice.message;
    }
    if (note.textContent !== notice.description) {
      note.textContent = notice.description;
    }
    if (elapsed.textContent !== notice.elapsed) {
      elapsed.textContent = notice.elapsed;
    }
  };

  // ---- chat-divider label localization ------------------------------------

  const localizeCompactionDividers = (owner: Binding): void => {
    const labelText = "已整理";
    owner.root.querySelectorAll(".chat-divider").forEach((divider) => {
      const label = divider.querySelector(".chat-divider__label");
      if (!label) {
        return;
      }
      for (const node of Array.from(label.childNodes)) {
        if (node.nodeType === 3 && node.nodeValue?.trim() && node.nodeValue !== labelText) {
          node.nodeValue = labelText;
        }
      }
      const rule = divider.querySelector(".chat-divider__rule");
      if (rule?.getAttribute("aria-label") !== labelText) {
        rule?.setAttribute("aria-label", labelText);
      }
    });
  };

  // ---- top-level render + lifecycle ---------------------------------------

  // Slots can survive a pane change, and legacy controls use the same classes.
  // Remove only what this handle installed so the next pane can bind its own handlers.
  function removeOwnedDom(): void {
    closePopover();
    doc
      .querySelectorAll(
        `.${BUTTON_CLASS}, .laolao-context-viewer, .laolao-context-viewer__popover.is-floating, .laolao-compaction-notice`,
      )
      .forEach((node) => {
        if (owned.has(node)) {
          node.remove();
        }
      });
  }

  function render(): void {
    if (!mounted) {
      return;
    }
    const owner = isLegacyActive() ? null : ownerForCurrentSession();
    if (!owner) {
      removeOwnedDom();
      binding = null;
      return;
    }
    // A standalone viewer may temporarily lack a session during a slot
    // update. Leave its DOM intact, but its previous binding cannot act.
    if (owner.root === doc && !owner.key && binding?.root === doc) {
      return;
    }
    if (binding?.root !== owner.root || binding.key !== owner.key) {
      removeOwnedDom();
      binding = owner;
    }
    renderButton(binding);
    renderViewer(binding);
    renderNotice(binding);
    localizeCompactionDividers(binding);
  }

  // The document-level handlers below select viewers by global class, so
  // while legacy laolao-context-compact.js owns the DOM they would act on
  // ITS viewer too: closing it on the first Escape made the metre-workspace
  // double-Esc / stop-button handler see no open layer and clear the
  // composer (C7 "M5 b6 real page: K2 Esc"). Legacy installs identical
  // handlers of its own, so stay fully passive until it is gone.
  const onPointerDown = (event: Event): void => {
    if (isLegacyActive()) {
      return;
    }
    const target = event.target as Node | null;
    if (
      popover &&
      !popover.contains(target) &&
      !(popoverButton && popoverButton.contains(target))
    ) {
      closePopover();
    }
    doc.querySelectorAll(".laolao-context-viewer[open]").forEach((node) => {
      const viewer = node as ViewerElement;
      if (
        owned.has(viewer) &&
        !viewer.contains(target) &&
        !panelOf(viewer)?.contains(target as Node)
      ) {
        viewer.removeAttribute("open");
      }
    });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      isLegacyActive()
    ) {
      return;
    }
    closePopover();
    const open = Array.from(
      doc.querySelectorAll<ViewerElement>(".laolao-context-viewer[open]"),
    ).find((viewer) => owned.has(viewer));
    const target = event.target as Node | null;
    const ownsEscape = Boolean(
      open && target && (open.contains(target) || panelOf(open)?.contains(target)),
    );
    if (open) {
      open.removeAttribute("open");
      if (ownsEscape) {
        event.preventDefault();
        open.querySelector("summary")?.focus({ preventScroll: true });
      }
    }
  };

  const onResize = (): void => {
    if (isLegacyActive()) {
      return;
    }
    doc.querySelectorAll(".laolao-context-viewer[open]").forEach((node) => {
      if (owned.has(node)) {
        placePanel(node as ViewerElement);
      }
    });
  };

  function mount(): void {
    if (mounted) {
      return;
    }
    mounted = true;
    render();
    pollTimer = win.setInterval(render, RENDER_POLL_MS);
    doc.addEventListener("pointerdown", onPointerDown, true);
    doc.addEventListener("keydown", onKeyDown);
    win.addEventListener("resize", onResize, { passive: true });
    unsubscribe = controller.subscribe(() => render());
  }

  function dispose(): void {
    if (!mounted) {
      return;
    }
    mounted = false;
    if (pollTimer !== null) {
      win.clearInterval(pollTimer);
      pollTimer = null;
    }
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("keydown", onKeyDown);
    win.removeEventListener("resize", onResize);
    unsubscribe?.();
    unsubscribe = null;
    removeOwnedDom();
  }

  return { mount, dispose };
}
