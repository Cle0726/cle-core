// Composes the diff file tree and diff view into the right-side differential
// review panel (K8-3-FRONTEND-DESIGN §4 L291, scenario `mw-diff-panel` §5.3 #10).
// Pure composition + local selection state; the raw diff text is handed in
// by whatever host wires this panel up (left for a future PR, per the K8-3
// file-boundary rule).

import { LitElement, css, html, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { guard } from "lit/directives/guard.js";
import { live } from "lit/directives/live.js";
import "./metre-diff-tree.ts";
import "./metre-diff-view.ts";
import { parseUnifiedDiff } from "./diff-parser.ts";
import { buildDiffFileTree, flattenDiffFileTree, summarizeDiffFiles } from "./diff-tree-store.ts";

@customElement("metre-diff-panel")
export class MetreDiffPanel extends LitElement {
  /** Raw unified diff text, e.g. the output of `git diff`. */
  @property({ attribute: false }) diffText = "";

  @state() private selectedKey: string | null = null;

  static override styles = css`
    :host {
      display: block;
      container-type: inline-size;
      min-height: 0;
      height: 100%;
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      overflow: hidden;
      background: var(--metre-card);
      box-shadow: 0 1px 2px rgba(27, 26, 24, 0.04);
    }
    .panel {
      display: grid;
      grid-template-columns: clamp(160px, 40%, 240px) minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      height: 100%;
    }
    @container (max-width: 380px) {
      .panel {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto minmax(0, 28%) minmax(0, 1fr);
      }
      .tree-pane {
        border-right: 0;
        border-bottom: 1px solid var(--metre-line);
      }
    }
    /* Panel title row, same geometry as <metre-ensemble-board>'s .board-head. */
    .board-head {
      grid-column: 1 / -1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 12px 14px 12px 18px;
      border-bottom: 1px solid var(--metre-line);
    }
    .board-title {
      margin: 0;
      min-width: 0;
      font: 400 22px/1.2 var(--metre-serif, Georgia, serif);
      color: var(--metre-text, #1b1a18);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .close-btn {
      appearance: none;
      width: 30px;
      height: 30px;
      flex: none;
      display: grid;
      place-items: center;
      border: 0;
      border-radius: 9px;
      background: transparent;
      color: var(--metre-muted, #77736b);
      cursor: pointer;
    }
    .close-btn svg {
      width: 16px;
      height: 16px;
    }
    .close-btn:hover {
      background: var(--metre-hover, #f0eee6);
      color: var(--metre-text, #1b1a18);
    }
    .close-btn:focus-visible {
      outline: 2px solid var(--metre-accent, #2f4bb0);
      outline-offset: 2px;
    }
    .tree-pane {
      border-right: 1px solid var(--metre-line);
      overflow: auto;
      display: flex;
      flex-direction: column;
      background: var(--metre-sidebar);
      padding: 8px;
      gap: 8px;
    }
    .summary {
      padding: 8px 10px;
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      background: var(--metre-card);
      font-size: 12px;
      color: var(--metre-muted);
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .summary .add {
      color: var(--metre-v2);
    }
    .summary .del {
      color: var(--metre-v4);
    }
    .truncated-note {
      padding: 8px 10px;
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      font-size: 12px;
      color: var(--metre-danger);
      background: var(--metre-card);
    }
    .view-pane {
      overflow: auto;
      min-width: 0;
      background: var(--metre-card);
    }
    .view-pane:focus-visible {
      outline: 2px solid var(--metre-accent, #2f4bb0);
      outline-offset: -2px;
    }
  `;

  override render(): TemplateResult {
    const parsed = parseUnifiedDiff(this.diffText);
    const tree = buildDiffFileTree(parsed.files);
    const summary = summarizeDiffFiles(parsed.files);
    const flat = flattenDiffFileTree(tree);

    const selected =
      flat.find((n) => n.kind === "file" && n.key === this.selectedKey)?.file ??
      flat.find((n) => n.kind === "file")?.file ??
      null;
    const visibleKey = selected?.newPath ?? selected?.oldPath ?? null;
    // A file change resets the live scroll offset; a refresh of the same path leaves it alone.
    const previewScrollTop = guard([visibleKey], () => live(0));

    return html`
      <div class="panel">
        <div class="board-head">
          <h2 class="board-title">差异</h2>
          <button
            type="button"
            class="close-btn"
            aria-label="收起差异"
            title="收起"
            @click=${this.handleClose}
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>
        <div class="tree-pane">
          <div class="summary">
            <span>共 ${summary.fileCount} 个文件</span>
            <span class="add">+${summary.totalAdditions}</span>
            <span class="del">-${summary.totalDeletions}</span>
          </div>
          ${parsed.truncated
            ? html`<div class="truncated-note">差异过大，已截断显示。</div>`
            : ""}
          <metre-diff-tree
            .nodes=${tree}
            .selectedKey=${visibleKey}
            .onSelect=${(key: string) => {
              this.selectedKey = key;
            }}
          ></metre-diff-tree>
        </div>
        <div
          class="view-pane"
          role="region"
          aria-label="代码差异"
          tabindex=${selected ? 0 : -1}
          .scrollTop=${previewScrollTop}
        >
          <metre-diff-view .file=${selected}></metre-diff-view>
        </div>
      </div>
    `;
  }

  /** Same close contract as the 总谱 dock: the host's `.workbench-slot` listens for `workbench-close`. */
  private readonly handleClose = (): void => {
    this.dispatchEvent(new CustomEvent("workbench-close", { bubbles: true, composed: true }));
  };
}
