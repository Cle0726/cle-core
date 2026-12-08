// Composes the diff file tree and diff view into the right-side differential
// review panel (K8-3-FRONTEND-DESIGN §4 L291, scenario `mw-diff-panel` §5.3 #10).
// Pure composition + local selection state; the raw diff text is handed in
// by whatever host wires this panel up (left for a future PR, per the K8-3
// file-boundary rule).

import { LitElement, css, html, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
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
      display: grid;
      grid-template-columns: 240px 1fr;
      min-height: 0;
      height: 100%;
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      overflow: hidden;
      background: var(--metre-card);
      box-shadow: 0 1px 2px rgba(27, 26, 24, 0.04);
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

    return html`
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
          .selectedKey=${selected ? (selected.newPath ?? selected.oldPath) : null}
          .onSelect=${(key: string) => {
            this.selectedKey = key;
          }}
        ></metre-diff-tree>
      </div>
      <div class="view-pane">
        <metre-diff-view .file=${selected}></metre-diff-view>
      </div>
    `;
  }
}
