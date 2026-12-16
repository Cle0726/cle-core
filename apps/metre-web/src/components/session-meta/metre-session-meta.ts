/**
 * 会话元信息与行内编辑卡（K8-3-FRONTEND-DESIGN.md §3.4 B 表第 5 层 + §3.1 会话详情浮层）：
 * 会话标题行内编辑（草稿/脏态/空串回退/提交，`Esc` 仅取消当前行内编辑并归还焦点、
 * 阻止冒泡关外层浮层）、工作目录/分支/worktree 芯片脱敏显示、置顶摘要预览
 * （锁定态不泄露正文）。
 *
 * 纯展示组件：所有状态机逻辑在 `session-meta-state.ts`，这里只做渲染与事件绑定。
 * 零 `!important`、零第三方品牌词、纯中文。不改 `metre-app.ts`、其他 K8-3 目录
 * 或旧 Control UI。
 */
import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import {
  beginTitleEdit,
  buildWorktreeChips,
  cancelTitleEdit,
  commitTitleEdit,
  handleTitleEscape,
  initialTitleEditState,
  isTitleDraftDirty,
  pinnedSummaryPreview,
  updateTitleDraft,
  type TitleEditState,
  type WorktreeChipsModel,
} from "./session-meta-state.ts";

export interface SessionMetaModel extends WorktreeChipsModel {
  readonly title: string;
  readonly pinnedSummary: string;
  readonly locked: boolean;
}

/** Fired after a title edit commits to a new, non-empty value. */
export const SESSION_META_RENAME_EVENT = "metre-session-meta-rename";

export interface SessionMetaRenameDetail {
  readonly title: string;
}

@customElement("metre-session-meta")
export class MetreSessionMeta extends LitElement {
  @property({ attribute: false }) model: SessionMetaModel = {
    title: "",
    pinnedSummary: "",
    locked: false,
  };

  @state() private titleEdit: TitleEditState = initialTitleEditState("");

  @query("input.title-input") private readonly titleInputEl?: HTMLInputElement;

  private lastModelTitle = "";

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
      color: var(--metre-text);
      background: var(--metre-sidebar);
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      padding: 8px 10px;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .title-text,
    .title-input {
      font: inherit;
      font-size: 14px;
      font-weight: 600;
      color: var(--metre-text);
      min-width: 0;
    }
    .title-text {
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      cursor: text;
      border-radius: 4px;
      padding: 2px 4px;
      margin: -2px -4px;
    }
    .title-text:hover {
      background: var(--metre-sidebar-hover, var(--metre-sidebar));
    }
    .title-input {
      flex: 1 1 auto;
      box-sizing: border-box;
      background: var(--metre-surface);
      border: 1px solid var(--metre-accent);
      border-radius: 4px;
      padding: 2px 6px;
      outline: none;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 6px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 11px;
      color: var(--metre-muted);
      background: var(--metre-card);
    }
    .summary {
      margin: 8px 0 0;
      font-size: 12.5px;
      line-height: 1.5;
      color: var(--metre-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .summary[data-locked] {
      font-style: italic;
    }
  `;

  override willUpdate(): void {
    if (this.model.title !== this.lastModelTitle && !this.titleEdit.editing) {
      this.lastModelTitle = this.model.title;
      this.titleEdit = initialTitleEditState(this.model.title);
    }
  }

  override render(): TemplateResult {
    const chips = buildWorktreeChips(this.model);
    const preview = pinnedSummaryPreview({ text: this.model.pinnedSummary, locked: this.model.locked });
    return html`
      <div class="row">
        ${this.titleEdit.editing
          ? html`
              <input
                class="title-input"
                type="text"
                aria-label="会话标题"
                .value=${this.titleEdit.draft}
                @input=${this.onTitleInput}
                @keydown=${this.onTitleKeydown}
                @blur=${this.onTitleBlur}
              />
            `
          : html`
              <span
                class="title-text"
                role="button"
                tabindex="0"
                aria-label="编辑会话标题"
                @click=${this.startEdit}
                @keydown=${this.onTitleTextKeydown}
                >${this.model.title}</span
              >
            `}
      </div>
      <div class="chips">
        ${chips.workdir ? html`<span class="chip" title=${chips.workdir}>${chips.workdir}</span>` : nothing}
        ${chips.branch ? html`<span class="chip" title=${chips.branch}>${chips.branch}</span>` : nothing}
        ${chips.worktree ? html`<span class="chip" title=${chips.worktree}>${chips.worktree}</span>` : nothing}
      </div>
      <p class="summary" ?data-locked=${this.model.locked}>${preview}</p>
    `;
  }

  private readonly startEdit = (): void => {
    this.titleEdit = beginTitleEdit(this.titleEdit);
    void this.updateComplete.then(() => this.titleInputEl?.focus());
  };

  private readonly onTitleTextKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      // A held Enter may have just returned focus here from the editor.
      if (event.key === "Enter" && event.repeat) {
        return;
      }
      this.startEdit();
    }
  };

  private readonly onTitleInput = (event: Event): void => {
    const value = (event.target as HTMLInputElement).value;
    this.titleEdit = updateTitleDraft(this.titleEdit, value);
  };

  private readonly onTitleKeydown = (event: KeyboardEvent): void => {
    // IME composition must pass straight through: neither Enter nor Escape
    // should be treated as a commit/cancel keystroke while composing.
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      // Do not immediately close the editor on repeats from the opening key.
      if (event.repeat) {
        return;
      }
      this.commitEdit();
      this.returnFocusToTitle();
      return;
    }
    if (event.key === "Escape") {
      const result = handleTitleEscape(this.titleEdit);
      this.titleEdit = result.state;
      if (result.consumed) {
        // §3.4 B 行 5：只取消这次行内编辑，不让 Escape 冒泡到外层总谱/抽屉浮层。
        event.preventDefault();
        event.stopPropagation();
        this.returnFocusToTitle();
      }
    }
  };

  private readonly onTitleBlur = (): void => {
    if (isTitleDraftDirty(this.titleEdit)) {
      this.commitEdit();
    } else {
      this.titleEdit = cancelTitleEdit(this.titleEdit);
    }
  };

  private commitEdit(): void {
    const { state: nextTitleEdit, committed } = commitTitleEdit(this.titleEdit);
    this.titleEdit = nextTitleEdit;
    this.lastModelTitle = nextTitleEdit.original;
    if (committed !== null) {
      this.dispatchEvent(
        new CustomEvent<SessionMetaRenameDetail>(SESSION_META_RENAME_EVENT, {
          detail: { title: committed },
          bubbles: true,
          composed: true,
        }),
      );
    }
  }

  private returnFocusToTitle(): void {
    void this.updateComplete.then(() => {
      // Removing the editor normally leaves focus on the document body.
      // A rename listener may already have moved it to another control.
      const doc = this.ownerDocument;
      if (this.isConnected && (!doc.activeElement || doc.activeElement === doc.body)) {
        this.shadowRoot?.querySelector<HTMLElement>(".title-text")?.focus();
      }
    });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-session-meta": MetreSessionMeta;
  }
}
