// Thin Lit view for the sidebar panel: assembles this directory's pure logic
// modules (badges / keyword-filter / pin-archive / keyboard-nav) into a single
// reusable `<metre-sidebar-panel>` element. No gateway access, no global
// state -- pin/archive/rename/delete/filter are all controlled props plus
// bubbling events; the host (metre-app.ts, wired from main.ts's
// SidebarManagementBridge per #426/W7-WIRE) owns the actual RPC calls and
// feeds metaByKey/pendingSessionKeys/lastErrorByKey/filter back down.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classifySessionRowBadge, type SessionStatusBadge } from "./badges.js";
import { stepSessionKey } from "./keyboard-nav.js";
import { filterSessionTreeByKeyword } from "./keyword-filter.js";
import { groupSidebarSessions, type SidebarGroup, type SidebarSessionMeta } from "./pin-archive.js";
import {
  filterSessionTree,
  flattenSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "../../state/session-tree-store.js";

export type { SidebarSessionMeta } from "./pin-archive.js";
export type { SessionFilter } from "../../state/session-tree-store.js";

/** Fired when the user clicks the "new conversation" button. */
export const SIDEBAR_NEW_EVENT = "metre-sidebar-new";
/** Fired when the user selects a session row (click or Enter). */
export const SIDEBAR_SELECT_EVENT = "metre-sidebar-select";
/** Fired when the user toggles a session's pinned state. */
export const SIDEBAR_TOGGLE_PIN_EVENT = "metre-sidebar-toggle-pin";
/** Fired when the user toggles a session's archived state. */
export const SIDEBAR_TOGGLE_ARCHIVE_EVENT = "metre-sidebar-toggle-archive";
/** Fired when the user commits a rename (Enter or blur); `label: null` clears a custom label. */
export const SIDEBAR_RENAME_EVENT = "metre-sidebar-rename";
/** Fired when the user confirms deleting a session (second click on the armed delete button). */
export const SIDEBAR_DELETE_EVENT = "metre-sidebar-delete";
/** Fired when the user changes the status filter dropdown. */
export const SIDEBAR_FILTER_CHANGE_EVENT = "metre-sidebar-filter-change";
/** Fired when the user collapses the sidebar on a narrow screen. */
export const SIDEBAR_CLOSE_EVENT = "metre-sidebar-close";

export interface SidebarSessionEventDetail {
  readonly key: string;
}

export interface SidebarRenameEventDetail {
  readonly key: string;
  readonly label: string | null;
}

export interface SidebarFilterChangeEventDetail {
  readonly filter: SessionFilter;
}

const STATUS_BADGE_LABEL: Record<SessionStatusBadge, string | null> = {
  running: "进行中",
  pending: "等待审批",
  error: "出错",
  unread: "未读",
  idle: null,
};

const FILTER_OPTIONS: readonly { readonly value: SessionFilter; readonly label: string }[] = [
  { value: "all", label: "全部" },
  { value: "running", label: "在跑" },
  { value: "waiting", label: "等你" },
  { value: "unread", label: "未读" },
  { value: "error", label: "出错" },
];

@customElement("metre-sidebar-panel")
export class MetreSidebarPanel extends LitElement {
  @property({ attribute: false }) roots: readonly SessionTreeNode[] = [];
  @property({ attribute: false }) metaByKey: ReadonlyMap<string, SidebarSessionMeta> = new Map();
  @property({ attribute: false }) pendingSessionKeys: ReadonlySet<string> = new Set();
  @property({ attribute: false }) selectedKey: string | null = null;
  /** Controlled status filter; the host persists the choice across repaints. */
  @property({ attribute: false }) filter: SessionFilter = "all";
  /** Inline Chinese error text to show under a row whose last action failed. */
  @property({ attribute: false }) lastErrorByKey: ReadonlyMap<string, string> = new Map();

  @state() private keyword = "";
  @state() private archivedExpanded = false;
  @state() private focusedKey: string | null = null;
  @state() private renamingKey: string | null = null;
  @state() private renameDraft = "";
  @state() private deleteArmedKey: string | null = null;
  /** Right-click context menu: the targeted row's key plus the viewport
   * position to anchor it at. Null when no menu is open. */
  @state() private contextMenu: { readonly key: string; readonly x: number; readonly y: number } | null = null;

  /** Guards against a programmatic blur (triggered by Enter/Escape) double-committing a rename. */
  private renameCommitted = false;
  /** Refreshed every render so the context menu (opened outside the normal
   * row render path) can still show the row's current display label. */
  private readonly labelByKey = new Map<string, string>();

  /** Recomputed on every render; read by the list's keydown handler. */
  private visibleKeys: readonly string[] = [];
  /** The roving-tabindex key actually rendered (defaults to the first visible row). */
  private currentRovingKey: string | null = null;

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      box-sizing: border-box;
      background: var(--metre-sidebar);
      color: var(--metre-text);
      font-family: var(--metre-sans);
    }
    .panel {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-width: 0;
    }
    .header {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 10px 8px;
      border-bottom: 1px solid var(--metre-line);
    }
    .new-button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-height: 32px;
      border: 1px solid var(--metre-line-strong);
      border-radius: 6px;
      background: transparent;
      color: var(--metre-text);
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }
    .new-button:hover {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .filter-row {
      position: relative;
      display: flex;
      align-items: center;
    }
    .filter-input {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--metre-line);
      border-radius: 6px;
      background: var(--metre-surface);
      color: var(--metre-text);
      font: inherit;
      font-size: 12.5px;
      padding: 5px 26px 5px 8px;
    }
    .filter-input:focus {
      outline: none;
      border-color: var(--metre-accent);
    }
    .filter-clear {
      position: absolute;
      right: 4px;
      border: 0;
      background: transparent;
      color: var(--metre-sidebar-muted);
      cursor: pointer;
      font-size: 14px;
      line-height: 1;
      padding: 2px 4px;
    }
    .filter-clear:hover {
      color: var(--metre-text);
    }
    .status-filter-row {
      display: flex;
    }
    .filter-select {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--metre-line);
      border-radius: 6px;
      background: var(--metre-surface);
      color: var(--metre-text);
      font: inherit;
      font-size: 12px;
      padding: 4px 6px;
    }
    .filter-select:focus {
      outline: none;
      border-color: var(--metre-accent);
    }
    .list {
      flex: 1 1 auto;
      overflow: auto;
      padding: 4px 0;
    }
    .group-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .group-header {
      display: flex;
      width: 100%;
      align-items: center;
      gap: 4px;
      border: 0;
      background: transparent;
      color: var(--metre-sidebar-muted);
      font: inherit;
      font-size: 11.5px;
      letter-spacing: 0.02em;
      padding: 6px 10px;
      cursor: pointer;
      text-align: left;
    }
    .group-header:hover {
      color: var(--metre-text);
    }
    .row {
      display: flex;
      align-items: center;
      gap: 4px;
      margin: 0 6px;
      border-radius: 6px;
    }
    .row:hover {
      background: var(--metre-sidebar-hover);
    }
    .row[aria-selected="true"] {
      background: var(--metre-sidebar-active);
    }
    .row-main {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      border: 0;
      background: transparent;
      text-align: left;
      padding: 6px 4px;
      cursor: pointer;
      color: var(--metre-text);
      font: inherit;
      font-size: 13px;
    }
    .name {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .rename-input {
      flex: 1 1 auto;
      min-width: 0;
      box-sizing: border-box;
      border: 1px solid var(--metre-accent);
      border-radius: 6px;
      background: var(--metre-surface);
      color: var(--metre-text);
      font: inherit;
      font-size: 13px;
      padding: 5px 6px;
      margin: 2px 0;
    }
    .rename-input:focus {
      outline: none;
    }
    .badges {
      flex: 0 0 auto;
      display: inline-flex;
      gap: 4px;
    }
    .badge {
      font-size: 10px;
      border-radius: 999px;
      padding: 0 6px;
      line-height: 1.6;
      white-space: nowrap;
    }
    .badge.running {
      color: var(--metre-v2);
      border: 1px solid var(--metre-v2);
    }
    .badge.pending {
      color: var(--metre-v4);
      border: 1px solid var(--metre-v4);
    }
    .badge.error {
      color: var(--metre-danger);
      border: 1px solid var(--metre-danger);
    }
    .badge.unread {
      color: var(--metre-accent);
      border: 1px solid var(--metre-accent);
    }
    .badge.external {
      color: var(--metre-sidebar-muted);
      border: 1px solid var(--metre-line-strong);
    }
    /* 四个文字按钮常驻会把 280px 侧栏里的标题挤没：平时收起，悬停或键盘焦点进行时才出现；
       右键菜单始终提供同样的操作。 */
    .row-actions {
      flex: 0 0 auto;
      display: none;
      gap: 2px;
    }
    .row:hover .row-actions,
    .row:focus-within .row-actions {
      display: inline-flex;
    }
    .action-btn {
      border: 0;
      background: transparent;
      color: var(--metre-sidebar-muted);
      font: inherit;
      font-size: 11px;
      padding: 4px 6px;
      border-radius: 4px;
      cursor: pointer;
    }
    .action-btn:hover {
      background: var(--metre-sidebar-active);
      color: var(--metre-text);
    }
    .action-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .action-btn:disabled:hover {
      background: transparent;
      color: var(--metre-sidebar-muted);
    }
    .action-btn-danger:hover {
      color: var(--metre-danger);
      background: transparent;
    }
    .row-error {
      margin: 0 10px 6px;
      color: var(--metre-danger);
      font-size: 11.5px;
      line-height: 1.4;
    }
    .empty {
      color: var(--metre-sidebar-muted);
      font-size: 12.5px;
      padding: 16px 10px;
      text-align: center;
    }
    .footer {
      display: flex;
      align-items: center;
      gap: 8px;
      border-top: 1px solid var(--metre-line);
      padding: 8px 10px;
    }
    .collapse-button {
      margin-left: auto;
      border: 1px solid var(--metre-line-strong);
      border-radius: 6px;
      background: transparent;
      color: var(--metre-sidebar-muted);
      font: inherit;
      font-size: 12px;
      padding: 4px 10px;
      cursor: pointer;
    }
    .collapse-button:hover {
      color: var(--metre-text);
      border-color: var(--metre-accent);
    }
    .context-menu {
      position: fixed;
      min-width: 120px;
      background: var(--metre-surface);
      border: 1px solid var(--metre-line-strong);
      border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
      padding: 4px;
      z-index: 20;
    }
    .context-menu-item {
      display: block;
      width: 100%;
      box-sizing: border-box;
      border: 0;
      background: transparent;
      color: var(--metre-text);
      font: inherit;
      font-size: 12.5px;
      text-align: left;
      padding: 6px 8px;
      border-radius: 5px;
      cursor: pointer;
    }
    .context-menu-item:hover {
      background: var(--metre-sidebar-active);
    }
    .context-menu-item.danger:hover {
      color: var(--metre-danger);
    }
  `;

  override render(): TemplateResult {
    const statusFiltered = filterSessionTree(this.roots, this.filter);
    const filteredRoots = filterSessionTreeByKeyword(statusFiltered, this.keyword);
    const flat = flattenSessionTree(filteredRoots);
    const groups = groupSidebarSessions(flat, this.metaByKey);
    const pinnedGroup = groups.find((group) => group.id === "pinned");
    const activeGroup = groups.find((group) => group.id === "active");
    const archivedGroup = groups.find((group) => group.id === "archived");

    const visible: string[] = [
      ...(pinnedGroup?.nodes.map((node) => node.session.key) ?? []),
      ...(activeGroup?.nodes.map((node) => node.session.key) ?? []),
      ...(this.archivedExpanded ? (archivedGroup?.nodes.map((node) => node.session.key) ?? []) : []),
    ];
    this.visibleKeys = visible;
    this.labelByKey.clear();
    for (const node of flat) {
      this.labelByKey.set(node.session.key, node.session.label || node.session.key);
    }

    const rovingCandidate = this.focusedKey ?? this.selectedKey ?? null;
    const rovingKey =
      rovingCandidate !== null && visible.includes(rovingCandidate) ? rovingCandidate : visible[0] ?? null;
    this.currentRovingKey = rovingKey;

    return html`
      <div class="panel">
        <div class="header">
          <button type="button" class="new-button" @click=${this.emitNew}>新建对话</button>
          <div class="filter-row">
            <input
              type="text"
              class="filter-input"
              placeholder="筛选会话"
              aria-label="筛选会话"
              .value=${this.keyword}
              @input=${this.handleKeywordInput}
              @keydown=${this.handleFilterKeydown}
            />
            ${this.keyword.length > 0
              ? html`<button type="button" class="filter-clear" aria-label="清空筛选" @click=${this.clearKeyword}>
                  ×
                </button>`
              : nothing}
          </div>
          <div class="status-filter-row">
            <select
              class="filter-select"
              aria-label="状态筛选"
              .value=${this.filter}
              @change=${this.handleFilterChange}
            >
              ${FILTER_OPTIONS.map(
                (option) =>
                  html`<option value=${option.value} ?selected=${option.value === this.filter}>
                    ${option.label}
                  </option>`,
              )}
            </select>
          </div>
        </div>
        <div class="list" role="listbox" aria-label="会话列表" @keydown=${this.handleListKeydown}>
          ${flat.length === 0
            ? html`<p class="empty">${this.keyword.trim().length > 0 ? "没有找到匹配的会话" : "暂无会话"}</p>`
            : html`
                ${this.renderSessionGroup(pinnedGroup, rovingKey)}
                ${this.renderSessionGroup(activeGroup, rovingKey)}
                ${this.renderSessionGroup(archivedGroup, rovingKey, { collapsible: true })}
              `}
        </div>
        <div class="footer">
          <slot name="footer"></slot>
          <button type="button" class="collapse-button" aria-label="收起侧栏" @click=${this.emitClose}>
            收起
          </button>
        </div>
      </div>
      ${this.renderContextMenu()}
    `;
  }

  private renderContextMenu(): TemplateResult {
    const menu = this.contextMenu;
    if (!menu) {
      return html``;
    }
    const meta = this.metaByKey.get(menu.key);
    const pinned = meta?.pinned === true;
    const archived = meta?.archived === true;
    const label = this.labelByKey.get(menu.key) ?? menu.key;
    return html`
      <div
        class="context-menu"
        role="menu"
        aria-label="会话操作菜单"
        style="left: ${menu.x}px; top: ${menu.y}px;"
      >
        <button type="button" class="context-menu-item" role="menuitem" @click=${() => this.fromContextMenu(() => this.emitTogglePin(menu.key))}>
          ${pinned ? "取消置顶" : "置顶"}
        </button>
        <button type="button" class="context-menu-item" role="menuitem" @click=${() => this.fromContextMenu(() => this.emitToggleArchive(menu.key))}>
          ${archived ? "取消归档" : "归档"}
        </button>
        <button type="button" class="context-menu-item" role="menuitem" @click=${() => this.fromContextMenu(() => this.startRename(menu.key, label))}>
          重命名
        </button>
        <button type="button" class="context-menu-item danger" role="menuitem" @click=${() => this.fromContextMenu(() => this.handleDeleteClick(menu.key))}>
          删除
        </button>
      </div>
    `;
  }

  private renderSessionGroup(
    group: SidebarGroup | undefined,
    rovingKey: string | null,
    options: { collapsible?: boolean } = {},
  ): TemplateResult {
    if (!group || group.nodes.length === 0) {
      return html``;
    }
    if (options.collapsible === true) {
      return html`
        <div class="group" data-group=${group.id}>
          <button
            type="button"
            class="group-header"
            aria-expanded=${this.archivedExpanded}
            @click=${this.toggleArchivedGroup}
          >
            已归档 (${group.nodes.length})
          </button>
          ${this.archivedExpanded
            ? html`<ul class="group-list" role="presentation">
                ${group.nodes.map((node) => this.renderRow(node, rovingKey))}
              </ul>`
            : html``}
        </div>
      `;
    }
    return html`
      <ul class="group-list" role="presentation" data-group=${group.id}>
        ${group.nodes.map((node) => this.renderRow(node, rovingKey))}
      </ul>
    `;
  }

  private renderRow(node: SessionTreeNode, rovingKey: string | null): TemplateResult {
    const key = node.session.key;
    const label = node.session.label || key;
    const meta = this.metaByKey.get(key);
    const pinned = meta?.pinned === true;
    const archived = meta?.archived === true;
    const pending = this.pendingSessionKeys.has(key);
    const errorText = this.lastErrorByKey.get(key) ?? null;
    const renaming = this.renamingKey === key;

    return html`
      <li role="none">
        <div class="row" aria-selected=${this.selectedKey === key}>
          ${renaming
            ? html`
                <input
                  class="rename-input"
                  type="text"
                  data-key=${key}
                  aria-label="重命名会话"
                  .value=${this.renameDraft}
                  @input=${this.handleRenameInput}
                  @keydown=${(event: KeyboardEvent) => this.handleRenameKeydown(event, key)}
                  @blur=${() => this.commitRename(key)}
                />
                <span class="row-actions">
                  <button type="button" class="action-btn" @click=${() => this.cancelRename()}>取消</button>
                </span>
              `
            : html`
                <button
                  type="button"
                  class="row-main"
                  role="option"
                  data-key=${key}
                  tabindex=${key === rovingKey ? 0 : -1}
                  title=${key}
                  aria-selected=${this.selectedKey === key}
                  @click=${() => this.emitSelect(key)}
                  @focus=${() => {
                    this.focusedKey = key;
                  }}
                  @contextmenu=${(event: MouseEvent) => this.openContextMenu(event, key)}
                >
                  <span class="name">${label}</span>
                  ${this.renderBadges(node)}
                </button>
                <span class="row-actions">
                  <button
                    type="button"
                    class="action-btn"
                    ?disabled=${pending}
                    aria-label=${pinned ? "取消置顶" : "置顶"}
                    @click=${() => this.emitTogglePin(key)}
                  >
                    ${pinned ? "取消置顶" : "置顶"}
                  </button>
                  <button
                    type="button"
                    class="action-btn"
                    ?disabled=${pending}
                    aria-label=${archived ? "取消归档" : "归档"}
                    @click=${() => this.emitToggleArchive(key)}
                  >
                    ${archived ? "取消归档" : "归档"}
                  </button>
                  <button
                    type="button"
                    class="action-btn"
                    ?disabled=${pending}
                    aria-label="重命名"
                    @click=${() => this.startRename(key, label)}
                  >
                    重命名
                  </button>
                  <button
                    type="button"
                    class="action-btn action-btn-danger"
                    ?disabled=${pending}
                    aria-label=${this.deleteArmedKey === key ? "确认删除" : "删除"}
                    @click=${() => this.handleDeleteClick(key)}
                  >
                    ${this.deleteArmedKey === key ? "确认删除" : "删除"}
                  </button>
                </span>
              `}
        </div>
        ${errorText ? html`<p class="row-error" role="alert">${errorText}</p>` : nothing}
      </li>
    `;
  }

  private renderBadges(node: SessionTreeNode): TemplateResult {
    const status = classifySessionRowBadge(node.session, this.pendingSessionKeys);
    const statusLabel = STATUS_BADGE_LABEL[status];
    const external = Boolean(node.session.modelProvider);
    if (statusLabel === null && !external) {
      return html``;
    }
    return html`
      <span class="badges">
        ${statusLabel ? html`<span class="badge ${status}">${statusLabel}</span>` : nothing}
        ${external ? html`<span class="badge external">外接</span>` : nothing}
      </span>
    `;
  }

  private readonly handleKeywordInput = (event: Event): void => {
    this.keyword = (event.target as HTMLInputElement).value;
  };

  private readonly clearKeyword = (): void => {
    this.keyword = "";
    this.renderRoot.querySelector<HTMLInputElement>(".filter-input")?.focus();
  };

  private readonly handleFilterKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") {
      return;
    }
    event.stopPropagation();
    (event.target as HTMLInputElement).blur();
  };

  private readonly handleFilterChange = (event: Event): void => {
    const value = (event.target as HTMLSelectElement).value as SessionFilter;
    this.dispatchEvent(
      new CustomEvent<SidebarFilterChangeEventDetail>(SIDEBAR_FILTER_CHANGE_EVENT, {
        detail: { filter: value },
        bubbles: true,
        composed: true,
      }),
    );
  };

  private readonly toggleArchivedGroup = (): void => {
    this.archivedExpanded = !this.archivedExpanded;
  };

  private moveFocus(key: string | null): void {
    if (key === null) {
      return;
    }
    this.focusedKey = key;
    this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
    });
  }

  private readonly handleListKeydown = (event: KeyboardEvent): void => {
    const keys = this.visibleKeys;
    if (keys.length === 0) {
      return;
    }
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        this.moveFocus(stepSessionKey(keys, this.currentRovingKey, "next"));
        return;
      case "ArrowUp":
        event.preventDefault();
        this.moveFocus(stepSessionKey(keys, this.currentRovingKey, "previous"));
        return;
      case "Home":
        event.preventDefault();
        this.moveFocus(keys[0] ?? null);
        return;
      case "End":
        event.preventDefault();
        this.moveFocus(keys[keys.length - 1] ?? null);
        return;
      case "Enter": {
        event.preventDefault();
        const key = this.currentRovingKey;
        if (key !== null) {
          this.emitSelect(key);
        }
        return;
      }
      default:
        break;
    }
  };

  private startRename(key: string, currentLabel: string): void {
    this.deleteArmedKey = null;
    this.renamingKey = key;
    this.renameDraft = currentLabel;
    this.renameCommitted = false;
    this.updateComplete.then(() => {
      const input = this.renderRoot.querySelector<HTMLInputElement>(`.rename-input[data-key="${key}"]`);
      input?.focus();
      input?.select();
    });
  }

  private readonly handleRenameInput = (event: Event): void => {
    this.renameDraft = (event.target as HTMLInputElement).value;
  };

  private readonly handleRenameKeydown = (event: KeyboardEvent, key: string): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      this.commitRename(key);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.cancelRename();
    }
  };

  /** Fires the rename event once (Enter and the resulting blur share this guard). */
  private commitRename(key: string): void {
    if (this.renameCommitted) {
      return;
    }
    this.renameCommitted = true;
    const trimmed = this.renameDraft.trim();
    this.dispatchEvent(
      new CustomEvent<SidebarRenameEventDetail>(SIDEBAR_RENAME_EVENT, {
        detail: { key, label: trimmed.length > 0 ? trimmed : null },
        bubbles: true,
        composed: true,
      }),
    );
    this.renamingKey = null;
  }

  private cancelRename(): void {
    this.renameCommitted = true;
    this.renamingKey = null;
  }

  /** First click arms the "确认删除" state; a second click on the same key fires the event. */
  private handleDeleteClick(key: string): void {
    if (this.deleteArmedKey !== key) {
      this.deleteArmedKey = key;
      return;
    }
    this.deleteArmedKey = null;
    this.dispatchEvent(
      new CustomEvent<SidebarSessionEventDetail>(SIDEBAR_DELETE_EVENT, {
        detail: { key },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private readonly emitNew = (): void => {
    this.dispatchEvent(new CustomEvent<void>(SIDEBAR_NEW_EVENT, { bubbles: true, composed: true }));
  };

  private emitSelect(key: string): void {
    this.dispatchEvent(
      new CustomEvent<SidebarSessionEventDetail>(SIDEBAR_SELECT_EVENT, {
        detail: { key },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitTogglePin(key: string): void {
    this.dispatchEvent(
      new CustomEvent<SidebarSessionEventDetail>(SIDEBAR_TOGGLE_PIN_EVENT, {
        detail: { key },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitToggleArchive(key: string): void {
    this.dispatchEvent(
      new CustomEvent<SidebarSessionEventDetail>(SIDEBAR_TOGGLE_ARCHIVE_EVENT, {
        detail: { key },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private readonly emitClose = (): void => {
    this.dispatchEvent(new CustomEvent<void>(SIDEBAR_CLOSE_EVENT, { bubbles: true, composed: true }));
  };

  private openContextMenu(event: MouseEvent, key: string): void {
    event.preventDefault();
    this.deleteArmedKey = null;
    this.contextMenu = { key, x: event.clientX, y: event.clientY };
  }

  private closeContextMenu(): void {
    this.contextMenu = null;
  }

  /** Runs a context-menu action's own emit/start call, then closes the menu. */
  private fromContextMenu(run: () => void): void {
    this.closeContextMenu();
    run();
  }

  private readonly handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.contextMenu) {
      return;
    }
    if (event.composedPath().includes(this)) {
      return;
    }
    this.closeContextMenu();
  };

  private readonly handleDocumentKeydown = (event: KeyboardEvent): void => {
    if (this.contextMenu && event.key === "Escape") {
      this.closeContextMenu();
    }
  };

  override connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener("pointerdown", this.handleDocumentPointerDown);
    document.addEventListener("keydown", this.handleDocumentKeydown);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown);
    document.removeEventListener("keydown", this.handleDocumentKeydown);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-sidebar-panel": MetreSidebarPanel;
  }
}
