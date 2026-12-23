// Lightweight attachment tray for the Metre composer (dispatched K8-3 slice, scoped to
// `apps/metre-web/src/components/attachments/`): renders the entries produced by
// `../../state/attachment-state.ts` as a row of removable chips, grouped by nothing more
// than insertion order, with each chip's kind label and sanitized display name. All
// classification, cap enforcement, dedup, and sanitization logic lives in the state
// module; this component only renders that model and forwards the user's remove intent
// as a `CustomEvent`, so it stays a thin, declarative view and the branching stays
// unit-testable without a DOM.
//
// Scope note: this file and its sibling state module are the full extent of this PR. It
// is intentionally not wired into `metre-app.ts`, the composer, or any other K8-3
// surface -- that integration lands with later K8-3 composer work.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import {
  ATTACHMENT_KIND_LABEL,
  INITIAL_ATTACHMENT_MODEL,
  type AttachmentEntry,
  type AttachmentModel,
} from "../../state/attachment-state.js";

export interface AttachmentRemovedEventDetail {
  readonly id: string;
}

@customElement("metre-attachment-tray")
export class MetreAttachmentTray extends LitElement {
  @property({ type: Boolean }) disabled = false;
  @property({ attribute: false }) model: AttachmentModel = INITIAL_ATTACHMENT_MODEL;

  static override styles = css`
    :host {
      display: block;
    }
    .tray {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 6px 0;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 220px;
      padding: 4px 6px 4px 10px;
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      background: var(--metre-card);
      font-family: var(--metre-sans);
      font-size: 12px;
      line-height: 1.4;
    }
    .kind {
      flex: 0 0 auto;
      color: var(--metre-accent);
      font-weight: 600;
    }
    .name {
      flex: 1 1 auto;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .detail {
      flex: 0 0 auto;
      white-space: nowrap;
    }
    .remove {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      padding: 0;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: inherit;
      font: inherit;
      cursor: pointer;
      transition: background var(--motion-fast, 160ms) ease;
    }
    .remove:hover,
    .remove:focus-visible {
      background: var(--metre-accent-soft);
      outline: none;
    }
  `;

  private detailFor(entry: AttachmentEntry): string {
    const sameName = this.model.entries.filter((other) => other.displayName === entry.displayName);
    if (sameName.length < 2) {
      return "";
    }
    // Distinct raw filenames can also sanitize to the same display name and size.
    const sameSize = sameName.filter((other) => other.file.size === entry.file.size);
    const ordinal = sameSize.length > 1 ? ` · ${sameSize.indexOf(entry) + 1}/${sameSize.length}` : "";
    return `${entry.file.size} B${ordinal}`;
  }

  private handleRemoveClick(id: string): void {
    this.dispatchEvent(
      new CustomEvent<AttachmentRemovedEventDetail>("attachment-removed", {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    const previous = changed.get("model");
    const focused = this.shadowRoot?.activeElement;
    if (!previous || !focused || this.model.entries.length === 0) {
      return;
    }
    const buttons = [...this.renderRoot.querySelectorAll<HTMLButtonElement>(".remove")];
    const index = buttons.findIndex((button) => button === focused);
    if (index < 0) {
      return;
    }
    const remaining = new Set(this.model.entries.map((entry) => entry.file.id));
    if (remaining.has(previous.entries[index]!.file.id)) {
      return;
    }
    // The focused chip itself disappeared. Hand focus to its next surviving
    // neighbor (or the previous one at the end) before Lit removes the node.
    const next = previous.entries.findIndex((entry, i) => i > index && remaining.has(entry.file.id));
    const neighbor = next >= 0 ? next : previous.entries.findLastIndex((entry) => remaining.has(entry.file.id));
    buttons[neighbor]?.focus();
  }

  override render(): TemplateResult | typeof nothing {
    if (this.model.entries.length === 0) {
      return nothing;
    }
    return html`
      <div class="tray" role="list" aria-label="附件">
        ${repeat(
          this.model.entries,
          (entry) => entry.file.id,
          (entry) => {
            const detail = this.detailFor(entry);
            const label = detail ? `${entry.displayName}（${detail}）` : entry.displayName;
            return html`
              <span class="chip" role="listitem">
                <span class="kind">${ATTACHMENT_KIND_LABEL[entry.kind]}</span>
                <span class="name" title=${label}>${entry.displayName}</span>
                ${detail ? html`<span class="detail">${detail}</span>` : nothing}
                <button
                  type="button"
                  class="remove"
                  ?disabled=${this.disabled}
                  aria-label=${`移除附件 ${label}`}
                  @keydown=${(event: KeyboardEvent) => {
                    // Focus follows removal. A held Enter must not delete the next file.
                    if (event.key === "Enter" && event.repeat) {
                      event.preventDefault();
                    }
                  }}
                  @click=${() => this.handleRemoveClick(entry.file.id)}
                >
                  ×
                </button>
              </span>
            `;
          },
        )}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-attachment-tray": MetreAttachmentTray;
  }
}
