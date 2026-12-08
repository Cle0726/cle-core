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
const STYLE_ID = "laolao-context-compact-style";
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
    options.isStreaming ?? (() => Boolean(doc.querySelector(".chat-send-btn--stop")));
  const isLegacyActive = options.isLegacyActive ?? defaultIsLegacyActive;

  let mounted = false;
  let unsubscribe: (() => void) | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let popover: HTMLElement | null = null;
  // Nodes this module created itself. Legacy laolao-context-compact.js uses
  // the very same class names, so withdrawal must never select by class
  // alone or it deletes the legacy viewer (and its open state) every poll.
  const owned = new WeakSet<Element>();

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
    doc.querySelector(`.${BUTTON_CLASS}`)?.setAttribute("aria-expanded", "false");
  };

  // ---- composer-actions button + confirm popover -------------------------

  const runCompact = async (button: HTMLButtonElement): Promise<void> => {
    const snapshot = controller.getSnapshot({ metre: isMetre(), streaming: isStreaming() });
    if (snapshot.busy) {
      return;
    }
    if (isStreaming()) {
      toast("当前回复完成后再整理上下文");
      return;
    }
    const sessionKey = controller.currentSessionKey();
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

  const openPopover = (button: HTMLButtonElement): void => {
    if (popover) {
      closePopover();
      return;
    }
    popover = doc.createElement("section");
    popover.id = POPOVER_ID;
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "手动整理上下文");
    const copy = doc.createElement("div");
    copy.className = "laolao-context-compact__copy";
    const title = doc.createElement("strong");
    title.textContent = "整理上下文";
    const desc = doc.createElement("span");
    desc.textContent = "浓缩较早内容，最近对话和工作检查点继续保留。";
    copy.append(title, desc);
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
    confirm.addEventListener("click", () => void runCompact(button));
    actions.append(cancel, confirm);
    popover.append(copy, actions);
    doc.body.append(popover);
    const buttonRect = button.getBoundingClientRect();
    const rect = popover.getBoundingClientRect();
    popover.style.left = `${Math.max(10, Math.min(buttonRect.right - rect.width, win.innerWidth - rect.width - 10))}px`;
    popover.style.top = `${Math.max(10, buttonRect.top - rect.height - 8)}px`;
    button.setAttribute("aria-expanded", "true");
  };

  const makeButton = (): HTMLButtonElement => {
    const button = doc.createElement("button");
    owned.add(button);
    button.type = "button";
    button.className = BUTTON_CLASS;
    button.setAttribute("aria-label", "手动整理上下文");
    button.setAttribute("aria-expanded", "false");
    button.title = "手动整理上下文";
    button.innerHTML =
      "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M5 8h5V3M19 16h-5v5M10 8 4 2M14 16l6 6'/><path d='M14 8h5V3M10 16H5v5'/></svg>";
    button.addEventListener("click", () => openPopover(button));
    return button;
  };

  const renderButton = (): void => {
    doc.querySelectorAll(`.${BUTTON_CLASS}`).forEach((node) => {
      if (!node.closest(".agent-chat__composer-actions")) {
        node.remove();
      }
    });
    const actions = doc.querySelector(".agent-chat__composer-actions");
    if (actions && !actions.querySelector(`.${BUTTON_CLASS}`)) {
      const deepThink = actions.querySelector(".laolao-deep-think-btn");
      const button = makeButton();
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

  const dockPanel = (viewer: ViewerElement): void => {
    const panel = panelOf(viewer);
    if (!panel) {
      return;
    }
    if (viewer.open && viewer.isConnected) {
      if (panel.parentElement !== doc.body) {
        doc.body.append(panel);
        panel.classList.add("is-floating");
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

  const buildContextViewer = (): ViewerElement => {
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
      viewer.removeAttribute("open");
      const button = (doc.querySelector(`.${BUTTON_CLASS}`) as HTMLButtonElement) ?? makeButton();
      void runCompact(button);
    });
    viewer.addEventListener("toggle", () => {
      dockPanel(viewer);
      if (viewer.open) {
        void controller.fetchContextCapacity({ force: true });
        renderViewer();
      }
    });
    return viewer;
  };

  const renderViewer = (): void => {
    const metas = doc.querySelectorAll(".agent-chat__composer-meta");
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
      if (!owner || !metaSet.has(owner)) {
        node.remove();
        panelOf(node as ViewerElement)?.remove();
      }
    });
    doc.querySelectorAll(".laolao-context-viewer__popover.is-floating").forEach((panel) => {
      const owner = Array.from(doc.querySelectorAll(".laolao-context-viewer")).find(
        (node) => panelOf(node as ViewerElement) === panel,
      ) as ViewerElement | undefined;
      if (!owner?.open) {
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
      viewer = buildContextViewer();
      meta.append(viewer);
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

  const renderNotice = (): void => {
    const snapshot = controller.getSnapshot({ metre: isMetre(), streaming: isStreaming() });
    const key = snapshot.sessionKey;
    const notice = snapshot.notice;
    doc.querySelectorAll(".laolao-compaction-notice").forEach((node) => {
      const host = node.closest("[data-pinkie-compaction]") as HTMLElement | null;
      if (!notice || host?.dataset.pinkieCompaction !== key) {
        node.remove();
      }
    });
    if (!notice) {
      return;
    }
    const host = Array.from(doc.querySelectorAll("[data-pinkie-compaction]")).find(
      (node) => (node as HTMLElement).dataset.pinkieCompaction === key,
    ) as HTMLElement | undefined;
    if (!host) {
      return;
    }
    let node = host.querySelector(".laolao-compaction-notice") as HTMLElement | null;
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
      note.title = notice.description;
    }
    if (elapsed.textContent !== notice.elapsed) {
      elapsed.textContent = notice.elapsed;
    }
  };

  // ---- chat-divider label localization ------------------------------------

  const localizeCompactionDividers = (): void => {
    const labelText = "前面的对话已整理，原始记录仍保留";
    doc.querySelectorAll(".chat-divider").forEach((divider) => {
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

  // ---- style (ported 1:1 from laolao-context-compact.js's ensureStyle) ----

  const ensureStyle = (): void => {
    if (doc.getElementById(STYLE_ID)) {
      return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CONTEXT_COMPACT_CSS;
    doc.head.append(style);
  };

  // ---- top-level render + lifecycle ---------------------------------------

  function render(): void {
    if (isLegacyActive()) {
      // Legacy laolao-context-compact.js is present and owns this DOM.
      // Withdraw anything we rendered earlier (e.g. a takeover that lapsed)
      // so the two scripts never show two buttons or fight over one slot.
      // Only our own nodes: legacy's look identical and must stay intact.
      const ownedOnly = (node: Element): boolean => owned.has(node);
      Array.from(doc.querySelectorAll(`.${BUTTON_CLASS}`))
        .filter(ownedOnly)
        .forEach((node) => node.remove());
      Array.from(doc.querySelectorAll(".laolao-context-viewer"))
        .filter(ownedOnly)
        .forEach((node) => {
          panelOf(node as ViewerElement)?.remove();
          node.remove();
        });
      Array.from(doc.querySelectorAll(".laolao-context-viewer__popover.is-floating"))
        .filter(ownedOnly)
        .forEach((node) => node.remove());
      Array.from(doc.querySelectorAll(".laolao-compaction-notice"))
        .filter(ownedOnly)
        .forEach((node) => node.remove());
      closePopover();
      return;
    }
    renderButton();
    renderViewer();
    renderNotice();
    localizeCompactionDividers();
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
      !(target as Element)?.closest?.(`.${BUTTON_CLASS}`)
    ) {
      closePopover();
    }
    doc.querySelectorAll(".laolao-context-viewer[open]").forEach((node) => {
      const viewer = node as ViewerElement;
      if (!viewer.contains(target) && !panelOf(viewer)?.contains(target as Node)) {
        viewer.removeAttribute("open");
      }
    });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || isLegacyActive()) {
      return;
    }
    closePopover();
    const open = doc.querySelector(".laolao-context-viewer[open]") as ViewerElement | null;
    if (open) {
      open.removeAttribute("open");
      open.querySelector("summary")?.focus();
    }
  };

  const onResize = (): void => {
    if (isLegacyActive()) {
      return;
    }
    doc
      .querySelectorAll(".laolao-context-viewer[open]")
      .forEach((node) => placePanel(node as ViewerElement));
  };

  function mount(): void {
    if (mounted) {
      return;
    }
    mounted = true;
    ensureStyle();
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
    closePopover();
    Array.from(doc.querySelectorAll(".laolao-context-viewer__popover.is-floating"))
      .filter((panel) => owned.has(panel))
      .forEach((panel) => panel.remove());
  }

  return { mount, dispose };
}

// Ported verbatim from laolao-context-compact.js's ensureStyle() template
// literal (selectors/values unchanged) so the rendered result stays within
// the repo's 0.1% screenshot-diff budget against the legacy injection.
const CONTEXT_COMPACT_CSS = `
.laolao-context-compact-btn{position:relative;display:inline-grid;place-items:center;width:30px;height:30px;margin:0 2px;padding:0;border:1px solid transparent;border-radius:999px;background:transparent;color:#a34b72;cursor:pointer;transition:background .16s ease,border-color .16s ease,color .16s ease}.laolao-context-compact-btn:hover,.laolao-context-compact-btn[aria-expanded="true"]{border-color:rgba(205,91,141,.28);background:rgba(255,248,252,.48)}.laolao-context-compact-btn svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.45;stroke-linecap:round;stroke-linejoin:round}.laolao-context-compact-btn.is-running svg{animation:laolao-context-spin 1.1s linear infinite}.laolao-context-compact-btn:disabled{cursor:wait;opacity:.72}
#laolao-context-compact-popover{position:fixed;z-index:2147483000;width:min(286px,calc(100vw - 20px));padding:12px;border:1px solid rgba(255,255,255,.74);border-radius:17px;background:linear-gradient(145deg,rgba(255,252,253,.94),rgba(249,228,240,.91));color:#61394e;box-shadow:0 18px 42px rgba(84,42,65,.16),inset 0 1px rgba(255,255,255,.78);animation:laolao-context-pop .16s cubic-bezier(.2,.78,.28,1) both}.laolao-context-compact__copy{display:flex;flex-direction:column;gap:4px}.laolao-context-compact__copy strong{font-size:12px}.laolao-context-compact__copy span{color:rgba(97,57,78,.62);font-size:10.5px;line-height:1.45}.laolao-context-compact__actions{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}.laolao-context-compact__actions button{padding:5px 10px;border:1px solid rgba(184,99,136,.18);border-radius:999px;background:rgba(255,255,255,.42);color:inherit;font-size:10.5px;cursor:pointer}.laolao-context-compact__actions button.is-primary{border-color:rgba(205,76,132,.26);background:#d85b91;color:white}
@keyframes laolao-context-spin{to{transform:rotate(360deg)}}@keyframes laolao-context-pop{from{opacity:0;transform:translateY(4px) scale(.985)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.laolao-context-compact-btn,.laolao-context-compact-btn svg,#laolao-context-compact-popover{animation:none!important;transition:none!important}}
.laolao-context-viewer{position:relative;color:#776b88;flex:none}.laolao-context-viewer summary{display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0 6px;border-radius:999px;cursor:pointer;list-style:none;font-size:11px;font-variant-numeric:tabular-nums}.laolao-context-viewer summary::-webkit-details-marker{display:none}.laolao-context-viewer summary:hover,.laolao-context-viewer[open] summary{background:rgba(206,140,181,.13)}.laolao-context-viewer svg{transform:rotate(-90deg);flex:none}.laolao-context-viewer circle{fill:none;stroke-width:2.5}.laolao-context-viewer__track{stroke:rgba(119,107,136,.22)}.laolao-context-viewer__fill{stroke:#bd73a2;stroke-linecap:round;stroke-dasharray:40.84;transition:stroke-dashoffset .35s ease}.laolao-context-viewer[data-level="mid"] .laolao-context-viewer__fill{stroke:#c9789f}.laolao-context-viewer[data-level="high"] .laolao-context-viewer__fill{stroke:#e0607e}html:not([data-pinkie-night]):not([data-theme="dark"]):not([data-laolao-mode="metre"]) .laolao-context-viewer:not([open]) > summary:not(:hover) > .laolao-context-viewer__percent{color:color-mix(in srgb,var(--muted) 30%,var(--text-strong))}
.laolao-context-viewer__popover{position:absolute;right:0;bottom:calc(100% + 10px);z-index:100;width:min(312px,calc(100vw - 24px));box-sizing:border-box;padding:16px 16px 14px;border:1px solid rgba(255,255,255,.8);border-radius:18px;background:linear-gradient(150deg,rgba(255,252,254,.97),rgba(249,236,245,.95));box-shadow:0 18px 44px rgba(88,54,77,.17),inset 0 1px rgba(255,255,255,.8);backdrop-filter:blur(18px) saturate(120%);-webkit-backdrop-filter:blur(18px) saturate(120%);color:#4d3a52;font-size:12px;line-height:1.35;--lcv-messages:#d46a9d;--lcv-tools:#8e9be3;--lcv-rules:#e2a45f;--lcv-files:#5fb3a2;--lcv-skills:#b48ad8;--lcv-reserve:rgba(119,107,136,.32);--lcv-free:rgba(119,107,136,.12);--lcv-muted:#8a7c90}
.laolao-context-viewer__popover.is-floating{position:fixed;right:auto;bottom:auto;z-index:2147482000;animation:lcv-pop .18s cubic-bezier(.2,.78,.28,1) both}@keyframes lcv-pop{from{opacity:0;translate:0 6px;scale:.98}to{opacity:1;translate:0 0;scale:1}}
.laolao-context-viewer__popover .lcv-muted{color:var(--lcv-muted);font-weight:400}
.lcv-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.lcv-head strong{font-size:13px;font-weight:650;letter-spacing:.02em}.lcv-source{font-size:10.5px}
.lcv-total{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-top:10px;font-variant-numeric:tabular-nums}.lcv-used{font-size:17px;font-weight:650}.lcv-amount{font-size:12px}
.lcv-bar{display:flex;gap:2px;height:7px;margin:10px 0 12px;border-radius:99px;background:var(--lcv-free);overflow:hidden}.lcv-bar i{display:block;height:100%;flex:none;border-radius:2px;transition:width .35s ease}
.lcv-rows{display:grid;gap:7px;margin:0;padding:0;list-style:none}.lcv-row{display:grid;grid-template-columns:10px minmax(0,1fr) auto 46px;align-items:center;gap:9px;font-variant-numeric:tabular-nums}.lcv-row>i{width:10px;height:10px;border-radius:3px}.lcv-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lcv-name small{font-size:10.5px}.lcv-row b{font-weight:550;text-align:right}.lcv-row>small{text-align:right;font-size:11px}
.lcv-c-messages{background:var(--lcv-messages)}.lcv-c-tools{background:var(--lcv-tools)}.lcv-c-rules{background:var(--lcv-rules)}.lcv-c-files{background:var(--lcv-files)}.lcv-c-skills{background:var(--lcv-skills)}.lcv-c-reserve{background:repeating-linear-gradient(135deg,var(--lcv-reserve) 0 3px,transparent 3px 6px)}.lcv-c-free{background:var(--lcv-free)}
.lcv-row.lcv-c-messages,.lcv-row.lcv-c-tools,.lcv-row.lcv-c-rules,.lcv-row.lcv-c-files,.lcv-row.lcv-c-skills,.lcv-row.lcv-c-reserve,.lcv-row.lcv-c-free{background:none}
.lcv-row.lcv-c-messages>i{background:var(--lcv-messages)}.lcv-row.lcv-c-tools>i{background:var(--lcv-tools)}.lcv-row.lcv-c-rules>i{background:var(--lcv-rules)}.lcv-row.lcv-c-files>i{background:var(--lcv-files)}.lcv-row.lcv-c-skills>i{background:var(--lcv-skills)}.lcv-row.lcv-c-reserve>i{background:repeating-linear-gradient(135deg,var(--lcv-reserve) 0 2px,transparent 2px 4px);box-shadow:inset 0 0 0 1px var(--lcv-reserve)}.lcv-row.lcv-c-free>i{background:transparent;box-shadow:inset 0 0 0 1px var(--lcv-reserve)}
.lcv-row.lcv-c-free,.lcv-row.lcv-c-reserve{color:var(--lcv-muted)}
.lcv-note{display:block;margin-top:12px;padding-top:10px;border-top:1px solid rgba(119,107,136,.14);font-size:11px;line-height:1.5}.lcv-note:empty{display:none}
.lcv-actions{margin-top:10px}.laolao-context-viewer__compact{display:block;width:100%;height:32px;border:1px solid rgba(184,99,136,.24);border-radius:10px;background:rgba(255,255,255,.78);color:inherit;font:500 12px/1 inherit;cursor:pointer;transition:background .16s ease,border-color .16s ease}.laolao-context-viewer__compact:hover:not(:disabled){background:#fff;border-color:rgba(205,91,141,.38)}.laolao-context-viewer__compact:disabled{cursor:default;opacity:.6}
.laolao-context-viewer__popover :is(button):focus-visible{outline:2px solid rgba(207,66,130,.45);outline-offset:1px}
html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover{--lcv-muted:#a99bb0;--lcv-reserve:rgba(220,205,230,.3);--lcv-free:rgba(255,255,255,.08)}
html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover .lcv-muted,html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover .lcv-row.lcv-c-free span,html[data-pinkie-night]:not(#_n) .laolao-context-viewer__popover .lcv-row.lcv-c-reserve span{color:var(--lcv-muted)!important}
html[data-pinkie-night]:not(#_n) .lcv-note{border-top-color:rgba(255,255,255,.08)}
@media(prefers-reduced-motion:reduce){.lcv-bar i,.laolao-context-viewer__compact{transition:none}.laolao-context-viewer__popover.is-floating{animation:none}}
.agent-chat__composer-meta:has(> .laolao-context-viewer) > .context-usage{display:none!important}
.compaction-indicator--active:not(.laolao-compaction-notice),.compaction-indicator--complete:not(.laolao-compaction-notice){display:none!important}
.pinkie-chat-compaction:empty{display:none}
.laolao-compaction-notice{--memory-ink:#2c2945;--memory-muted:#7a7590;--memory-glint:#2f7bff;display:grid;grid-template-columns:minmax(0,1fr) auto auto minmax(0,1fr);grid-template-areas:"art art art art" ". copy time ." "note note note note";column-gap:8px;align-items:center;box-sizing:border-box;width:min(640px,calc(100% - 32px));max-width:100%;margin:12px auto 14px;padding:0;border:0;background:none;box-shadow:none;color:var(--memory-ink);overflow:hidden}
.laolao-compaction-notice__icon{grid-area:art;display:block;position:relative;width:100%;height:34px;color:var(--memory-ink);text-align:center;line-height:34px;font-size:11px;letter-spacing:.06em;opacity:.55}
.laolao-compaction-notice__copy{grid-area:copy;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600;line-height:20px;letter-spacing:.02em}
.laolao-compaction-notice:is([data-phase="active"],[data-phase="retrying"]) .laolao-compaction-notice__copy{background-image:linear-gradient(105deg,var(--memory-ink) 0 40%,var(--memory-glint) 50%,var(--memory-ink) 60% 100%);background-size:250% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:pinkie-memory-sheen 2.8s linear infinite}
.laolao-compaction-notice__elapsed{grid-area:time;font-size:11px;line-height:20px;color:var(--memory-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.laolao-compaction-notice__elapsed:not(:empty)::before{content:"\\00b7";margin-right:8px;opacity:.6}
.laolao-compaction-notice__elapsed:empty{display:none}
.laolao-compaction-notice:has(.laolao-compaction-notice__elapsed:empty) .laolao-compaction-notice__copy{grid-column:2 / 4;text-align:center}
.laolao-compaction-notice__note{grid-area:note;min-width:0;font-size:11px;line-height:17px;color:var(--memory-muted);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.laolao-compaction-notice__note:empty{display:none}
.laolao-compaction-notice[data-phase="failed"]{--memory-ink:#8a5d2c;--memory-muted:#9a7a5a}
html:is([data-pinkie-night],[data-theme-mode="dark"]) .laolao-compaction-notice{--memory-ink:#e9eeff;--memory-muted:#9aa2c0;--memory-glint:#8ccaff}
html:is([data-pinkie-night],[data-theme-mode="dark"]) .laolao-compaction-notice[data-phase="failed"]{--memory-ink:#e8c08f;--memory-muted:#b89d7e}
@keyframes pinkie-memory-sheen{from{background-position:130% 0}to{background-position:-130% 0}}
@media(max-width:640px){.laolao-compaction-notice{width:calc(100% - 24px);margin:10px 12px 12px}}
@media(prefers-reduced-motion:reduce){.laolao-compaction-notice *{animation:none!important}.laolao-compaction-notice .laolao-compaction-notice__copy{-webkit-text-fill-color:currentColor;background:none}}
.chat-divider{margin:6px 8px!important}.chat-divider__rule{gap:8px!important;min-height:15px}.chat-divider__label{color:#a34b72!important;font-size:10.5px!important;letter-spacing:.025em;line-height:1.35;white-space:nowrap}.chat-divider__line{opacity:.45}.chat-divider__details{display:none!important}
`;
