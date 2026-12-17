/**
 * Workbench — status bar module.
 *
 * Ported from the status-bar section of `laolao-workbench.js`
 * (`renderStatusSoon`, `statusFlash`, `renderStatus`, `fitStatus`). All DOM
 * element creation, editor/tab state access, and timers are injected via
 * {@link StatusBarDeps} so this module touches no globals directly.
 *
 * `createStatusBar(deps)` returns a handle with explicit `mount`/`dispose`;
 * nothing runs until `mount` is called, and nothing keeps running after
 * `dispose`.
 */

import type { GitStatus, Tab } from "./types.ts";

/* ───────── injected DOM creation ───────── */

/** Mirrors the `el(tag, className, text)` / `icon(name)` helpers the status
 *  bar is built with upstream. Kept minimal so a test harness can supply a
 *  lightweight fake. */
export interface StatusBarDom {
  el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K];
  icon(name: string): HTMLElement;
}

/* ───────── injected timers ───────── */

export interface StatusBarTimers {
  cancelAnimationFrame?(handle: number): void;
  requestAnimationFrame(callback: () => void): number;
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(handle: number): void;
}

/* ───────── injected editor/model surface ─────────
 * Narrow local interfaces — this module never imports the real editor
 * types, only the handful of members `renderStatus` actually calls. */

export interface StatusBarSelection {
  isEmpty(): boolean;
  startLineNumber: number;
  endLineNumber: number;
}

export interface StatusBarPosition {
  lineNumber: number;
  column: number;
}

export interface StatusBarModelOptions {
  insertSpaces: boolean;
  tabSize: number;
}

export interface StatusBarEditorModel {
  getValueInRange(range: StatusBarSelection): string;
  getOptions(): StatusBarModelOptions;
  getEOL(): string;
  /** Monaco's EndOfLineSequence: 0 = LF, 1 = CRLF. */
  pushEOL(eol: 0 | 1): void;
  getLanguageId(): string;
}

export interface StatusBarEditor<TModel extends StatusBarEditorModel = StatusBarEditorModel> {
  getModel(): TModel | null;
  getSelection(): StatusBarSelection | null;
  getPosition(): StatusBarPosition | null;
  focus(): void;
  trigger(source: string, handlerId: string, payload?: unknown): void;
}

export interface StatusBarMarker {
  severity: number;
}

/** Monaco `MarkerSeverity` values used to bucket the problems count. */
export const MARKER_SEVERITY = { ERROR: 8, WARNING: 4 } as const;

/** Order in which right-side items are hidden when the status bar overflows.
 *  The assistant button is never in this list — it is never hidden. `lsp`,
 *  `ai`, `pr` have no built-in producer; they exist so `extraStatus` items
 *  registered under those keys participate in the same overflow rule. */
export const FIT_HIDE_ORDER = ["enc", "eol", "indent", "lang", "lsp", "ln", "ai", "pr"] as const;

/* ───────── injected workbench state/actions ───────── */

export interface StatusBarState {
  mode: string;
  git?: GitStatus;
  active: string;
}

export interface StatusBarAssistantState {
  isLive(): boolean;
  /** Display name only — "Metre" or "碧琪", with no "working" suffix. */
  label(): string;
}

export interface StatusBarActions {
  openView(view: string): void;
  togglePanel(panel: string, focus?: boolean): void;
  showQuick(prefix: string): void;
  focusComposer(): void;
}

export type ExtraStatusItem<TModel> = (tab: Tab<TModel> | undefined) => HTMLElement | null;

export interface StatusBarDeps<TModel extends StatusBarEditorModel = StatusBarEditorModel> {
  dom: StatusBarDom;
  timers: StatusBarTimers;
  getState(): StatusBarState;
  findTab(path: string): Tab<TModel> | undefined;
  getEditor(): StatusBarEditor<TModel> | null;
  isHeld?(path: string): boolean;
  /** Returns `[]` when no marker source (e.g. monaco) is available yet. */
  getMarkers(): StatusBarMarker[];
  modeName(mode: string): string;
  langName(languageId: string): string;
  absolutePath(path: string): string;
  assistant: StatusBarAssistantState;
  actions: StatusBarActions;
  extraStatusItems(): Iterable<readonly [string, ExtraStatusItem<TModel>]>;
}

/* ───────── pure formatting helpers ───────── */

export function formatBranchSuffix(ahead: number | undefined, behind: number | undefined): string {
  return (behind ? ` ↓${behind}` : "") + (ahead ? ` ↑${ahead}` : "");
}

export function formatPositionLabel(
  lineNumber: number,
  column: number,
  selectedLength: number,
): string {
  const base = `行 ${lineNumber}，列 ${column}`;
  return selectedLength ? `${base}（已选择 ${selectedLength}）` : base;
}

export function formatIndentLabel(insertSpaces: boolean, tabSize: number): string {
  return (insertSpaces ? "空格：" : "制表符：") + tabSize;
}

export function formatEolLabel(eol: string): string {
  return eol === "\r\n" ? "CRLF" : "LF";
}

export function formatAssistantLabel(name: string, live: boolean): string {
  return live ? `${name}工作中` : name;
}

export function countMarkersBySeverity(
  markers: readonly StatusBarMarker[],
  severity: number,
): number {
  return markers.filter((marker) => marker.severity === severity).length;
}

/* ───────── factory ───────── */

export interface StatusBarHandle {
  /** Attach to a mounted status-bar root element. No-op until called. */
  mount(container: HTMLElement): void;
  /** Stop pending timers/frames and detach. Safe to call more than once. */
  dispose(): void;
  /** Immediate full rebuild of the status bar (`renderStatus`). */
  render(): void;
  /** rAF-debounced render, coalescing bursts of updates (`renderStatusSoon`). */
  scheduleRender(): void;
  /** Show a transient message in the flash slot for ~2.6s (`statusFlash`). */
  flash(text: string): void;
  /** Re-run the progressive overflow-hiding pass only (`fitStatus`). */
  fit(): void;
}

export function createStatusBar<TModel extends StatusBarEditorModel = StatusBarEditorModel>(
  deps: StatusBarDeps<TModel>,
): StatusBarHandle {
  let root: HTMLElement | null = null;
  let statusFrame = 0;
  let flashTimer = 0;
  let flashText = "";

  function fitStatus(): void {
    if (!root) {
      return;
    }
    const right = root.lastElementChild as HTMLElement | null;
    if (!right) {
      return;
    }

    const pinkie = right.querySelector<HTMLElement>(":scope > .pk-wb-status__pinkie");
    right.style.minWidth = pinkie ? `${Math.ceil(pinkie.getBoundingClientRect().width)}px` : "";

    const nodes = FIT_HIDE_ORDER.map((key) =>
      right.querySelector<HTMLElement>(`:scope > [data-opt="${key}"]`),
    ).filter((node): node is HTMLElement => node !== null);
    nodes.forEach((node) => {
      node.style.display = "";
    });

    // Right-aligned: overflow pushes the leftmost items past the container's
    // left edge, so scrollWidth can't detect it — check for a child whose
    // own left edge has crossed outside the container instead.
    const isCut = (): boolean => {
      const edge = right.getBoundingClientRect().left - 0.5;
      return Array.from(right.children).some(
        (child) => (child as HTMLElement).offsetWidth && child.getBoundingClientRect().left < edge,
      );
    };

    for (const node of nodes) {
      if (!isCut()) {
        break;
      }
      node.style.display = "none";
    }
  }

  function renderStatus(): void {
    if (!root) {
      return;
    }
    const { dom, actions } = deps;
    const state = deps.getState();

    const left = dom.el("div", "pk-wb-status__side");
    const right = dom.el("div", "pk-wb-status__side");

    const mode = dom.el("span", "pk-wb-status__mode");
    mode.append(dom.el("i", "pk-wb-mark"), dom.el("span", "", deps.modeName(state.mode) || ""));
    left.append(mode);

    const git = state.git;
    if (git?.repo) {
      const branchButton = dom.el("button", "pk-wb-status__item pk-wb-status__branch");
      branchButton.type = "button";
      branchButton.title = `源代码管理 · ${git.branch || "HEAD"}`;
      branchButton.append(
        dom.icon("git-branch"),
        dom.el("span", "pk-wb-status__branch-name", git.branch || "HEAD"),
      );
      const suffix = formatBranchSuffix(git.ahead, git.behind);
      if (suffix) {
        branchButton.append(dom.el("span", "", suffix));
      }
      if (git.changes.length) {
        branchButton.append(dom.el("span", "pk-wb-status__dirty", "*"));
      }
      branchButton.addEventListener("click", () => actions.openView("scm"));
      left.append(branchButton);
    }

    const markers = deps.getMarkers();
    const problems = dom.el("button", "pk-wb-status__item");
    problems.type = "button";
    problems.title = "问题";
    problems.append(
      dom.icon("error"),
      dom.el("span", "", String(countMarkersBySeverity(markers, MARKER_SEVERITY.ERROR))),
      dom.icon("warning"),
      dom.el("span", "", String(countMarkersBySeverity(markers, MARKER_SEVERITY.WARNING))),
    );
    problems.addEventListener("click", () => actions.togglePanel("problems", true));
    problems.dataset.opt = "problems";
    const notice = dom.el("span", "pk-wb-status__flash", flashText);
    if (flashText) {
      notice.classList.add("is-on");
    }
    left.append(problems, notice);

    const tab = deps.findTab(state.active);
    if (tab?.readOnly) {
      const ref = dom.el("span", "pk-wb-status__item", "参考 · 只读");
      ref.title = deps.absolutePath(tab.path);
      left.append(ref);
    }

    const editor = deps.getEditor();
    if (tab?.kind === "text" && tab.model && editor?.getModel() === tab.model) {
      const model = tab.model;
      const sel = editor.getSelection();
      const pos = editor.getPosition();
      if (pos) {
        const selectedLength = sel && !sel.isEmpty() ? model.getValueInRange(sel).length : 0;
        const lnButton = dom.el(
          "button",
          "pk-wb-status__item",
          formatPositionLabel(pos.lineNumber, pos.column, selectedLength),
        );
        lnButton.type = "button";
        lnButton.dataset.opt = "ln";
        lnButton.addEventListener("click", () => actions.showQuick(":"));

        // Re-check at click time: a tool can start writing while the editor stays open.
        const editable = () =>
          !tab.readOnly &&
          !deps.isHeld?.(tab.path) &&
          deps.getState().active === tab.path &&
          deps.findTab(tab.path) === tab &&
          deps.getEditor()?.getModel() === model &&
          tab.model === model;
        const opts = model.getOptions();
        const indentButton = dom.el(
          "button",
          "pk-wb-status__item",
          formatIndentLabel(opts.insertSpaces, opts.tabSize),
        );
        indentButton.type = "button";
        indentButton.dataset.opt = "indent";
        indentButton.addEventListener("click", () => {
          if (!editable()) {
            return;
          }
          const liveEditor = deps.getEditor();
          liveEditor?.focus();
          liveEditor?.trigger("status", "editor.action.indentationToSpaces");
        });

        const eolButton = dom.el("button", "pk-wb-status__item", formatEolLabel(model.getEOL()));
        eolButton.type = "button";
        eolButton.dataset.opt = "eol";
        eolButton.addEventListener("click", () => {
          if (!editable()) {
            return;
          }
          const crlf = model.getEOL() !== "\r\n";
          model.pushEOL(crlf ? 1 : 0);
          tab.eol = crlf ? "crlf" : "lf";
          renderStatus();
        });

        const langButton = dom.el(
          "button",
          "pk-wb-status__item",
          deps.langName(model.getLanguageId()),
        );
        langButton.type = "button";
        langButton.dataset.opt = "lang";
        langButton.addEventListener("click", () => actions.showQuick("#"));

        const enc = dom.el("span", "pk-wb-status__item", "UTF-8");
        enc.dataset.opt = "enc";

        right.append(lnButton, indentButton, enc, eolButton, langButton);
      }
    }

    for (const [key, item] of deps.extraStatusItems()) {
      try {
        const node = item(tab);
        if (node) {
          if (!node.dataset.opt) {
            node.dataset.opt = key;
          }
          right.append(node);
        }
      } catch {
        // An extra-status item throwing must not break the rest of the status bar.
      }
    }

    const live = deps.assistant.isLive();
    const assistantName = deps.assistant.label();
    const pinkie = dom.el(
      "button",
      `pk-wb-status__item pk-wb-status__pinkie${live ? " is-live" : ""}`,
    );
    pinkie.type = "button";
    pinkie.append(
      dom.el("i", "pk-wb-status__dot"),
      dom.el("span", "", formatAssistantLabel(assistantName, live)),
    );
    pinkie.title = "把焦点移到对话输入框";
    pinkie.addEventListener("click", () => actions.focusComposer());
    right.append(pinkie);

    root.replaceChildren(left, right);
    fitStatus();
  }

  function scheduleRender(): void {
    if (!root || statusFrame) {
      return;
    }
    statusFrame = deps.timers.requestAnimationFrame(() => {
      statusFrame = 0;
      renderStatus();
    });
  }

  function flash(text: string): void {
    if (!root) {
      return;
    }
    const node = root.querySelector<HTMLElement>(".pk-wb-status__flash");
    if (!node) {
      return;
    }
    flashText = text;
    node.textContent = text;
    node.classList.add("is-on");
    fitStatus();
    deps.timers.clearTimeout(flashTimer);
    flashTimer = deps.timers.setTimeout(() => {
      flashText = "";
      flashTimer = 0;
      const current = root?.querySelector<HTMLElement>(".pk-wb-status__flash");
      if (current) {
        current.classList.remove("is-on");
        current.textContent = "";
      }
      fitStatus();
    }, 2600);
  }

  function mount(container: HTMLElement): void {
    root = container;
  }

  function dispose(): void {
    deps.timers.clearTimeout(flashTimer);
    flashTimer = 0;
    flashText = "";
    if (statusFrame) {
      deps.timers.cancelAnimationFrame?.(statusFrame);
    }
    statusFrame = 0;
    root = null;
  }

  return { mount, dispose, render: renderStatus, scheduleRender, flash, fit: fitStatus };
}
