// Thin Lit view for the nested session tree: pure presentation over
// `buildSessionTree`'s output plus this directory's badge rollups. No
// gateway access, no global state, not wired into metre-app.ts yet (lands
// in a later increment per the file-boundary rules for this slice).

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { flattenSessionTree, type SessionTreeNode } from "../../state/session-tree-store.js";
import type { SessionTreeBadgeCounts } from "./session-tree-badges.js";
import { stepSessionTreeFocus, type SessionTreeArrowKey } from "./session-tree-keyboard-nav.js";

const ARROW_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

@customElement("metre-session-tree")
export class MetreSessionTree extends LitElement {
  @property({ attribute: false }) roots: readonly SessionTreeNode[] = [];
  @property({ attribute: false }) badgeCounts: ReadonlyMap<string, SessionTreeBadgeCounts> =
    new Map();
  @property({ attribute: false }) selectedKey: string | null = null;
  @property({ attribute: false }) focusedKey: string | null = null;
  @property({ attribute: false }) onSelect: (key: string) => void = () => {};
  @property({ attribute: false }) onFocusChange: (key: string) => void = () => {};

  static override styles = css`
    :host {
      display: block;
      overflow: auto;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      margin: 0;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 6px;
      width: 100%;
      border: 0;
      border-radius: 8px;
      background: transparent;
      text-align: left;
      padding: 4px 8px;
      cursor: pointer;
      color: var(--metre-text);
      font-size: 13px;
    }
    .row:hover {
      background: var(--metre-sidebar-hover);
    }
    .row[aria-current="true"] {
      background: var(--metre-accent-soft);
      box-shadow: inset 2px 0 0 var(--metre-accent);
    }
    .name {
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .badge {
      flex: 0 0 auto;
      font-size: 10px;
      border-radius: 999px;
      padding: 0 5px;
      line-height: 1.6;
      min-width: 14px;
      text-align: center;
    }
    .badge.running {
      color: var(--metre-v2);
      border: 1px solid var(--metre-v2);
    }
    .badge.pending {
      color: var(--metre-v4);
      border: 1px solid var(--metre-v4);
    }
  `;

  override render(): TemplateResult {
    const flat = flattenSessionTree(this.roots);
    const rovingKey =
      [this.focusedKey, this.selectedKey].find(
        (key) => key !== null && flat.some((node) => node.session.key === key),
      ) ?? flat[0]?.session.key ?? null;
    return html`<ul role="tree" aria-label="会话树" @keydown=${this.handleKeydown}>
      ${repeat(this.roots, (node) => node.session.key, (node) => this.renderNode(node, 0, rovingKey))}
    </ul>`;
  }

  private renderNode(
    node: SessionTreeNode,
    depth: number,
    rovingKey: string | null,
  ): TemplateResult {
    const label = node.session.label || node.session.key;
    const indent = 8 + depth * 14;
    const counts = this.badgeCounts.get(node.session.key);
    return html`<li role="none">
      <button
        type="button"
        class="row"
        role="treeitem"
        data-key=${node.session.key}
        tabindex=${node.session.key === rovingKey ? 0 : -1}
        aria-current=${this.selectedKey === node.session.key}
        aria-level=${depth + 1}
        style=${`padding-left: ${indent}px`}
        title=${node.session.key}
        @click=${() => this.handleSelect(node.session.key)}
        @focus=${() => this.handleFocus(node.session.key)}
      >
        <span class="name">${label}</span>
        ${counts && counts.runningCount > 0
          ? html`<span class="badge running">${counts.runningCount}</span>`
          : nothing}
        ${counts && counts.pendingDescendantCount > 0
          ? html`<span class="badge pending">${counts.pendingDescendantCount}</span>`
          : nothing}
      </button>
      ${node.children.length > 0
        ? html`<ul role="group">
            ${repeat(
              node.children,
              (child) => child.session.key,
              (child) => this.renderNode(child, depth + 1, rovingKey),
            )}
          </ul>`
        : nothing}
    </li>`;
  }

  private handleSelect(key: string): void {
    this.onSelect(key);
  }

  private handleFocus(key: string): void {
    this.onFocusChange(key);
  }

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (!ARROW_KEYS.has(event.key)) {
      return;
    }
    event.preventDefault();
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-key]") : null;
    const currentKey = row?.dataset.key ?? this.focusedKey ?? this.selectedKey ?? null;
    const nextKey = stepSessionTreeFocus(this.roots, currentKey, event.key as SessionTreeArrowKey);
    if (nextKey === null || nextKey === currentKey) {
      return;
    }
    this.onFocusChange(nextKey);
    this.updateComplete.then(() => {
      const next = Array.from(this.renderRoot.querySelectorAll<HTMLElement>("[data-key]")).find(
        (item) => item.dataset.key === nextKey,
      );
      next?.focus();
    });
  };
}
