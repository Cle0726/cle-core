/**
 * Workspace-focus classification for the chat workspace rail.
 *
 * This module holds the presentation logic for hiding internal/process
 * files from the workspace rail by default while keeping delivery and
 * material files visible. It is pure: it does not touch the DOM, does not
 * observe anything, and has no module-load side effects. The caller (a
 * component that owns the actual rail DOM) is responsible for invoking
 * these helpers per row/section and re-rendering.
 */

export type FocusKind = "internal" | "material" | "delivery" | "other";

export type SectionKind = "changed" | "artifacts" | "read" | "browser";

const SYSTEM_FOLDERS = new Set([
  ".git",
  ".openclaw",
  "avatars",
  "memory",
  "persona",
  "skills",
  "node_modules",
  "__pycache__",
]);

const SYSTEM_FILES = new Set([
  "agents.md",
  "aesthetics.md",
  "dreams.md",
  "heartbeat.md",
  "identity.md",
  "soul.md",
  "tools.md",
  "user.md",
]);

const DELIVERY_FOLDERS = new Set([
  "final",
  "publish",
  "deliverable",
  "deliverables",
  "output",
  "outputs",
  "export",
  "exports",
  "release",
  "releases",
]);

const MATERIAL_FOLDERS = new Set([
  "upload",
  "uploads",
  "attachment",
  "attachments",
  "inbox",
  "input",
  "inputs",
  "source",
  "sources",
  "reference",
  "references",
  "material",
  "materials",
]);

const PROCESS_FOLDERS = new Set([
  "clawhub",
  "operations",
  "reports",
  "scripts",
  "tools",
  "work",
  "debug",
  "logs",
  "log",
  "tmp",
  "temp",
  "cache",
  "color_grades",
  "frames_inspect",
  "video_debug",
  "samples",
  "scenes_test",
  "seven_acts_vision",
]);

const DELIVERY_FILE =
  /(?:^|[_-])(?:final|master|deliver|publish|output|export|release)(?:[_.-]|$)/i;
const MATERIAL_FILE =
  /(?:^|[_-])(?:user|upload|inbound|attachment|source|reference|material|input)(?:[_.-]|$)/i;
const PROCESS_FILE =
  /(?:^|[_-])(?:task|watchdog|debug|inspect|temp|raw|screen|frame|grade|state|log|ledger|report)(?:[_.-]|$)/i;

const SYSTEM_STATE_FILE = /^openclaw-workspace-state(?:-[\w.-]+)?\.json$/i;
const DOTFILE = /^\.?(?:ds_store|gitignore)$/i;

/** Display label for each recognized rail section, keyed by its normalized kind. */
export const SECTION_LABELS: Readonly<Record<SectionKind, string>> = {
  changed: "本轮重点文件",
  artifacts: "会话附件",
  read: "会话资料",
  browser: "工作目录",
};

/** Copy shown under the focus toggle, explaining the default filter. */
export const FOCUS_COPY = "只显示交付和资料；过程文件可按需展开";

const normalize = (value: string | null | undefined): string =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const splitPath = (value: string): string[] =>
  normalize(value)
    .split(/[\\/]+/)
    .filter(Boolean);

const hasPart = (parts: readonly string[], candidates: ReadonlySet<string>): boolean => {
  return parts.some((part) => candidates.has(part));
};

/**
 * Extracts the path a rail row represents from its displayed file name and
 * metadata text. Mirrors the native rail's "name / size" meta format,
 * preferring a full path embedded in the metadata over the bare file name.
 */
export function parseRowPath(name: string, meta: string): string {
  const trimmedName = String(name ?? "").trim();
  const trimmedMeta = String(meta ?? "").trim();
  const sizedPath = trimmedMeta
    .match(/^(.*?)\s+\/\s+\d+(?:\.\d+)?\s*(?:B|KB|MB|GB)$/i)?.[1]
    ?.trim();
  if (sizedPath) {
    return sizedPath;
  }
  if (/[\\/]/.test(trimmedName)) {
    return trimmedName;
  }
  return trimmedMeta || trimmedName;
}

/** Whether a bare file/folder name is a known internal system entry. */
export function isSystemName(name: string): boolean {
  const value = normalize(name);
  return (
    SYSTEM_FOLDERS.has(value) ||
    SYSTEM_FILES.has(value) ||
    SYSTEM_STATE_FILE.test(value) ||
    DOTFILE.test(value)
  );
}

/** Whether any segment of a path identifies it as a known internal system path. */
export function isSystemPath(path: string): boolean {
  const parts = splitPath(path);
  return hasPart(parts, SYSTEM_FOLDERS) || isSystemName(parts.at(-1) ?? "");
}

/**
 * Classifies a workspace path into a focus kind, deciding whether it reads
 * as a deliverable, a piece of input material, internal/process noise, or
 * something else that doesn't match a known pattern.
 */
export function classifyPath(path: string): FocusKind {
  const parts = splitPath(path);
  const file = parts.at(-1) ?? "";
  if (isSystemPath(path)) {
    return "internal";
  }
  if (hasPart(parts, MATERIAL_FOLDERS) || MATERIAL_FILE.test(file)) {
    return "material";
  }
  const underRun = parts.includes("runs");
  if (
    hasPart(parts, DELIVERY_FOLDERS) ||
    DELIVERY_FILE.test(file) ||
    (underRun && parts.at(-1) === "runs")
  ) {
    return "delivery";
  }
  if (hasPart(parts, PROCESS_FOLDERS) || PROCESS_FILE.test(file)) {
    return "internal";
  }
  // A run folder itself is a useful path into the final/publish tree.
  if (underRun) {
    return "delivery";
  }
  return "other";
}

/** Whether a row's badge text marks it as missing (native or localized). */
export function isMissingBadge(badgeText: string | null | undefined): boolean {
  return /(?:missing|缺失)/i.test(String(badgeText ?? ""));
}

/**
 * Maps a section's displayed (or original, pre-localization) title to its
 * normalized kind, or null if the section isn't one this module manages.
 */
export function sectionKind(title: string | null | undefined): SectionKind | null {
  const value = normalize(title);
  if (/^(?:已更改|changed|本轮产出|本轮重点文件)/.test(value)) {
    return "changed";
  }
  if (/^(?:工件|artifacts?|交付文件|会话附件)/.test(value)) {
    return "artifacts";
  }
  if (/^(?:已读取|read|你上传|会话资料)/.test(value)) {
    return "read";
  }
  if (/^(?:项目文件|files?|工作目录)/.test(value)) {
    return "browser";
  }
  return null;
}

/**
 * Whether a row of the given focus kind should be hidden in the given
 * section when extras are not being shown. The "changed"/"read" sections
 * are already scoped to the current conversation, so only internal/missing
 * entries are hidden there; the file browser additionally hides
 * unclassified ("other") entries. "artifacts" rows are never hidden.
 */
export function isExtra(kind: FocusKind, section: SectionKind): boolean {
  if (section === "artifacts") {
    return false;
  }
  if (section === "browser") {
    return kind === "internal" || kind === "other";
  }
  return kind === "internal";
}

/** Label for the toggle button that reveals or hides process/system files. */
export function toggleLabel(showExtras: boolean, hiddenCount: number): string {
  return showExtras ? "收起过程文件" : `显示过程 / 系统文件（${hiddenCount}）`;
}

export interface RowInput {
  /** Row identifier, opaque to this module (e.g. a DOM node id or React key). */
  id: string;
  name: string;
  meta: string;
  badgeText?: string | null;
}

export interface RowResult {
  id: string;
  kind: FocusKind;
  hidden: boolean;
}

export interface SectionInput {
  kind: SectionKind;
  rows: readonly RowInput[];
}

export interface SectionResult {
  kind: SectionKind;
  label: string;
  rows: RowResult[];
  empty: boolean;
}

export interface FocusState {
  systemRequested: boolean;
  searchActive: boolean;
  showExtras: boolean;
}

export interface FocusComputation {
  state: FocusState;
  sections: SectionResult[];
  hiddenCount: number;
  toggleLabel: string;
  controlHidden: boolean;
}

/**
 * Classifies and filters every row of every given section against the
 * current request/search state, without reading or writing any DOM.
 */
export function computeFocus(
  sections: readonly SectionInput[],
  systemRequested: boolean,
  searchActive: boolean,
): FocusComputation {
  const showExtras = searchActive || systemRequested;
  let hiddenCount = 0;

  const results: SectionResult[] = sections.map((section) => {
    let visibleRows = 0;
    const rows: RowResult[] = section.rows.map((row) => {
      const kind: FocusKind = isMissingBadge(row.badgeText)
        ? "internal"
        : classifyPath(parseRowPath(row.name, row.meta));
      const extra = isExtra(kind, section.kind);
      if (extra) {
        hiddenCount += 1;
      }
      const hidden = extra && !showExtras;
      if (!hidden) {
        visibleRows += 1;
      }
      return { id: row.id, kind, hidden };
    });
    return {
      kind: section.kind,
      label: SECTION_LABELS[section.kind],
      rows,
      empty: visibleRows === 0 && !showExtras,
    };
  });

  return {
    state: { systemRequested, searchActive, showExtras },
    sections: results,
    hiddenCount,
    toggleLabel: toggleLabel(showExtras, hiddenCount),
    controlHidden: hiddenCount === 0,
  };
}

export interface WorkspaceFocusController {
  /** Current immutable snapshot of request/search state. */
  getState(): FocusState;
  /** Explicitly sets whether the user asked to reveal process/system files. */
  setSystemRequested(value: boolean): void;
  /** Flips the current request state and returns the new value. */
  toggleSystemRequested(): boolean;
  /** Updates whether the rail's search box currently holds a query. */
  setSearchActive(value: boolean): void;
  /** Runs the classification/filtering pass for the given sections. */
  compute(sections: readonly SectionInput[]): FocusComputation;
  /** Releases the controller's internal state. Safe to call more than once. */
  dispose(): void;
}

/**
 * Creates a controller that tracks one rail's focus-toggle state and
 * exposes a pure `compute` method the caller runs against its own row data
 * whenever the rail's contents or state change. Holds no DOM references.
 */
export function createWorkspaceFocusController(): WorkspaceFocusController {
  let systemRequested = false;
  let searchActive = false;
  let disposed = false;

  const assertAlive = (): void => {
    if (disposed) {
      throw new Error("WorkspaceFocusController used after dispose()");
    }
  };

  return {
    getState() {
      assertAlive();
      return { systemRequested, searchActive, showExtras: searchActive || systemRequested };
    },
    setSystemRequested(value: boolean) {
      assertAlive();
      systemRequested = value;
    },
    toggleSystemRequested() {
      assertAlive();
      systemRequested = !systemRequested;
      return systemRequested;
    },
    setSearchActive(value: boolean) {
      assertAlive();
      searchActive = value;
    },
    compute(sections: readonly SectionInput[]) {
      assertAlive();
      return computeFocus(sections, systemRequested, searchActive);
    },
    dispose() {
      disposed = true;
    },
  };
}
