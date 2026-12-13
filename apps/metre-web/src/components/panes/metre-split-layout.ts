// Shell component for the main/panel split (K8-3 PR-4).
// Hosts a slotted main area plus an optional right panel: docks the panel at
// >=920px (draggable, persisted width) or renders it as a floating overlay
// below the topbar at narrower widths (#834 geometry guard). All layout math
// lives in pane-split-store.ts; this component only wires DOM events to it.
//
// No ResizeObserver: the host measures its own room (e.g. via a window
// resize listener already owned by the page shell) and passes it in through
// the `room` property, keeping this component a pure function of its inputs
// for testing. No window globals, no third-party brand names.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import {
  applyDragDelta,
  computeSplitLayout,
  defaultPanelWidth,
  readSavedPanelWidth,
  writeSavedPanelWidth,
  type SplitMode,
} from "./pane-split-store.ts";

/** Fired when the panel should close (Esc pressed while the panel has focus, or the overlay backdrop is activated). The host decides whether/how to close -- this component never mutates its own `panelOpen`. */
export class MetrePanelCloseEvent extends Event {
  static readonly type = "metre-panel-close";
  constructor() {
    super(MetrePanelCloseEvent.type, { bubbles: true, composed: true });
  }
}

function readStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

@customElement("metre-split-layout")
export class MetreSplitLayout extends LitElement {
  /** Current available room width in CSS px. Supplied by the host; this component never measures the DOM itself. */
  @property({ type: Number }) room = 1440;

  /** Whether the right panel should be shown at all. */
  @property({ type: Boolean, attribute: "panel-open" }) panelOpen = false;

  @state() private panelWidth = defaultPanelWidth(this.room);
  @state() private dragging = false;

  private dragStartX = 0;
  private dragStartWidth = 0;

  override connectedCallback(): void {
    super.connectedCallback();
    const saved = readSavedPanelWidth(readStorage());
    this.panelWidth = computeSplitLayout(this.room, saved).panelWidth;
  }

  static override styles = css`
    :host {
      display: grid;
      position: relative;
      min-height: 0;
      height: 100%;
    }
    :host([data-mode="dock"]) {
      grid-template-columns: 1fr var(--metre-panel-w, 0px) auto;
    }
    :host([data-mode="overlay"]) {
      grid-template-columns: 1fr;
    }
    .main {
      min-width: 0;
      overflow: auto;
    }
    .handle {
      width: 6px;
      cursor: col-resize;
      background: transparent;
      touch-action: none;
    }
    .handle:hover,
    .handle[data-dragging="true"] {
      background: var(--metre-accent-soft, rgba(0, 0, 0, 0.08));
    }
    .panel-dock {
      min-width: 0;
      overflow: auto;
      border-left: 1px solid var(--metre-line, #e4e2dc);
    }
    .panel-overlay {
      position: absolute;
      top: var(--topbar-h, 0px);
      right: 0;
      bottom: 0;
      left: 0;
      z-index: 60;
      overflow: auto;
      background: var(--metre-surface, #fff);
    }
  `;

  private onHandlePointerDown(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    this.dragging = true;
    this.dragStartX = event.clientX;
    this.dragStartWidth = this.panelWidth;
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
  }

  private onHandlePointerMove(event: PointerEvent): void {
    if (!this.dragging) {
      return;
    }
    const delta = event.clientX - this.dragStartX;
    this.panelWidth = applyDragDelta(this.room, this.dragStartWidth, delta);
  }

  private onHandlePointerUp(event: PointerEvent): void {
    if (!this.dragging) {
      return;
    }
    this.dragging = false;
    writeSavedPanelWidth(readStorage(), this.panelWidth);
    const handle = event.currentTarget as HTMLElement;
    if (handle.hasPointerCapture(event.pointerId)) {
      handle.releasePointerCapture(event.pointerId);
    }
  }

  private onHandleDoubleClick(): void {
    this.panelWidth = defaultPanelWidth(this.room);
    writeSavedPanelWidth(readStorage(), this.panelWidth);
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.panelOpen && !event.defaultPrevented && !isImeEvent(event)) {
      event.stopPropagation();
      this.dispatchEvent(new MetrePanelCloseEvent());
    }
  }

  override render(): TemplateResult {
    const layout = computeSplitLayout(this.room, this.panelWidth);
    const mode: SplitMode = this.panelOpen ? layout.mode : "dock";
    this.setAttribute("data-mode", mode);
    this.style.setProperty("--metre-panel-w", `${layout.panelWidth}px`);

    const panel =
      this.panelOpen && mode === "dock"
        ? html`
            <div
              class="handle"
              data-dragging=${this.dragging}
              role="separator"
              aria-orientation="vertical"
              aria-label="调整副栏宽度"
              tabindex="0"
              @pointerdown=${this.onHandlePointerDown}
              @pointermove=${this.onHandlePointerMove}
              @pointerup=${this.onHandlePointerUp}
              @dblclick=${this.onHandleDoubleClick}
            ></div>
            <div class="panel-dock" @keydown=${this.onKeydown}>
              <slot name="panel"></slot>
            </div>
          `
        : this.panelOpen && mode === "overlay"
          ? html`
              <div class="panel-overlay" role="complementary" @keydown=${this.onKeydown}>
                <slot name="panel"></slot>
              </div>
            `
          : nothing;

    return html`
      <div class="main"><slot></slot></div>
      ${panel}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-split-layout": MetreSplitLayout;
  }
}
