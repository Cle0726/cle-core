// K8-3 PR-3: 整像素居中审批 Modal（主卡 + 多条排队 + 子会话上浮标识）。
// 原生 <dialog> 居中，天然整像素，无需 Shadow DOM adoptedStyleSheets 补丁。
//
// 设计契约：
//  - 零品牌词、零 !important、零新 MutationObserver。
//  - 只消费 ApprovalController 产出的 ApprovalQueue（纯投影），组件自身不拼装队列顺序。
//  - 一次只操作一条（主卡），操作期间禁用该行按钮，失败时行内提示，不中断其余队列。
//  - 取消支持可选 reason（持久化进 record.resolution.reason），对齐 96eab776。

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import type { ApprovalActionResult, ApprovalController } from "./approval-controller.ts";
import type { ApprovalQueue, ApprovalQueueItem } from "./approval-queue-store.ts";
import type { AskAnswerDetail } from "./metre-ask-card.ts";
import "./metre-ask-card.ts";

type ActionKind = "resolve" | "cancel";

function sourceLabel(source: ApprovalQueueItem["source"]): string {
  switch (source) {
    case "exec_approval":
      return "命令执行审批";
    case "session_action_approval":
      return "会话操作审批";
    case "user_question":
      return "提问";
  }
}

/** Formats the child-thread pill label without duplicating an existing `子会话：` prefix. */
export function formatDescendantBadge(childTitle?: string): string {
  const trimmed = childTitle?.trim() ?? "";
  if (!trimmed) {
    return "子会话";
  }
  if (trimmed.startsWith("子会话：") || trimmed.startsWith("子会话:")) {
    return trimmed;
  }
  return `子会话：${trimmed}`;
}

/**
 * Derives the allowlist pattern "始终允许" would persist for an exec_approval item:
 * the structured payload's first argv token when present, else the first
 * whitespace-delimited token of its command/preview text. Returns null when no
 * command text is present at all, so the button never offers a pattern it cannot
 * actually bind to a future command.
 */
export function resolveAlwaysAllowPattern(item: ApprovalQueueItem): string | null {
  if (item.source !== "exec_approval") {
    return null;
  }
  const payload = item.payload;
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const argv = record.commandArgv;
    if (Array.isArray(argv) && typeof argv[0] === "string" && argv[0].trim()) {
      return argv[0].trim();
    }
  }
  const text = formatApprovalPayload(payload);
  const firstToken = text.trim().split(/\s+/)[0];
  return firstToken ? firstToken : null;
}

/** Extracts human-readable approval card text from structured gateway payloads before JSON fallback. */
export function formatApprovalPayload(payload: unknown): string {
  if (typeof payload === "string") {
    return payload;
  }
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    for (const key of ["command", "summary", "description", "text", "action", "question"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return value.trim();
      }
    }
  }
  try {
    return JSON.stringify(payload ?? {});
  } catch {
    return "";
  }
}

// The gateway's native exec bridge marks the queued request and carries its
// redacted command text. Match the request identity and use only that same
// display field as the primary card, never the raw-payload fallbacks.
function queuedNativeCommandPreview(item: ApprovalQueueItem): string {
  const payload = item.payload;
  if (item.source !== "exec_approval" || !payload || typeof payload !== "object") {
    return "";
  }
  const record = payload as Record<string, unknown>;
  return record.approvalKind === "exec" &&
    record.approvalId === item.id &&
    typeof record.command === "string"
    ? record.command.trim()
    : "";
}

/**
 * The backend's only enforced ask_user contract is `{ question: string,
 * options: unknown[] }` (see cle-core src/gateway/thread-runtime.ts
 * parseAskToolResult/ParsedAskRecord) -- no multiSelect/allowFreeText
 * flags exist, so this reads only those two fields and never assumes more.
 */
interface AskUserPayload {
  readonly question: string;
  readonly options: readonly string[];
}

function asAskUserPayload(payload: unknown): AskUserPayload | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const record = payload as { question?: unknown; options?: unknown };
  if (typeof record.question !== "string" || !Array.isArray(record.options)) {
    return null;
  }
  return {
    question: record.question,
    options: record.options.filter((option): option is string => typeof option === "string"),
  };
}

@customElement("metre-approval-modal")
export class MetreApprovalModal extends LitElement {
  @property({ attribute: false }) queue: ApprovalQueue = { primary: null, queued: [] };
  @property({ attribute: false }) controller: ApprovalController | null = null;
  @property({ attribute: false }) onQueueChanged: (() => void) | null = null;

  @state() private busyRequests = new Set<string>();

  private requestKey(item: ApprovalQueueItem): string {
    return JSON.stringify([item.threadId, item.id]);
  }

  private beginRequest(item: ApprovalQueueItem): boolean {
    const key = this.requestKey(item);
    if (this.busyRequests.has(key)) {
      return false;
    }
    this.busyRequests = new Set(this.busyRequests).add(key);
    return true;
  }

  private finishRequest(item: ApprovalQueueItem): void {
    const remaining = new Set(this.busyRequests);
    remaining.delete(this.requestKey(item));
    this.busyRequests = remaining;
  }
  @state() private errorByRequestId: Record<string, string> = {};
  @state() private reasonEditor: { item: ApprovalQueueItem; draft: string } | null = null;

  private editorFor(item: ApprovalQueueItem | null) {
    const editor = this.reasonEditor;
    return editor && item && editor.item.threadId === item.threadId &&
      editor.item.source === item.source && editor.item.id === item.id
      ? editor : null;
  }

  override willUpdate(): void {
    this.reasonEditor = this.editorFor(this.queue.primary);
  }

  static override styles = css`
    :host {
      display: contents;
    }
    dialog.approval-dialog {
      inset: 0;
      margin: auto;
      transform: none;
      width: min(460px, calc(100vw - 32px));
      padding: 0;
      border: 1px solid var(--metre-line);
      border-radius: 16px;
      background: var(--metre-card);
      color: var(--metre-text);
      box-shadow: 0 22px 56px rgba(27, 26, 24, 0.2);
      overflow: hidden;
    }
    dialog.approval-dialog::backdrop {
      background: rgba(27, 26, 24, 0.42);
      backdrop-filter: blur(6px);
    }
    .approval-card {
      padding: 20px 22px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .approval-card__source {
      font-size: 12px;
      color: var(--metre-muted);
    }
    .approval-card__badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      font-weight: 500;
      color: var(--metre-accent);
      background: var(--metre-accent-soft);
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      padding: 2px 8px;
      margin-left: 6px;
    }
    .approval-card__body {
      font-size: 13px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
      background: var(--metre-bg);
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .approval-card__error {
      font-size: 12px;
      color: var(--metre-danger);
    }
    .approval-card__reason::placeholder {
      color: var(--metre-muted);
    }
    .approval-card__reason {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--metre-line-strong);
      border-radius: 10px;
      background: var(--metre-bg);
      color: var(--metre-text);
      padding: 9px 12px;
      font: inherit;
      resize: vertical;
      min-height: 48px;
    }
    .approval-card__actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }
    button.approval-btn {
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 7px 16px;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      transition:
        background var(--motion-fast, 120ms) ease,
        border-color var(--motion-fast, 120ms) ease;
    }
    button.approval-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    button.approval-btn--primary {
      background: var(--metre-accent);
      border-color: var(--metre-accent);
      color: var(--metre-card);
    }
    button.approval-btn--danger {
      border-color: var(--metre-danger);
      color: var(--metre-danger);
      background: var(--metre-card);
    }
    .approval-queue-rest {
      background: var(--metre-sidebar);
      border-top: 1px solid var(--metre-line);
      padding: 10px 22px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 160px;
      overflow: auto;
    }
    .approval-queue-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      padding: 6px 10px;
    }
    .approval-queue-row__label {
      min-width: 0;
      color: var(--metre-muted);
    }
    .approval-queue-row__source {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .approval-queue-row__command {
      display: block;
      color: var(--metre-text);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .approval-queue-row__actions {
      display: flex;
      gap: 4px;
      flex: 0 0 auto;
    }
    button.approval-btn--compact {
      padding: 2px 8px;
      font-size: 12px;
    }
  `;

  override updated(): void {
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>("dialog.approval-dialog");
    if (!dialog) {
      return;
    }
    // jsdom (used by this repo's component tests) does not implement
    // HTMLDialogElement.showModal()/close(); fall back to toggling the `open`
    // attribute directly there so tests exercise real markup instead of a mock.
    if (this.queue.primary && !dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    } else if (!this.queue.primary && dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }

  override render(): TemplateResult {
    const primary = this.queue.primary;
    return html`
      <dialog class="approval-dialog" aria-label="审批请求">
        ${primary ? this.renderPrimaryCard(primary) : nothing}
        ${primary && this.queue.queued.length > 0 ? this.renderQueuedList(this.queue.queued) : nothing}
      </dialog>
    `;
  }

  private renderPrimaryCard(item: ApprovalQueueItem): TemplateResult {
    const busy = this.busyRequests.has(this.requestKey(item));
    const error = this.errorByRequestId[item.id];
    const askPayload = item.source === "user_question" ? asAskUserPayload(item.payload) : null;
    if (askPayload) {
      // Free text belongs to this request, not to the primary slot in the queue.
      return html`${keyed(
        this.requestKey(item),
        this.renderAskCard(item, askPayload, busy, error),
      )}`;
    }
    const editor = this.editorFor(item);
    const body = formatApprovalPayload(item.payload);
    return html`
      <div class="approval-card">
        <div class="approval-card__source">
          ${sourceLabel(item.source)}
          ${item.isDescendant
            ? html`<span class="approval-card__badge">${formatDescendantBadge(item.childTitle)}</span>`
            : nothing}
        </div>
        <div class="approval-card__body">${body}</div>
        ${error ? html`<div class="approval-card__error">${error}</div>` : nothing}
        ${editor
          ? html`
              <textarea
                class="approval-card__reason"
                placeholder="拒绝原因（可选）"
                .value=${editor.draft}
                @input=${(event: Event) => {
                  editor.draft = (event.target as HTMLTextAreaElement).value;
                }}
              ></textarea>
            `
          : nothing}
        <div class="approval-card__actions">
          ${editor
            ? html`
                <button
                  type="button"
                  class="approval-btn approval-btn--danger"
                  ?disabled=${busy}
                  @click=${() => this.runAction(item, "cancel")}
                >
                  确认拒绝
                </button>
                <button
                  type="button"
                  class="approval-btn"
                  ?disabled=${busy}
                  @click=${() => this.setReasonEditorOpen(item, false)}
                >
                  取消
                </button>
              `
            : html`
                <button
                  type="button"
                  class="approval-btn approval-btn--danger"
                  ?disabled=${busy}
                  @click=${() => this.setReasonEditorOpen(item, true)}
                >
                  拒绝
                </button>
                <button
                  type="button"
                  class="approval-btn approval-btn--primary"
                  ?disabled=${busy}
                  @click=${() => this.runAction(item, "resolve")}
                >
                  允许一次
                </button>
                ${this.controller?.canAllowAlways && resolveAlwaysAllowPattern(item)
                  ? html`
                      <button
                        type="button"
                        class="approval-btn approval-btn--primary"
                        ?disabled=${busy}
                        @click=${() => this.runAlwaysAllow(item)}
                      >
                        始终允许
                      </button>
                    `
                  : nothing}
              `}
        </div>
      </div>
    `;
  }

  private async setReasonEditorOpen(item: ApprovalQueueItem, open: boolean): Promise<void> {
    this.reasonEditor = open ? { item, draft: "" } : null;
    // The clicked button leaves the DOM. Transfer focus only for this interaction,
    // not on every render or after another request has taken the primary slot.
    await this.updateComplete;
    const primary = this.queue.primary;
    if (
      !this.isConnected ||
      Boolean(this.editorFor(item)) !== open ||
      primary?.id !== item.id ||
      primary.threadId !== item.threadId
    ) {
      return;
    }
    const selector = open
      ? ".approval-card__reason"
      : ".approval-card__actions .approval-btn--danger";
    this.renderRoot.querySelector<HTMLElement>(selector)?.focus();
  }

  private renderAskCard(
    item: ApprovalQueueItem,
    payload: AskUserPayload,
    busy: boolean,
    error: string | undefined,
  ): TemplateResult {
    return html`
      <div class="approval-card">
        <div class="approval-card__source">
          ${sourceLabel(item.source)}
          ${item.isDescendant
            ? html`<span class="approval-card__badge">${formatDescendantBadge(item.childTitle)}</span>`
            : nothing}
        </div>
        ${error ? html`<div class="approval-card__error">${error}</div>` : nothing}
        <metre-ask-card
          .question=${payload.question}
          .options=${payload.options}
          .busy=${busy}
          @ask-answer=${(event: CustomEvent<AskAnswerDetail>) =>
            this.runQuestionAnswer(item, event.detail.answer)}
          @ask-skip=${() => this.runQuestionSkip(item)}
        ></metre-ask-card>
      </div>
    `;
  }

  private async runQuestionAnswer(item: ApprovalQueueItem, answer: string): Promise<void> {
    if (!this.controller) {
      return;
    }
    if (!this.beginRequest(item)) {
      return;
    }
    this.errorByRequestId = { ...this.errorByRequestId, [item.id]: "" };
    const result = await this.controller.resolve(item.id, { answer }, { descendant: item.isDescendant });
    this.finishRequest(item);
    if (!result.ok) {
      this.errorByRequestId = { ...this.errorByRequestId, [item.id]: result.error ?? "操作失败" };
      return;
    }
    const { [item.id]: _removed, ...rest } = this.errorByRequestId;
    this.errorByRequestId = rest;
    this.onQueueChanged?.();
  }

  private async runQuestionSkip(item: ApprovalQueueItem): Promise<void> {
    if (!this.controller) {
      return;
    }
    if (!this.beginRequest(item)) {
      return;
    }
    this.errorByRequestId = { ...this.errorByRequestId, [item.id]: "" };
    const result = await this.controller.cancel(item.id, undefined, { descendant: item.isDescendant });
    this.finishRequest(item);
    if (!result.ok) {
      this.errorByRequestId = { ...this.errorByRequestId, [item.id]: result.error ?? "操作失败" };
      return;
    }
    const { [item.id]: _removed, ...rest } = this.errorByRequestId;
    this.errorByRequestId = rest;
    this.onQueueChanged?.();
  }

  private renderQueuedList(items: readonly ApprovalQueueItem[]): TemplateResult {
    return html`
      <div class="approval-queue-rest" role="list" aria-label="排队中的审批">
        ${items.map((item, index) => {
          const busy = this.busyRequests.has(this.requestKey(item));
          const command = queuedNativeCommandPreview(item);
          const descriptionId = command ? `queued-approval-command-${index}` : nothing;
          return html`
            <div class="approval-queue-row" role="listitem">
              <span class="approval-queue-row__label">
                <span class="approval-queue-row__source">
                  ${sourceLabel(item.source)}${item.isDescendant ? `（子会话）` : ""}
                </span>
                ${command
                  ? html`<code class="approval-queue-row__command" id=${descriptionId}>${command}</code>`
                  : nothing}
              </span>
              <span class="approval-queue-row__actions">
                <button
                  type="button"
                  class="approval-btn approval-btn--compact"
                  aria-describedby=${descriptionId}
                  ?disabled=${busy}
                  @click=${() => this.runAction(item, "cancel")}
                >
                  拒绝
                </button>
                <button
                  type="button"
                  class="approval-btn approval-btn--primary approval-btn--compact"
                  aria-describedby=${descriptionId}
                  ?disabled=${busy}
                  @click=${() => this.runAction(item, "resolve")}
                >
                  允许
                </button>
              </span>
            </div>
          `;
        })}
      </div>
    `;
  }

  private async runAction(item: ApprovalQueueItem, kind: ActionKind): Promise<void> {
    if (!this.controller) {
      return;
    }
    if (!this.beginRequest(item)) {
      return;
    }
    this.errorByRequestId = { ...this.errorByRequestId, [item.id]: "" };
    let result: ApprovalActionResult;
    if (kind === "resolve") {
      result = await this.controller.resolve(
        item.id,
        { decision: "approve" },
        { descendant: item.isDescendant },
      );
    } else {
      const editor = this.editorFor(item);
      result = await this.controller.cancel(item.id, editor?.draft, {
        descendant: item.isDescendant,
      });
      // A queued rejection or a late reply must not close another request's editor.
      if (editor && this.reasonEditor === editor) {
        this.reasonEditor = null;
      }
    }
    this.finishRequest(item);
    if (!result.ok) {
      this.errorByRequestId = { ...this.errorByRequestId, [item.id]: result.error ?? "操作失败" };
      return;
    }
    const { [item.id]: _removed, ...rest } = this.errorByRequestId;
    this.errorByRequestId = rest;
    this.onQueueChanged?.();
  }

  /**
   * "始终允许": delegates to `ApprovalController.resolveAlways`, which only releases this
   * request after the allowlist write it performs first has actually succeeded. A failed
   * write surfaces inline here exactly like a failed `resolve()`/`cancel()` and never
   * clears the pending card.
   */
  private async runAlwaysAllow(item: ApprovalQueueItem): Promise<void> {
    if (!this.controller) {
      return;
    }
    const pattern = resolveAlwaysAllowPattern(item);
    if (!pattern) {
      return;
    }
    if (!this.beginRequest(item)) {
      return;
    }
    this.errorByRequestId = { ...this.errorByRequestId, [item.id]: "" };
    const result = await this.controller.resolveAlways(
      item.id,
      pattern,
      { decision: "approve" },
      { descendant: item.isDescendant },
    );
    this.finishRequest(item);
    if (!result.ok) {
      this.errorByRequestId = { ...this.errorByRequestId, [item.id]: result.error ?? "操作失败" };
      return;
    }
    const { [item.id]: _removed, ...rest } = this.errorByRequestId;
    this.errorByRequestId = rest;
    this.onQueueChanged?.();
  }
}
