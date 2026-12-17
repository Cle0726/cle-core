// Thin Lit view over model-selector-state.ts (K8-3 model-selector slice).
//
// Renders grouped/filtered model entries and forwards every interaction
// (select, toggle-favorite, keyword change) back to the caller via events --
// this component owns no model list or favorites state itself, same rule
// as metre-notification-center.ts. Arrow-key navigation is handled locally
// (it is pure UI focus movement, not application state) by delegating to
// stepModelSelection and dispatching a selection event for the resolved id.

import { LitElement, css, html, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import {
  buildModelSelectorGroups,
  describeModelCapability,
  flattenModelSelectorGroupIds,
  stepModelSelection,
  type ModelSelectorEntry,
} from "./model-selector-state.js";

export interface ModelSelectDetail {
  readonly id: string;
}

export interface ModelFavoriteToggleDetail {
  readonly id: string;
}

export interface ModelKeywordChangeDetail {
  readonly keyword: string;
}

@customElement("metre-model-selector")
export class MetreModelSelector extends LitElement {
  @property({ attribute: false }) entries: readonly ModelSelectorEntry[] = [];

  @property({ attribute: false }) favorites: ReadonlySet<string> = new Set();

  @property({ type: String }) keyword = "";

  @property({ type: String, attribute: "selected-id" }) selectedId: string | null = null;

  static override styles = css`
    :host {
      display: block;
    }
    .search {
      padding: 6px 8px;
      border-bottom: 1px solid var(--metre-line);
    }
    .search input {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      padding: 6px 10px;
      background: var(--metre-sidebar);
      color: var(--metre-text);
      font: inherit;
    }
    .search input::placeholder {
      color: var(--metre-muted);
    }
    .empty {
      padding: 16px;
      color: var(--metre-muted);
      text-align: center;
    }
    .group-label {
      padding: 6px 12px 2px;
      font-size: 12px;
      color: var(--metre-muted);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 8px;
      cursor: pointer;
      transition: background var(--motion-fast, 120ms) ease;
    }
    li:hover:not([aria-selected="true"]) {
      background: var(--metre-sidebar-hover);
    }
    li[aria-selected="true"] {
      background: var(--metre-accent-soft);
      box-shadow: inset 2px 0 0 var(--metre-accent);
      color: var(--metre-accent);
    }
    .name {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tags {
      display: flex;
      gap: 4px;
      flex-shrink: 0;
    }
    .tag {
      font-size: 11px;
      color: var(--metre-muted);
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      padding: 0 8px;
      background: var(--metre-sidebar);
    }
    .favorite {
      border: none;
      background: transparent;
      cursor: pointer;
      color: var(--metre-muted);
      flex-shrink: 0;
    }
    .favorite[aria-pressed="true"] {
      color: var(--metre-accent);
    }
  `;

  override render(): TemplateResult {
    const groups = buildModelSelectorGroups(this.entries, this.favorites, this.keyword);
    return html`
      <div class="search">
        <input
          type="text"
          placeholder="筛选模型"
          .value=${this.keyword}
          @input=${(event: Event) => this.handleKeywordInput(event)}
          @keydown=${(event: KeyboardEvent) => this.handleKeydown(event)}
        />
      </div>
      ${groups.length === 0
        ? html`<div class="empty">无匹配模型</div>`
        : repeat(
            groups,
            (group) => group.id,
            (group) => this.renderGroup(group),
          )}
    `;
  }

  private renderGroup(group: {
    readonly id: string;
    readonly label: string;
    readonly entries: readonly ModelSelectorEntry[];
  }): TemplateResult {
    return html`
      <div>
        <div class="group-label">${group.label}</div>
        <ul role="listbox" aria-label=${group.label}>
          ${repeat(group.entries, (entry) => entry.id, (entry) => this.renderEntry(entry))}
        </ul>
      </div>
    `;
  }

  private renderEntry(entry: ModelSelectorEntry): TemplateResult {
    const favorited = this.favorites.has(entry.id);
    return html`
      <li
        role="option"
        aria-selected=${entry.id === this.selectedId}
        @click=${() => this.handleSelect(entry.id)}
      >
        <button
          type="button"
          class="favorite"
          aria-pressed=${favorited}
          aria-label="收藏"
          @click=${(event: Event) => this.handleToggleFavorite(event, entry.id)}
        >
          ${favorited ? "★" : "☆"}
        </button>
        <span class="name">${entry.displayName}</span>
        <span class="tags">
          ${entry.capabilities.map(
            (tag) => html`<span class="tag">${describeModelCapability(tag)}</span>`,
          )}
        </span>
      </li>
    `;
  }

  private handleKeywordInput(event: Event): void {
    const keyword = (event.target as HTMLInputElement).value;
    this.dispatchEvent(
      new CustomEvent<ModelKeywordChangeDetail>("model-keyword-change", {
        detail: { keyword },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || isImeEvent(event)) {
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    event.preventDefault();
    const groups = buildModelSelectorGroups(this.entries, this.favorites, this.keyword);
    const visibleIds = flattenModelSelectorGroupIds(groups);
    const direction = event.key === "ArrowDown" ? "next" : "previous";
    const nextId = stepModelSelection(visibleIds, this.selectedId, direction);
    if (nextId !== null) {
      this.handleSelect(nextId);
    }
  }

  private handleSelect(id: string): void {
    this.dispatchEvent(
      new CustomEvent<ModelSelectDetail>("model-select", {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleToggleFavorite(event: Event, id: string): void {
    event.stopPropagation();
    this.dispatchEvent(
      new CustomEvent<ModelFavoriteToggleDetail>("model-favorite-toggle", {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }
}
