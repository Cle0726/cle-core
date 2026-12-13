// K8-3 装配层：把已合入 main 的六个纯逻辑模块（sidebar/、session-tree/、search/、
// session-meta/、pin-bar/、export/）组合成 metre-app.ts 可以直接消费的单一状态
// 控制器。零 DOM、零 window./document.、零第三方品牌词、零对 metre-app.ts 或
// components/ 源码的改动 —— 本文件只新增，不接线。
//
// 覆盖 K8-3-FRONTEND-DESIGN.md 中跨切片的编排职责：
//   - 会话树嵌套 + 关键字/状态过滤 + 置顶/归档分组（sidebar/ + session-tree-store）
//   - 命令面板 / 页内查找（search/）
//   - 标题行内编辑的 Esc 保护（session-meta/，§3.4 B 行5）
//   - 置顶消息跳转与会话脱敏导出（pin-bar/、export/）
//   - Metre 锁屏态统一脱敏广播（置顶摘要 + 置顶消息预览）

import {
  classifySessionRowBadge,
  filterSessionTreeByKeyword,
  groupSidebarSessions,
  nthVisibleSessionKey,
  stepSessionKey,
  type SidebarGroup,
  type SidebarSessionMeta,
  type SessionStatusBadge,
} from "../components/sidebar/index.js";
import {
  computeSessionTreeBadgeCounts,
  type SessionTreeBadgeCounts,
} from "../components/session-tree/session-tree-badges.js";
import {
  stepSessionTreeFocus,
  type SessionTreeArrowKey,
} from "../components/session-tree/session-tree-keyboard-nav.js";
import {
  ParentReturnGuard,
  type ReturnAnchor,
} from "../components/session-tree/parent-return-guard.js";
import {
  findMatches,
  stepMatchIndex,
  splitTextForHighlight,
  rankCommandPaletteCandidates,
  stepPaletteSelection,
  SHORTCUT_CHEAT_SHEET_GROUPS,
  flattenShortcutEntries,
  type SearchableItem,
  type SearchMatch,
  type SearchSnippetPart,
  type CommandPaletteCandidate,
  type CommandPaletteResult,
  type ShortcutGroup,
  type ShortcutEntry,
} from "../components/search/index.js";
import {
  initialTitleEditState,
  beginTitleEdit,
  updateTitleDraft,
  commitTitleEdit,
  cancelTitleEdit,
  handleTitleEscape,
  pinnedSummaryPreview,
  buildWorktreeChips,
  type TitleEditState,
  type TitleCommitResult,
  type TitleEscapeResult,
  type WorktreeChips,
  type WorktreeChipsModel,
} from "../components/session-meta/index.js";
import {
  EMPTY_PIN_BAR_STATE,
  pinItem,
  unpinItem,
  togglePin,
  sortPinnedItems,
  findJumpIndex,
  redactPinBarForLock,
  type PinBarState,
  type PinTarget,
  type PinSortOrder,
} from "../components/pin-bar/pin-bar-store.js";
import {
  exportSession,
  sanitizeExportFilename,
  type ExportFormat,
  type SessionExportInput,
  type SessionExportResult,
} from "../components/export/index.js";
import {
  buildSessionTree,
  filterSessionTree,
  flattenSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "../state/session-tree-store.js";
import type { SessionRow } from "../transport/rpc-types.js";

export type {
  SessionFilter,
  SessionTreeNode,
  SidebarGroup,
  SessionStatusBadge,
  SessionTreeArrowKey,
};

/** One session's pinned/archived flags, keyed by session key. */
export type SidebarMetaByKey = ReadonlyMap<string, SidebarSessionMeta>;

export interface SidebarVisibleState {
  /** Nested tree after status + keyword filtering, for the tree view. */
  readonly tree: readonly SessionTreeNode[];
  /** The same filtered sessions, flattened and bucketed pinned/active/archived. */
  readonly groups: readonly SidebarGroup[];
  /** Group order, depth-first within each group, for digit-jump / Tab-step keyboard nav. */
  readonly visibleKeysInOrder: readonly string[];
  /** Per-node running + pending-descendant rollups over the filtered tree. */
  readonly badgeCounts: ReadonlyMap<string, SessionTreeBadgeCounts>;
}

/**
 * Assembles the sidebar's visible session state from raw session rows plus
 * the active status filter and keyword query: build the tree, apply the
 * status filter, apply the keyword filter (ancestor-preserving so a
 * matching descendant keeps its chain visible), then group the flattened
 * result into pinned/active/archived buckets. Badge rollups are computed
 * over the same filtered tree, so a collapsed branch still reflects what
 * keyword/filter hid beneath it.
 */
export function buildSidebarVisibleState(
  rows: readonly unknown[],
  filter: SessionFilter,
  keyword: string,
  metaByKey: SidebarMetaByKey,
  pendingSessionKeys: ReadonlySet<string>,
): SidebarVisibleState {
  const tree = filterSessionTreeByKeyword(
    filterSessionTree(buildSessionTree(rows), filter),
    keyword,
  );
  const flat = flattenSessionTree(tree);
  const groups = groupSidebarSessions(flat, metaByKey);
  const visibleKeysInOrder = groups.flatMap((group) => group.nodes.map((node) => node.session.key));
  const badgeCounts = computeSessionTreeBadgeCounts(tree, pendingSessionKeys);
  return { tree, groups, visibleKeysInOrder, badgeCounts };
}

interface SidebarControllerState {
  readonly filter: SessionFilter;
  readonly keyword: string;
  readonly locked: boolean;
}

const INITIAL_CONTROLLER_STATE: SidebarControllerState = Object.freeze({
  filter: "all",
  keyword: "",
  locked: false,
});

/**
 * Unified, pure (no DOM/gateway) state controller for the Metre sidebar and
 * its related session-detail surfaces. Composes the six already-merged
 * K8-3 pure-logic modules so `metre-app.ts` has a single integration point
 * instead of wiring each module's functions individually.
 */
export class SidebarController {
  private state: SidebarControllerState = INITIAL_CONTROLLER_STATE;
  private rows: readonly unknown[] = [];
  private metaByKey: SidebarMetaByKey = new Map();
  private pendingSessionKeys: ReadonlySet<string> = new Set();

  private paletteQuery = "";
  private paletteSelectedIndex: number | null = null;

  private findQuery = "";
  private findActiveIndex: number | null = null;

  private readonly titleEditByKey = new Map<string, TitleEditState>();

  private pinBar: PinBarState = EMPTY_PIN_BAR_STATE;

  private readonly returnGuard = new ParentReturnGuard();

  // ---- session tree / sidebar -------------------------------------------

  setSessions(rows: readonly unknown[]): void {
    this.rows = rows;
  }

  setSessionMeta(metaByKey: SidebarMetaByKey): void {
    this.metaByKey = metaByKey;
  }

  setPendingSessionKeys(keys: ReadonlySet<string>): void {
    this.pendingSessionKeys = keys;
  }

  setFilter(filter: SessionFilter): void {
    this.state = { ...this.state, filter };
  }

  setKeyword(keyword: string): void {
    this.state = { ...this.state, keyword };
  }

  getFilter(): SessionFilter {
    return this.state.filter;
  }

  getKeyword(): string {
    return this.state.keyword;
  }

  getVisibleState(): SidebarVisibleState {
    return buildSidebarVisibleState(
      this.rows,
      this.state.filter,
      this.state.keyword,
      this.metaByKey,
      this.pendingSessionKeys,
    );
  }

  getRowBadge(row: SessionRow): SessionStatusBadge {
    return classifySessionRowBadge(row, this.pendingSessionKeys);
  }

  // ---- keyboard navigation ------------------------------------------------

  /** `Ctrl/Cmd+1..9`: jumps to the Nth currently-visible session. */
  jumpToVisibleIndex(digit: number): string | null {
    return nthVisibleSessionKey(this.getVisibleState().visibleKeysInOrder, digit);
  }

  /** `Ctrl+Tab` / `Ctrl+Shift+Tab`: steps through the visible flat list. */
  stepVisibleSession(currentKey: string | null, direction: "next" | "previous"): string | null {
    return stepSessionKey(this.getVisibleState().visibleKeysInOrder, currentKey, direction);
  }

  /** `ArrowUp/Down/Left/Right` within the nested tree view. */
  stepTreeFocus(focusedKey: string | null, key: SessionTreeArrowKey): string | null {
    return stepSessionTreeFocus(this.getVisibleState().tree, focusedKey, key);
  }

  // ---- command palette -----------------------------------------------------

  setPaletteQuery(query: string): void {
    this.paletteQuery = query;
    this.paletteSelectedIndex = null;
  }

  getPaletteQuery(): string {
    return this.paletteQuery;
  }

  getPaletteResults(
    candidates: readonly CommandPaletteCandidate[],
  ): readonly CommandPaletteResult[] {
    return rankCommandPaletteCandidates(candidates, this.paletteQuery);
  }

  stepPaletteSelection(
    candidates: readonly CommandPaletteCandidate[],
    direction: "next" | "previous",
  ): number | null {
    const resultCount = this.getPaletteResults(candidates).length;
    this.paletteSelectedIndex = stepPaletteSelection(
      resultCount,
      this.paletteSelectedIndex,
      direction,
    );
    return this.paletteSelectedIndex;
  }

  getPaletteSelectedIndex(): number | null {
    return this.paletteSelectedIndex;
  }

  // ---- in-page search / find ------------------------------------------------

  setFindQuery(query: string): void {
    this.findQuery = query;
    this.findActiveIndex = null;
  }

  getFindQuery(): string {
    return this.findQuery;
  }

  getFindMatches(items: readonly SearchableItem[]): readonly SearchMatch[] {
    return findMatches(items, this.findQuery);
  }

  stepFindMatch(items: readonly SearchableItem[], direction: "next" | "previous"): number | null {
    const matchCount = this.getFindMatches(items).length;
    this.findActiveIndex = stepMatchIndex(matchCount, this.findActiveIndex, direction);
    return this.findActiveIndex;
  }

  getFindActiveIndex(): number | null {
    return this.findActiveIndex;
  }

  splitForHighlight(text: string): readonly SearchSnippetPart[] {
    return splitTextForHighlight(text, this.findQuery);
  }

  getShortcutGroups(): readonly ShortcutGroup[] {
    return SHORTCUT_CHEAT_SHEET_GROUPS;
  }

  getFlattenedShortcuts(): readonly ShortcutEntry[] {
    return flattenShortcutEntries();
  }

  // ---- title inline edit (K8-3-FRONTEND-DESIGN.md §3.4 B 行5) ---------------

  beginTitleEdit(sessionKey: string, currentTitle: string): TitleEditState {
    const next = beginTitleEdit(initialTitleEditState(currentTitle));
    this.titleEditByKey.set(sessionKey, next);
    return next;
  }

  updateTitleDraft(sessionKey: string, draft: string): TitleEditState | null {
    const current = this.titleEditByKey.get(sessionKey);
    if (!current) {
      return null;
    }
    const next = updateTitleDraft(current, draft);
    this.titleEditByKey.set(sessionKey, next);
    return next;
  }

  commitTitleEdit(sessionKey: string): TitleCommitResult | null {
    const current = this.titleEditByKey.get(sessionKey);
    if (!current) {
      return null;
    }
    const result = commitTitleEdit(current);
    this.titleEditByKey.set(sessionKey, result.state);
    return result;
  }

  cancelTitleEdit(sessionKey: string): TitleEditState | null {
    const current = this.titleEditByKey.get(sessionKey);
    if (!current) {
      return null;
    }
    const next = cancelTitleEdit(current);
    this.titleEditByKey.set(sessionKey, next);
    return next;
  }

  /**
   * Routes `Escape` for a given session's title field. Returns
   * `consumed: false` without any state change when that session has no
   * in-progress edit, so the caller lets the key bubble to the outer
   * score/drawer overlay instead of swallowing it.
   */
  handleTitleEscape(sessionKey: string): TitleEscapeResult {
    const current = this.titleEditByKey.get(sessionKey);
    if (!current) {
      return { state: initialTitleEditState(""), consumed: false };
    }
    const result = handleTitleEscape(current);
    this.titleEditByKey.set(sessionKey, result.state);
    return result;
  }

  getTitleEditState(sessionKey: string): TitleEditState | null {
    return this.titleEditByKey.get(sessionKey) ?? null;
  }

  getWorktreeChips(model: WorktreeChipsModel): WorktreeChips {
    return buildWorktreeChips(model);
  }

  /** Respects the controller's lock state -- never pass `locked` separately. */
  getPinnedSummaryPreview(text: string): string {
    return pinnedSummaryPreview({ text, locked: this.state.locked });
  }

  // ---- pin bar (bookmarked turns) --------------------------------------------

  pinMessage(target: PinTarget, preview: string, pinnedAt: number): PinBarState {
    this.pinBar = pinItem(this.pinBar, target, preview, pinnedAt);
    return this.getPinBarState();
  }

  unpinMessage(target: PinTarget): PinBarState {
    this.pinBar = unpinItem(this.pinBar, target);
    return this.getPinBarState();
  }

  togglePinMessage(target: PinTarget, preview: string, pinnedAt: number): PinBarState {
    this.pinBar = togglePin(this.pinBar, target, preview, pinnedAt);
    return this.getPinBarState();
  }

  /** The pin bar's items, sorted and with lock-screen redaction applied. */
  getPinBarState(order: PinSortOrder = "sequence"): PinBarState {
    const redacted = redactPinBarForLock(this.pinBar, this.state.locked);
    return { items: sortPinnedItems(redacted.items, order) };
  }

  findPinJumpIndex(
    timeline: readonly { readonly sequence: number }[],
    target: PinTarget,
  ): number {
    return findJumpIndex(timeline, target);
  }

  // ---- parent-return guard (K8-3 子会话右侧栏返回) ------------------------

  recordReturnAnchor(parentKey: string, anchor: ReturnAnchor): void {
    this.returnGuard.record(parentKey, anchor);
  }

  peekReturnAnchor(parentKey: string): ReturnAnchor | null {
    return this.returnGuard.peek(parentKey);
  }

  clearReturnAnchor(parentKey: string): void {
    this.returnGuard.clear(parentKey);
  }

  clearAllReturnAnchors(): void {
    this.returnGuard.clearAll();
  }

  // ---- Metre lock-screen state -------------------------------------------------

  /**
   * Broadcasts the Metre lock-gate state to every redaction-sensitive
   * surface this controller owns: the pinned summary preview and the pin
   * bar's message previews. Only `locked === true` triggers redaction,
   * matching each underlying module's own strict-equality guard.
   */
  setLocked(locked: boolean): void {
    this.state = { ...this.state, locked: locked === true };
  }

  isLocked(): boolean {
    return this.state.locked;
  }

  // ---- session export -----------------------------------------------------------

  exportSession(input: SessionExportInput, format: ExportFormat): SessionExportResult {
    return exportSession(input, format);
  }

  /** Exports the session and also derives a filesystem-safe filename for it. */
  exportSessionToFile(
    input: SessionExportInput,
    format: ExportFormat,
  ): { readonly result: SessionExportResult; readonly filename: string } {
    const result = exportSession(input, format);
    const extension = format === "markdown" ? "md" : "json";
    const filename = sanitizeExportFilename(input.sessionTitle, extension);
    return { result, filename };
  }
}
