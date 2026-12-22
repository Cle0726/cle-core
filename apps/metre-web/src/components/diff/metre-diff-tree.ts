// Left-hand file tree for the diff review panel: pure presentation over the
// tree produced by diff-tree-store. No gateway access, no global state.

import { LitElement, css, html, nothing, svg, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type { DiffTreeNode } from "./diff-tree-store.ts";
import type { DiffFileStatus } from "./diff-parser.ts";

// Same chevron-right mark as the thinking block and tool cards: a stroked
// SVG that rotates 90deg to point down when the row is open. A text glyph
// (▾ / ▸) was too small at 12px to read as a triangle.
const CHEVRON = svg`<svg
  viewBox="0 0 12 12"
  width="12"
  height="12"
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linecap="round"
  stroke-linejoin="round"
><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>`;

const STATUS_LABEL: Readonly<Record<DiffFileStatus, string>> = {
  added: "新增",
  deleted: "删除",
  modified: "修改",
  renamed: "改名",
};

const STATUS_CLASS: Readonly<Record<DiffFileStatus, string>> = {
  added: "status-added",
  deleted: "status-deleted",
  modified: "status-modified",
  renamed: "status-renamed",
};

@customElement("metre-diff-tree")
export class MetreDiffTree extends LitElement {
  @property({ attribute: false }) nodes: readonly DiffTreeNode[] = [];
  @property({ attribute: false }) selectedKey: string | null = null;
  @property({ attribute: false }) onSelect: (key: string) => void = () => {};
  @state() private collapsed: ReadonlySet<string> = new Set();

  /** Whether `key` names a file anywhere under this directory node. */
  private containsKey(node: DiffTreeNode, key: string | null): boolean {
    if (!key) {
      return false;
    }
    if (node.kind === "file") {
      return node.key === key;
    }
    return node.children.some((child) => this.containsKey(child, key));
  }

  private toggleDirectory(key: string): void {
    const next = new Set(this.collapsed);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    this.collapsed = next;
  }

  static override styles = css`
    :host {
      display: block;
      overflow: auto;
      background: var(--metre-sidebar);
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
      border: 1px solid transparent;
      border-radius: 8px;
      background: transparent;
      text-align: left;
      padding: 6px 10px;
      cursor: pointer;
      color: var(--metre-text);
      font-family: inherit;
      font-size: 13px;
      box-sizing: border-box;
    }
    .chevron {
      display: flex;
      flex: 0 0 auto;
      width: 12px;
      height: 12px;
      color: inherit;
      transition: transform var(--motion-fast, 120ms) ease;
    }
    .chevron.open {
      transform: rotate(90deg);
    }
    /* File rows keep an empty chevron slot so their names sit one level in
       from the parent directory's name. */
    .chevron-slot {
      flex: 0 0 auto;
      width: 12px;
      height: 12px;
    }
    .row:hover {
      background: var(--metre-sidebar-hover);
    }
    .row[aria-current="true"],
    .row[data-contains-current="true"] {
      background: var(--metre-accent-soft);
      border-color: var(--metre-line);
      box-shadow: inset 2px 0 0 var(--metre-accent);
    }
    .name {
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .stat {
      font-family: var(--metre-mono);
      font-size: 11px;
      flex: 0 0 auto;
    }
    .stat .add {
      color: var(--metre-v2);
    }
    .stat .del {
      color: var(--metre-v4);
    }
    .badge {
      flex: 0 0 auto;
      font-size: 10px;
      border-radius: 999px;
      padding: 1px 6px;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-card);
    }
    .status-added {
      color: var(--metre-v2);
      border-color: var(--metre-v2);
    }
    .status-deleted {
      color: var(--metre-v4);
      border-color: var(--metre-v4);
    }
    .status-renamed {
      color: var(--metre-v1);
      border-color: var(--metre-v1);
    }
    .status-modified {
      color: var(--metre-muted);
    }
  `;

  private onRowArrow(event: KeyboardEvent): void {
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    if (
      (!horizontal && event.key !== "ArrowDown" && event.key !== "ArrowUp") ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    const current = event.target;
    if (!(current instanceof HTMLButtonElement) || current !== this.shadowRoot?.activeElement) {
      return;
    }
    // Only rendered rows participate: descendants of a collapsed directory are absent.
    const rows = Array.from(
      this.renderRoot.querySelectorAll<HTMLButtonElement>('button[role="treeitem"]'),
    );
    const at = rows.indexOf(current);
    if (at < 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!horizontal) {
      rows[at + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
      return;
    }

    const directory = current.dataset.directoryKey;
    if (event.key === "ArrowRight") {
      if (directory === undefined) {
        return;
      }
      if (this.collapsed.has(directory)) {
        this.toggleDirectory(directory);
      } else {
        current.nextElementSibling?.querySelector<HTMLButtonElement>('button[role="treeitem"]')?.focus();
      }
    } else if (directory !== undefined && !this.collapsed.has(directory)) {
      this.toggleDirectory(directory);
    } else {
      // A nested group immediately follows its directory button. Root rows have no parent.
      const parent = current.closest('ul[role="group"]')?.previousElementSibling;
      if (parent instanceof HTMLButtonElement) {
        parent.focus();
      }
    }
  }

  override render(): TemplateResult {
    return html`<ul role="tree" aria-label="改动文件" @keydown=${this.onRowArrow}>
      ${this.renderNodes(this.nodes, 0)}
    </ul>`;
  }

  private renderNodes(nodes: readonly DiffTreeNode[], depth: number) {
    // A refreshed patch may insert a sibling before the focused row. Preserve the
    // actual button by path and kind (a file and directory may share one path).
    return repeat(nodes, (node) => `${node.kind}:${node.key}`, (node) => this.renderNode(node, depth));
  }

  private renderNode(node: DiffTreeNode, depth: number): TemplateResult {
    const indent = 8 + depth * 14;
    if (node.kind === "directory") {
      const open = !this.collapsed.has(node.key);
      // A collapsed directory holding the selected file keeps the current-row
      // highlight so the file stays visible in the tree.
      const containsCurrent = !open && this.containsKey(node, this.selectedKey);
      return html`<li role="none">
        <button
          type="button"
          class="row"
          role="treeitem"
          aria-expanded=${open ? "true" : "false"}
          data-directory-key=${node.key}
          data-contains-current=${containsCurrent ? "true" : "false"}
          style=${`padding-left:${indent}px`}
          @click=${() => this.toggleDirectory(node.key)}
        >
          <span class="chevron ${open ? "open" : ""}" aria-hidden="true">${CHEVRON}</span>
          <span class="name">${node.name}</span>
        </button>
        ${open
          ? html`<ul role="group">
              ${this.renderNodes(node.children, depth + 1)}
            </ul>`
          : nothing}
      </li>`;
    }
    const file = node.file;
    return html`<li role="none">
      <button
        type="button"
        class="row file-row"
        role="treeitem"
        aria-current=${this.selectedKey === node.key}
        style=${`padding-left:${indent}px`}
        aria-label=${file
          ? `${node.key}，${STATUS_LABEL[file.status]}，+${file.additions} -${file.deletions}`
          : node.key}
        title=${node.key}
        @click=${() => this.onSelect(node.key)}
      >
        <span class="chevron-slot" aria-hidden="true"></span>
        <span class="name">${node.name}</span>
        ${file
          ? html`<span class="stat">
              <span class="add">+${file.additions}</span>
              <span class="del">-${file.deletions}</span>
            </span>`
          : nothing}
        ${file && file.status !== "modified"
          ? html`<span class="badge ${STATUS_CLASS[file.status]}">${STATUS_LABEL[file.status]}</span>`
          : nothing}
      </button>
    </li>`;
  }
}
