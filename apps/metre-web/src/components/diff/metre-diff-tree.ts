// Left-hand file tree for the diff review panel: pure presentation over the
// tree produced by diff-tree-store. No gateway access, no global state.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { DiffTreeNode } from "./diff-tree-store.ts";
import type { DiffFileStatus } from "./diff-parser.ts";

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
      flex: 0 0 auto;
      width: 12px;
      color: inherit;
      font-size: 12px;
      line-height: 1;
      text-align: center;
    }
    .row:hover {
      background: var(--metre-sidebar-hover);
    }
    .row[aria-current="true"] {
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

  override render(): TemplateResult {
    return html`<ul role="tree" aria-label="改动文件">
      ${this.nodes.map((node) => this.renderNode(node, 0))}
    </ul>`;
  }

  private renderNode(node: DiffTreeNode, depth: number): TemplateResult {
    const indent = 8 + depth * 14;
    if (node.kind === "directory") {
      const open = !this.collapsed.has(node.key);
      return html`<li role="none">
        <button
          type="button"
          class="row"
          role="treeitem"
          aria-expanded=${open ? "true" : "false"}
          style=${`padding-left:${indent}px`}
          @click=${() => this.toggleDirectory(node.key)}
        >
          <span class="chevron" aria-hidden="true">${open ? "▾" : "▸"}</span>
          <span class="name">${node.name}</span>
        </button>
        ${open
          ? html`<ul role="group">
              ${node.children.map((child) => this.renderNode(child, depth + 1))}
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
        title=${node.key}
        @click=${() => this.onSelect(node.key)}
      >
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
