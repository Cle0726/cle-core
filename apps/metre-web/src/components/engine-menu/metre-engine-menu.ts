// Engine/model picker Lit view (K8-3 engine-menu). Thin renderer only: all
// branching on selected/disabled/running/unavailable-hint lives in the pure
// engine-menu-row.ts helper (fully unit tested), and the #842 Escape/focus
// contract lives in EngineMenuController + FocusManager (fully unit tested
// in engine-menu-controller.test.ts, including repaint focus retention via
// its lazy anchor.resolve()). This view has no dedicated test file, matching
// this codebase's existing convention for Lit views (metre-timeline.ts,
// metre-turn-item.ts) in an environment without jsdom.

import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type { FocusManager } from "../../a11y/focus-manager.js";
import { EngineMenuController } from "./engine-menu-controller.js";
import { describeEngineRow, type EngineMenuRow } from "./engine-menu-row.js";
import { selectEngine, selectModel, type EngineMenuState } from "./engine-menu-state.js";

// Same 10x10 chevron as the old composer chip's .pk-eng-chip__caret.
const CARET = svg`<svg class="caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.2 3.8L5 6.5l2.8-2.7"/></svg>`;
// Small metronome mark in front of the model name (baseline model chip).
const ENGINE_LOGO = svg`<svg class="logo" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 14h5.6L9.4 2.5H6.6z"/><path d="M8 11.5l3.2-6.2"/></svg>`;

type TriggerKind = "engine" | "model";

/** Fired when the user picks an engine. `detail.state` is the new menu state. */
export class EngineSelectEvent extends CustomEvent<{ engineId: string; state: EngineMenuState }> {
  static readonly eventName = "engine-select";
  constructor(engineId: string, menuState: EngineMenuState) {
    super(EngineSelectEvent.eventName, { detail: { engineId, state: menuState }, bubbles: true, composed: true });
  }
}

/** Fired when the user picks a model of the currently selected engine. */
export class EngineModelSelectEvent extends CustomEvent<{ modelId: string; state: EngineMenuState }> {
  static readonly eventName = "engine-model-select";
  constructor(modelId: string, menuState: EngineMenuState) {
    super(EngineModelSelectEvent.eventName, { detail: { modelId, state: menuState }, bubbles: true, composed: true });
  }
}

@customElement("metre-engine-menu")
export class MetreEngineMenu extends LitElement {
  /** Required: the shared focus-layer stack (#842 Esc contract owner). */
  @property({ attribute: false }) focusManager!: FocusManager;

  @property({ attribute: false }) menuState: EngineMenuState = {
    engines: [],
    selectedEngineId: null,
    selectedModelId: null,
  };

  @state() private menuOpen = false;

  @query(".trigger") private triggerEl?: HTMLButtonElement;

  @query(".model-chip") private modelTriggerEl?: HTMLButtonElement;

  private controller: EngineMenuController | null = null;

  static override styles = css`
    :host {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      min-width: 0;
    }
    /* Borderless text chips with a trailing caret, like the old composer's
       .pk-eng-chip: 「Metre ⌄」 then 「logo + model ⌄」. */
    .trigger {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
      border: none;
      background: transparent;
      color: var(--metre-muted);
      border-radius: 7px;
      padding: 5px 7px;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      transition: background var(--motion-fast, 120ms) ease;
    }
    .trigger:hover,
    .trigger[aria-expanded="true"] {
      background: var(--metre-sidebar-hover);
      color: var(--metre-text);
    }
    .trigger-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .model-chip {
      max-width: 180px;
    }
    .caret,
    .logo {
      flex: none;
      fill: none;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .caret {
      width: 10px;
      height: 10px;
      stroke-width: 1.4;
    }
    .logo {
      width: 14px;
      height: 14px;
      stroke-width: 1.3;
      color: var(--metre-accent);
    }
    .menu {
      position: absolute;
      top: calc(100% + 4px);
      left: 0;
      min-width: 220px;
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      box-shadow: 0 12px 32px rgba(27, 26, 24, 0.14);
      padding: 6px;
      z-index: 20;
    }
    /* The leading composer slot sits near the viewport bottom. Keep standalone
       menus on their original below-trigger anchor. */
    :host([slot="leading"]) .menu {
      top: auto;
      bottom: calc(100% + 4px);
      box-sizing: border-box;
      max-block-size: min(320px, 45vh);
      overflow-y: auto;
    }
    @supports (height: 1dvh) {
      :host([slot="leading"]) .menu {
        max-block-size: min(320px, 45dvh);
      }
    }
    .row {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      border: none;
      background: transparent;
      color: var(--metre-text);
      text-align: left;
      padding: 6px 10px;
      border-radius: 8px;
      font-size: 13px;
      cursor: pointer;
      transition: background var(--motion-fast, 120ms) ease;
    }
    .row:hover:not([aria-disabled="true"]) {
      background: var(--metre-sidebar-hover);
    }
    .row[aria-checked="true"] {
      background: var(--metre-accent-soft);
      box-shadow: inset 2px 0 0 var(--metre-accent);
      color: var(--metre-accent);
      font-weight: 600;
    }
    .row[aria-disabled="true"] {
      color: var(--metre-muted);
      cursor: not-allowed;
    }
    .unavailable-hint {
      display: block;
      font-size: 11px;
      font-weight: normal;
    }
    .running-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--metre-accent);
      flex: none;
    }
    .models {
      margin: 2px 0 4px 18px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      border-top: 1px solid var(--metre-line);
      padding-top: 4px;
    }
    .model-row {
      border: none;
      background: transparent;
      color: var(--metre-text);
      text-align: left;
      padding: 4px 8px;
      border-radius: 8px;
      font-size: 12px;
      cursor: pointer;
      transition: background var(--motion-fast, 120ms) ease;
    }
    .model-row:hover {
      background: var(--metre-sidebar-hover);
    }
    .model-row[aria-checked="true"] {
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
      font-weight: 600;
    }
  `;

  protected override update(changed: PropertyValues<this>): void {
    const focused = changed.has("menuState") ? this.shadowRoot?.activeElement : null;
    super.update(changed);

    // Lit can move an existing keyed button via insertBefore, losing native
    // focus. Only restore that same live option if focus fell back to the page.
    if (
      focused instanceof HTMLButtonElement &&
      focused.matches(".row, .model-row") &&
      focused.isConnected &&
      !focused.disabled &&
      this.shadowRoot?.contains(focused) &&
      this.ownerDocument.activeElement === this.ownerDocument.body
    ) {
      focused.focus({ preventScroll: true });
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    // Never leave a dangling focus-layer registration behind if this view is
    // torn down while its menu is open.
    this.controller?.close();
  }

  override render(): TemplateResult {
    const selected = this.menuState.engines.find((engine) => engine.id === this.menuState.selectedEngineId);
    const model = selected?.models.find((candidate) => candidate.id === this.menuState.selectedModelId);
    return html`
      <button
        type="button"
        class="trigger"
        data-testid="engine-chip"
        aria-haspopup="menu"
        aria-expanded=${this.menuOpen}
        @click=${() => this.toggleMenu("engine")}
      >
        <span class="trigger-name">${selected ? selected.label : "选择引擎"}</span>${CARET}
      </button>
      ${model
        ? html`<button
            type="button"
            class="trigger model-chip"
            data-testid="model-chip"
            aria-haspopup="menu"
            aria-expanded=${this.menuOpen}
            aria-label="模型：${model.label}"
            title=${model.label}
            @click=${() => this.toggleMenu("model")}
          >
            ${ENGINE_LOGO}<span class="trigger-name">${model.label}</span>${CARET}
          </button>`
        : nothing}
      ${this.menuOpen ? this.renderMenu() : nothing}
    `;
  }

  private renderMenu(): TemplateResult {
    const rows = this.menuState.engines.map((engine) => describeEngineRow(engine, this.menuState));
    return html`<div class="menu" role="menu" aria-label="引擎与模型">${repeat(
      rows,
      (row) => row.id,
      (row) => this.renderEngineRow(row),
    )}</div>`;
  }

  private renderEngineRow(row: EngineMenuRow): TemplateResult {
    const engine = this.menuState.engines.find((candidate) => candidate.id === row.id);
    const showModels = row.selected && engine && engine.models.length > 0;
    return html`
      <button
        type="button"
        class="row"
        role="menuitemradio"
        aria-checked=${row.selected}
        aria-disabled=${row.disabled}
        ?disabled=${row.disabled}
        title=${row.unavailableHint ?? ""}
        @click=${() => this.handleEngineClick(row)}
      >
        <span class="label">${row.label}${row.unavailableHint ? html`<span class="unavailable-hint">${row.unavailableHint}</span>` : nothing}</span>
        ${row.running ? html`<span class="running-dot" aria-label="运行中"></span>` : nothing}
      </button>
      ${showModels && engine ? this.renderModels(engine.models) : nothing}
    `;
  }

  private renderModels(models: EngineMenuState["engines"][number]["models"]): TemplateResult {
    return html`
      <div class="models" role="group">
        ${repeat(
          models,
          (model) => model.id,
          (model) => html`
            <button
              type="button"
              class="model-row"
              role="menuitemradio"
              aria-checked=${this.menuState.selectedModelId === model.id}
              @click=${() => this.handleModelClick(model.id)}
            >
              ${model.label}
            </button>
          `,
        )}
      </div>
    `;
  }

  private toggleMenu(trigger: TriggerKind): void {
    if (this.menuOpen) {
      this.closeMenu();
    } else {
      this.openMenu(trigger);
    }
  }

  private openMenu(trigger: TriggerKind): void {
    if (this.menuOpen) {
      return;
    }
    const controller = this.getController();
    controller.open({
      key: trigger + "-menu-trigger",
      // Resolved lazily at dismiss time so a chip repaint while the menu is
      // open (e.g. the trigger label changing after a selection) is
      // reflected in where focus lands, never the stale node captured here.
      resolve: () => (trigger === "model" ? this.modelTriggerEl ?? this.triggerEl : this.triggerEl) ?? null,
    });
    this.menuOpen = controller.isOpen;
  }

  private closeMenu(): void {
    this.getController().close();
  }

  private handleEngineClick(row: EngineMenuRow): void {
    if (row.disabled) {
      return;
    }
    const next = selectEngine(this.menuState, row.id);
    if (next !== this.menuState) {
      this.menuState = next;
      this.dispatchEvent(new EngineSelectEvent(row.id, next));
    }
  }

  private handleModelClick(modelId: string): void {
    const next = selectModel(this.menuState, modelId);
    if (next !== this.menuState) {
      this.menuState = next;
      this.dispatchEvent(new EngineModelSelectEvent(modelId, next));
    }
  }

  private getController(): EngineMenuController {
    if (!this.controller) {
      this.controller = new EngineMenuController({
        focusManager: this.focusManager,
        onClose: () => {
          this.menuOpen = false;
        },
      });
    }
    return this.controller;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-engine-menu": MetreEngineMenu;
  }
  interface HTMLElementEventMap {
    "engine-select": EngineSelectEvent;
    "engine-model-select": EngineModelSelectEvent;
  }
}
