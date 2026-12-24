// K6 migration of super-pinkie ui/injections/laolao-memory.js: the per-mode
// long-term memory drawer (记忆匣). Labels, titles, tag parsing and the save
// payload come from the K6-18 pure helpers in pages/config/memory-panel.ts;
// this element owns the DOM, the pinkie.memory.* calls and the close rules.
// Light DOM so ui/src/styles/memory.css (ported from laolao-memory.css) applies.
import { LitElement, html, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import {
  MEMORY_KIND_LABELS,
  formatTags,
  kindLabel,
  listStatus,
  memoryPayload,
  panelTitle,
  type MemoryRecord,
} from "../pages/config/memory-panel.ts";

export type MemoryRequest = (method: string, params: unknown) => Promise<unknown>;

export const MEMORY_REQUEST_TIMEOUT_MS = 16_000;
export const MEMORY_SEARCH_DEBOUNCE_MS = 180;
export const MEMORY_DELETE_ARM_MS = 3_000;
export const MEMORY_NOT_READY = "网关连接尚未准备好";
export const MEMORY_TIMEOUT = "请求超时";

type EditorDraft = { kind: string; key: string; text: string; tags: string; pinned: boolean };

const EMPTY_DRAFT: EditorDraft = { kind: "preference", key: "", text: "", tags: "", pinned: false };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

export class MemoryDrawer extends LitElement {
  override createRenderRoot() {
    return this;
  }

  @property({ attribute: false }) request: MemoryRequest | null = null;
  @property({ attribute: false }) sessionKey = "";
  @property({ attribute: false }) mode = "chat";
  @property({ attribute: false }) onClose?: () => void;
  /** The native sidebar validates the original session and route without retargeting. */
  isScopeCurrent?: () => boolean;

  @state() private records: MemoryRecord[] = [];
  @state() private emptyMessage: string | null = null;
  @state() private status = "正在读取当前模式…";
  @state() private statusError = false;
  @state() private query = "";
  @state() private editorOpen = false;
  @state() private saving = false;
  @state() private draft: EditorDraft = EMPTY_DRAFT;
  @state() private armedId: string | null = null;
  @state() private clearConfirm = false;
  @state() private clearing = false;

  private revoked = false;
  private editing: MemoryRecord | null = null;
  private loadSeq = 0;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private armTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly onKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      this.close();
    }
  };
  private readonly onLeave = () => this.close();

  override connectedCallback() {
    super.connectedCallback();
    document.addEventListener("keydown", this.onKeydown);
    window.addEventListener("laolao:modechange", this.onLeave);
    window.addEventListener("popstate", this.onLeave);
    void this.load();
  }

  override disconnectedCallback() {
    document.removeEventListener("keydown", this.onKeydown);
    window.removeEventListener("laolao:modechange", this.onLeave);
    window.removeEventListener("popstate", this.onLeave);
    this.revoke();
    super.disconnectedCallback();
  }

  close() {
    const notify = this.onClose;
    this.revoke();
    notify?.();
  }

  private revoke() {
    if (this.revoked) {
      return;
    }
    this.revoked = true;
    this.loadSeq += 1;
    clearTimeout(this.searchTimer);
    clearTimeout(this.armTimer);
    this.request = null;
    this.onClose = undefined;
    this.isScopeCurrent = undefined;
  }

  ensureCurrentScope(): boolean {
    if (this.revoked || !this.isConnected) {
      return false;
    }
    if (this.isScopeCurrent?.() === false) {
      this.close();
      return false;
    }
    return true;
  }

  private call(method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
    const request = this.request;
    if (typeof request !== "function") {
      return Promise.reject(new Error(MEMORY_NOT_READY));
    }
    const pending = request(method, params);
    if (!timeoutMs) {
      return pending;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(MEMORY_TIMEOUT)), timeoutMs);
    });
    return Promise.race([pending, timeout]).finally(() => clearTimeout(timer));
  }

  private setStatus(text: string, error = false) {
    this.status = text;
    this.statusError = error;
  }

  async load() {
    if (!this.ensureCurrentScope()) {
      return;
    }
    clearTimeout(this.searchTimer);
    const seq = ++this.loadSeq;
    const query = this.query;
    this.emptyMessage = null;
    this.setStatus("正在读取当前模式…");
    try {
      const result = (await this.call(
        "pinkie.memory.list",
        { sessionKey: this.sessionKey, query, limit: 300 },
        MEMORY_REQUEST_TIMEOUT_MS,
      )) as { records?: unknown } | null;
      if (seq !== this.loadSeq || !this.ensureCurrentScope()) {
        return;
      }
      const records = Array.isArray(result?.records) ? (result.records as MemoryRecord[]) : [];
      this.records = records;
      if (records.length === 0) {
        this.emptyMessage = query.trim()
          ? "没有找到匹配的记忆。试试换个关键词。"
          : "这个模式还没有长期记忆。重要偏好和稳定结论会留在这里。";
      }
      this.setStatus(listStatus(records.length, this.mode));
    } catch (error) {
      if (seq !== this.loadSeq || !this.ensureCurrentScope()) {
        return;
      }
      this.records = [];
      this.setStatus(errorMessage(error) || "记忆读取失败", true);
    }
  }

  private onSearch(event: Event) {
    const query = (event.target as HTMLInputElement).value;
    if (query === this.query) {
      return;
    }
    this.query = query;
    // Reject an in-flight response at the keystroke, not when the debounce expires.
    this.loadSeq += 1;
    this.emptyMessage = null;
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.load(), MEMORY_SEARCH_DEBOUNCE_MS);
  }

  private openEditor(record: MemoryRecord | null = null) {
    this.editing = record;
    this.draft = {
      kind: record?.kind || "preference",
      key: record?.key || "",
      text: record?.text || "",
      tags: formatTags(record?.tags),
      pinned: Boolean(record?.pinned),
    };
    this.editorOpen = true;
    void this.updateComplete.then(() => {
      this.querySelector<HTMLTextAreaElement>('.laolao-memory-editor [name="text"]')?.focus();
    });
  }

  private closeEditor() {
    this.editorOpen = false;
    this.editing = null;
  }

  private patchDraft(patch: Partial<EditorDraft>) {
    this.draft = { ...this.draft, ...patch };
  }

  private async save() {
    if (this.saving || !this.editorOpen || !this.ensureCurrentScope()) {
      return;
    }
    // Both opening an editor and changing a field replace the draft, even for the same record.
    const submitted = this.draft;
    const payload = memoryPayload(submitted, this.sessionKey, this.editing);
    this.saving = true;
    try {
      await this.call("pinkie.memory.remember", payload, MEMORY_REQUEST_TIMEOUT_MS);
    } catch (error) {
      if (this.ensureCurrentScope()) {
        const reason = errorMessage(error) || "保存失败";
        this.setStatus(submitted === this.draft ? reason : `上一份记忆未保存：${reason}`, true);
      }
      return;
    } finally {
      this.saving = false;
    }
    if (!this.ensureCurrentScope()) {
      return;
    }
    if (submitted === this.draft) {
      this.closeEditor();
      this.setStatus("已保存到当前模式，不会同步到其他模式");
    }
    await this.load();
  }

  private async forget(record: MemoryRecord) {
    if (!this.ensureCurrentScope()) {
      return;
    }
    const id = String(record.id ?? "");
    if (this.armedId !== id) {
      clearTimeout(this.armTimer);
      this.armedId = id;
      this.armTimer = setTimeout(() => {
        this.armedId = null;
      }, MEMORY_DELETE_ARM_MS);
      return;
    }
    clearTimeout(this.armTimer);
    this.armedId = null;
    try {
      await this.call("pinkie.memory.forget", { sessionKey: this.sessionKey, id: record.id });
      if (!this.ensureCurrentScope()) {
        return;
      }
      this.setStatus("已从当前模式删除");
      await this.load();
    } catch (error) {
      if (this.ensureCurrentScope()) {
        this.setStatus(errorMessage(error), true);
      }
    }
  }

  private setClearConfirm(open: boolean) {
    const doc = this.ownerDocument;
    const active = doc.activeElement;
    const restoreFocus =
      active !== null &&
      this.contains(active) &&
      (open ? active.matches(".laolao-memory-clear") : active.closest(".laolao-memory-confirm"));
    this.clearConfirm = open;
    if (restoreFocus) {
      void this.updateComplete.then(() => {
        if (
          this.clearConfirm === open &&
          this.ensureCurrentScope() &&
          (doc.activeElement === active || doc.activeElement === doc.body)
        ) {
          this.querySelector<HTMLButtonElement>(
            open ? ".laolao-memory-confirm__cancel" : ".laolao-memory-clear",
          )?.focus();
        }
      });
    }
  }

  private async clearAll() {
    if (!this.clearConfirm || this.clearing || !this.ensureCurrentScope()) {
      return;
    }
    this.clearing = true;
    try {
      const result = (await this.call(
        "pinkie.memory.clear",
        { sessionKey: this.sessionKey, confirm: "CLEAR_CURRENT_MEMORY" },
        MEMORY_REQUEST_TIMEOUT_MS,
      )) as { deleted?: number } | null;
      if (!this.ensureCurrentScope()) {
        return;
      }
      this.setClearConfirm(false);
      this.setStatus(`已清空 ${result?.deleted || 0} 条，仅限当前范围`);
      await this.load();
    } catch (error) {
      if (this.ensureCurrentScope()) {
        this.setStatus(errorMessage(error) || "清空失败", true);
      }
    } finally {
      this.clearing = false;
    }
  }

  private renderEditor() {
    const draft = this.draft;
    return html`
      <section class="laolao-memory-editor" ?hidden=${!this.editorOpen}>
        <select
          name="kind"
          aria-label="记忆类型"
          .value=${draft.kind}
          @change=${(e: Event) => this.patchDraft({ kind: (e.target as HTMLSelectElement).value })}
        >
          ${Object.entries(MEMORY_KIND_LABELS).map(
            ([value, label]) =>
              html`<option value=${value} ?selected=${value === draft.kind}>${label}</option>`,
          )}
        </select>
        <input
          name="key"
          placeholder="稳定名称（可留空）"
          aria-label="稳定记忆名称"
          .value=${draft.key}
          @input=${(e: Event) => this.patchDraft({ key: (e.target as HTMLInputElement).value })}
        />
        <textarea
          name="text"
          placeholder="只写未来仍有价值的偏好、纠正、事实或决定"
          aria-label="记忆内容"
          .value=${draft.text}
          @input=${(e: Event) => this.patchDraft({ text: (e.target as HTMLTextAreaElement).value })}
        ></textarea>
        <input
          name="tags"
          placeholder="标签，用逗号分开"
          aria-label="记忆标签"
          .value=${draft.tags}
          @input=${(e: Event) => this.patchDraft({ tags: (e.target as HTMLInputElement).value })}
        />
        <label class="laolao-memory-editor__checks"
          ><input
            type="checkbox"
            name="pinned"
            .checked=${draft.pinned}
            @change=${(e: Event) =>
              this.patchDraft({ pinned: (e.target as HTMLInputElement).checked })}
          />重要记忆，优先参考</label
        >
        <div class="laolao-memory-editor__actions">
          <button class="laolao-memory-button" type="button" @click=${() => this.closeEditor()}>
            取消
          </button>
          <button
            class="laolao-memory-button laolao-memory-button--primary"
            type="button"
            ?disabled=${this.saving}
            @click=${() => void this.save()}
          >
            ${this.saving ? "保存中…" : "保存记忆"}
          </button>
        </div>
      </section>
    `;
  }

  private renderRecords() {
    if (!this.records.length) {
      return this.emptyMessage
        ? html`<div class="laolao-memory-empty">${this.emptyMessage}</div>`
        : nothing;
    }
    return this.records.map((record) => {
      const armed = this.armedId !== null && this.armedId === String(record.id ?? "");
      return html`
        <article class="laolao-memory-card">
          <div class="laolao-memory-card__meta">
            <span class="laolao-memory-card__kind">${kindLabel(record.kind)}</span>
            ${record.pinned ? html`<span>已置顶</span>` : nothing}
          </div>
          <p class="laolao-memory-card__text">${record.text ?? ""}</p>
          <div class="laolao-memory-card__actions">
            <button type="button" aria-label="编辑这条记忆" @click=${() => this.openEditor(record)}>
              编辑
            </button>
            <button
              type="button"
              aria-label="删除这条记忆"
              @click=${() => void this.forget(record)}
            >
              ${armed ? "确认" : "删除"}
            </button>
          </div>
        </article>
      `;
    });
  }

  override render() {
    const metre = this.mode === "metre";
    const { title, subtitle } = panelTitle(this.mode);
    return html`
      <div
        class="laolao-memory-layer"
        role="presentation"
        @pointerdown=${(event: PointerEvent) => {
          if (event.target === event.currentTarget) {
            this.close();
          }
        }}
      >
        <section
          class="laolao-memory-panel"
          role="dialog"
          aria-modal="true"
          aria-label="当前模式的独立长期记忆"
        >
          <header class="laolao-memory-head">
            <div class="laolao-memory-title"><strong>${title}</strong><span>${subtitle}</span></div>
            <button
              class="laolao-memory-close"
              type="button"
              aria-label=${metre ? "关闭长期记忆" : "关闭记忆匣"}
              @click=${() => this.close()}
            >
              ×
            </button>
          </header>
          <div class="laolao-memory-toolbar">
            <input
              class="laolao-memory-search"
              type="search"
              placeholder="搜索当前模式记忆"
              aria-label="搜索当前模式记忆"
              .value=${this.query}
              @input=${(e: Event) => this.onSearch(e)}
            />
            <button
              class="laolao-memory-button laolao-memory-button--primary"
              type="button"
              @click=${() => this.openEditor()}
            >
              ＋ 新增
            </button>
          </div>
          ${this.renderEditor()}
          <main class="laolao-memory-list">${this.renderRecords()}</main>
          <footer class="laolao-memory-foot">
            <span
              class="laolao-memory-status"
              role="status"
              data-error=${this.statusError ? "1" : "0"}
              >${this.status}</span
            >
            <button
              class="laolao-memory-button laolao-memory-button--danger laolao-memory-clear"
              type="button"
              ?hidden=${this.clearConfirm}
              @click=${() => this.setClearConfirm(true)}
            >
              清空当前范围
            </button>
            <span class="laolao-memory-confirm" ?hidden=${!this.clearConfirm}>
              <span>不会影响其他模式</span>
              <button
                class="laolao-memory-button laolao-memory-confirm__cancel"
                type="button"
                aria-disabled=${this.clearing ? "true" : "false"}
                @click=${() => {
                  if (!this.clearing) {
                    this.setClearConfirm(false);
                  }
                }}
              >
                取消
              </button>
              <button
                class="laolao-memory-button laolao-memory-button--danger"
                type="button"
                aria-disabled=${this.clearing ? "true" : "false"}
                @click=${() => void this.clearAll()}
              >
                ${this.clearing ? "清空中…" : "确认清空"}
              </button>
            </span>
          </footer>
        </section>
      </div>
    `;
  }
}

if (!customElements.get("openclaw-memory-drawer")) {
  customElements.define("openclaw-memory-drawer", MemoryDrawer);
}

declare global {
  interface HTMLElementTagNameMap {
    "openclaw-memory-drawer": MemoryDrawer;
  }
}
