/**
 * Workbench — shared types.
 *
 * Pure type/interface definitions shared by the status bar and workbench
 * modules (tab shapes, file-tree nodes, stat replies, pane/layout state,
 * session-persistence shapes). No runtime code and no side effects here —
 * safe to import from anywhere, including code-editor.ts.
 */

/** Discriminates what a tab currently shows. */
export type TabKind =
  | "pending" // path is known, content not loaded yet
  | "loading" // read request in flight
  | "text" // backed by an editor model (owned by the editor module)
  | "notebook" // backed by the notebook module
  | "diff" // a two-model diff view
  | "page" // a custom in-editor-area page (e.g. a settings/route page)
  | "image"
  | "binary"
  | "too-large"
  | "error";

/**
 * One open editor-area tab. `TModel` is the opaque editor-model handle the
 * editor module hands back; this module never inspects it, only threads it
 * through to the places that need to dispose or diff it.
 */
export interface Tab<TModel = unknown> {
  path: string;
  name: string;
  kind: TabKind;
  pinned: boolean;
  dirty?: boolean;
  /** Set when the file behind this tab was found to no longer exist on disk. */
  gone?: boolean;
  readOnly?: boolean;
  error?: string;
  mtimeMs?: number;
  size?: number;
  eol?: "lf" | "crlf";
  dataUrl?: string;
  model?: TModel;
  viewState?: unknown;
  saved?: unknown;

  /** Diff-only fields. */
  title?: string;
  source?: string;
  original?: TModel;
  modified?: TModel;
  modifiedOwned?: boolean;

  /** Page-only fields. */
  icon?: string;
  render?: (mountNode: unknown) => void;
}

export type FileTreeEntryKind = "file" | "dir";

export interface FileTreeEntry {
  name: string;
  path: string;
  kind: FileTreeEntryKind;
}

export type FileTreeListing = FileTreeEntry[] | { error: string };

export interface ReferenceFolder {
  path: string;
  name: string;
}

export type GitChangeStatus = "A" | "M" | "D" | "U" | "C" | "R" | string;

export interface GitChange {
  path: string;
  status: GitChangeStatus;
  staged: boolean;
}

export interface GitStatus {
  repo: boolean;
  branch?: string;
  ahead?: number;
  behind?: number;
  changes: GitChange[];
}

export interface FsStatusInfo {
  /** Absent while a `pinkie.fs.status` call failed (see `error`). */
  root?: string;
  bound?: boolean;
  agentId?: string;
  name?: string;
  workspaceRoot?: string;
  error?: string;
  terminal?: { enabled: boolean };
  /** True in unrestricted (infinite) mode, where the reference-folder read-only fence is lifted. */
  unrestricted?: boolean;
}

/** One entry from a `pinkie.fs.stat` batch reply. */
export interface StatEntry {
  path: string;
  exists: boolean;
  mtimeMs?: number;
}

/**
 * The reply shape is not guaranteed: an old gateway, or one that hit an
 * internal error, can send back `{}` with no `stats` array at all. Callers
 * must treat a missing/non-array `stats` as "nothing changed" and must
 * never iterate it blindly (that is how a legacy regression threw
 * "stats is not iterable").
 */
export interface StatReply {
  stats?: StatEntry[] | unknown;
}

export type SideView = "explorer" | "search" | "scm" | "extensions";

export interface LayoutState {
  view: SideView;
  sideOpen: boolean;
  sideWidth: number;
  chatWidth: number;
  panelOpen: boolean;
  panelHeight: number;
  panelTab: string;
  compactSide: boolean;
}

/** What gets written to session-scoped storage so a reload can restore the
 *  open tabs for a given project root. */
export interface PersistedTabs {
  tabs: string[];
  active: string;
}

export type PersistedExpandedDirs = string[];

export interface WorkbenchCommand {
  id: string;
  label: string;
  keyLabel?: string;
  run: () => void | Promise<void>;
}

/* ───────── Workbench DI ports ─────────
 * Shared dependency-injection surfaces used by workbench.ts (and available
 * to status-bar.ts / code-editor.ts). Every port is a narrow interface over
 * a browser/runtime capability so none of the sibling modules touch a
 * direct global — the concrete implementation is wired up by whichever
 * module owns mount/dispose. */

/** Thin wrapper over the app's gateway RPC + event bus. */
export interface WorkbenchGateway {
  request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T>;
  subscribe(handler: (event: { event: string; payload?: unknown }) => void): () => void;
}

/** localStorage-shaped port, injected so tests can swap in an in-memory store. */
export interface WorkbenchStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** JSON-aware wrapper over a `WorkbenchStorage` (mirrors the upstream `store` helper). */
export interface WorkbenchStore {
  get<T>(key: string, fallback: T): T;
  set<T>(key: string, value: T): void;
}

/** `setTimeout`/`clearTimeout` port so debounced helpers stay test-controllable. */
export interface WorkbenchClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

/** The only DOM surface the workbench module touches directly: element creation. */
export interface WorkbenchDocument {
  createElement(tag: string): HTMLElement;
}

/** Minimal Monaco-like editor surface the workbench module needs; the full
 *  adapter (model lifecycle, diff editors, markers, …) is owned by code-editor.ts
 *  and can extend this port with the richer shape it requires. */
export interface EditorPort {
  focus(): void;
}

export interface NoticeAction {
  label: string;
  run: () => void;
}

export interface NoticePort {
  show(message: string, action?: NoticeAction): void;
}

export interface PlatformInfo {
  isMac: boolean;
}

/** material-icon-theme lookup table served alongside the workbench assets. */
export interface FileIconMap {
  rootFolder: string;
  rootFolderExpanded: string;
  folder: string;
  folderExpanded: string;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
  file: string;
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
}

/* ───────── Shared workbench state ───────── */

export interface ExtensionsPanelState {
  items: unknown[] | null;
  query: string;
  filter: string;
  open: string;
  brew: unknown | null;
  brewQuery: string;
  busy: boolean;
}

export interface SearchPanelState {
  query: string;
  replace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  include: string;
  exclude: string;
  showReplace: boolean;
  showFilters: boolean;
  results: unknown | null;
  busy: boolean;
}

export interface WorkbenchState {
  visible: boolean;
  mode: string;
  key: string;
  info: FsStatusInfo | null;
  root: string;
  referenceFolders: ReferenceFolder[];
  view: SideView;
  sideOpen: boolean;
  sideWidth: number;
  chatWidth: number;
  panelHeight: number;
  panelOpen: boolean;
  panelTab: string;
  tree: Map<string, FileTreeListing>;
  expanded: Set<string>;
  selected: string;
  tabs: Tab[];
  active: string;
  git: GitStatus | null;
  files: unknown | null;
  filesAt: number;
  ext: ExtensionsPanelState;
  search: SearchPanelState;
}
