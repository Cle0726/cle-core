// Right-hand unified code diff view: renders one file's hunks as a two-column
// (old/new line number) diff. Pure presentation over DiffFile; no gateway
// access, no global state, zero third-party deps.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import { repeat } from "lit/directives/repeat.js";
import type { DiffFile, DiffLine } from "./diff-parser.ts";

const noHunkText: Record<DiffFile["status"], string> = {
  added: "已新增文件，未显示文本差异。",
  deleted: "已删除文件，未显示文本差异。",
  modified: "未显示文本差异。",
  renamed: "纯改名，无内容改动。",
};

@customElement("metre-diff-view")
export class MetreDiffView extends LitElement {
  @property({ attribute: false }) file: DiffFile | null = null;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-mono);
      font-size: 13px;
      line-height: 1.55;
      background: var(--metre-card);
      color: var(--metre-text);
    }
    .empty {
      display: grid;
      place-items: center;
      height: 100%;
      color: var(--metre-muted);
      font-family: var(--metre-sans);
      padding: 24px;
    }
    .path-header {
      padding: 10px 12px;
      border-bottom: 1px solid var(--metre-line);
      font-family: var(--metre-sans);
      font-size: 13px;
      color: var(--metre-text);
      background: var(--metre-sidebar);
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: baseline;
    }
    .path-header span {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .old-path {
      color: var(--metre-muted);
      text-decoration: line-through;
    }
    .binary-note,
    .no-hunks-note {
      padding: 16px;
      color: var(--metre-muted);
      font-family: var(--metre-sans);
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    tr.hunk-header td {
      background: var(--metre-sidebar);
      color: var(--metre-muted);
      padding: 4px 12px;
      border-bottom: 1px solid var(--metre-line);
      font-family: var(--metre-sans);
      font-size: 12px;
    }
    td.lineno {
      width: 1%;
      min-width: 40px;
      text-align: right;
      color: var(--metre-muted);
      user-select: none;
      padding: 0 8px;
      border-right: 1px solid var(--metre-line);
      white-space: nowrap;
    }
    td.content {
      padding: 0 8px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    tr.add td.content,
    tr.add td.lineno {
      background: color-mix(in srgb, var(--metre-v2) 8%, var(--metre-card));
    }
    tr.del td.content,
    tr.del td.lineno {
      background: color-mix(in srgb, var(--metre-danger) 8%, var(--metre-card));
    }
    tr.add td.content::before {
      content: "+";
      color: var(--metre-v2);
      margin-right: 4px;
    }
    tr.del td.content::before {
      content: "-";
      color: var(--metre-v4);
      margin-right: 4px;
    }
    tr.context td.content::before {
      content: " ";
      margin-right: 4px;
    }
  `;

  override render(): TemplateResult {
    const file = this.file;
    if (!file) {
      return html`<div class="empty">选一个文件查看差异</div>`;
    }

    return html`
      <div class="path-header">
        ${file.oldPath && file.newPath && file.oldPath !== file.newPath
          ? html`<span class="old-path">${file.oldPath}</span><span>→</span><span>${file.newPath}</span>`
          : html`<span>${file.newPath ?? file.oldPath}</span>`}
      </div>
      ${file.isBinary
        ? html`<p class="binary-note">二进制文件，不显示内容差异。</p>`
        : file.hunks.length === 0
          ? html`<p class=${file.status === "renamed" ? "no-hunks-note rename-note" : "no-hunks-note"}>${noHunkText[file.status]}</p>`
          : html`<table role="table" aria-label="代码差异">
              ${this.renderHunks(file)}
            </table>`}
    `;
  }

  private renderHunks(file: DiffFile) {
    // Preserve text nodes in an unchanged hunk without transferring ranges between files.
    const occurrences = new Map<string, number>();
    const keyFor = (hunk: DiffFile["hunks"][number]) => {
      const coords = hunk.oldStart + ":" + hunk.newStart;
      const occurrence = occurrences.get(coords) ?? 0;
      occurrences.set(coords, occurrence + 1);
      return coords + ":" + occurrence;
    };
    return keyed(
      JSON.stringify([file.oldPath, file.newPath]),
      repeat(file.hunks, keyFor, (hunk) => this.renderHunk(hunk)),
    );
  }

  private renderHunk(hunk: DiffFile["hunks"][number]): TemplateResult {
    // Line numbers shift on insertion. Keep identical rows distinct within this hunk.
    const occurrences = new Map<string, number>();
    const keyFor = (line: DiffLine) => {
      const identity = line.type + ":" + line.content;
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);
      return occurrence + ":" + identity;
    };
    return html`
      <tbody>
        <tr class="hunk-header">
          <td colspan="3">
            @@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@ ${hunk.header}
          </td>
        </tr>
        ${repeat(hunk.lines, keyFor, (line) => this.renderLine(line))}
      </tbody>
    `;
  }

  private renderLine(line: DiffLine): TemplateResult {
    return html`<tr class=${line.type}>
      <td class="lineno">${line.oldLineNo ?? nothing}</td>
      <td class="lineno">${line.newLineNo ?? nothing}</td>
      <td class="content">${line.content}</td>
    </tr>`;
  }
}
