/**
 * code-editor.ts — ported from `laolao-workbench-code.js` (the workbench's "write code" capability).
 *
 *  · Language server clients: Python(Pyright) / Go(gopls) / Rust(rust-analyzer) / C·C++(clangd) / Swift(SourceKit) / Shell
 *      completion, hover docs, parameter hints, go-to-definition, find references, rename, formatting, outline,
 *      live diagnostics. (JS/TS/JSON/CSS/HTML keep using Monaco's own built-in language service.)
 *  · AI inline completion (grey ghost text, Tab to accept) and ⌘I inline edit, routed through the companion's fast
 *    models — never competing with the main conversation for a model.
 *  · ▶ Run current file (F5): picks an interpreter/compiler by extension and runs it in the terminal; a
 *    `package.json` lets you pick one of its scripts instead.
 *
 * No module-load side effects. Call `createCodeEditorFeature(deps)` to build an instance, `.mount()` to wire it up,
 * and `.dispose()` to tear everything down again.
 */

import type * as Monaco from "./monaco-types.ts";

export type MonacoApi = Monaco.MonacoApi;

export interface Disposable {
  dispose(): void;
}

/* ────────────────────────── Workbench host (typed DI boundary) ────────────────────────── */

export interface WorkbenchTab {
  path: string;
  model?: Monaco.editor.ITextModel;
  dirty?: boolean;
  readOnly?: boolean;
  kind?: "diff" | string;
  source?: string;
}

export interface WorkbenchState {
  root: string;
  key: string;
  active: string;
  tabs: WorkbenchTab[];
}

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface MenuItem {
  label: string;
  icon?: string;
  key?: string;
  run: () => void;
}

export interface RunContext {
  root: string;
  sessionKey: string;
  active: string;
}

export interface TerminalTypeContext extends RunContext {
  wait: boolean;
  timeoutMs: number;
}

export interface OpenFileOptions {
  pinned?: boolean;
  line?: number;
  column?: number;
}

export interface WorkbenchHost {
  readonly state: WorkbenchState;
  editor?: Monaco.editor.IStandaloneCodeEditor;
  formatters?: Record<string, string>;
  beforeSave?: (tab: WorkbenchTab) => Promise<void> | void;
  toggleFormatOnSave?: () => void;
  openRoutePage?: () => Promise<void> | void;
  runActive?: () => Promise<void> | void;
  inlineEdit?: () => void;
  lspClients?: Map<string, LspClient>;
  readonly extraStatus: Map<string, (tab?: WorkbenchTab) => HTMLElement | null>;
  readonly tabActions: Map<string, (tab?: WorkbenchTab) => HTMLElement | null>;
  rpc<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
  renderStatus(): void;
  renderTabs(): void;
  toast(message: string, action?: ToastAction): void;
  openFile(path: string, opts?: OpenFileOptions): Promise<void> | void;
  showExtension(name: string): void;
  showMenu(items: MenuItem[], x: number, y: number): void;
  openPage(
    id: string,
    title: string,
    icon: string,
    render: (box: HTMLElement) => void,
  ): Promise<void> | void;
  refreshPage(id: string): void;
  absolute(path: string): string;
  basename(path: string): string;
  dirname(path: string): string;
  shellQuote(value: string): string;
  saveAll(): Promise<void>;
  findTab(path: string): WorkbenchTab | undefined;
  togglePanel(name: string, open: boolean): void;
  terminalType(text: string, context: TerminalTypeContext): Promise<void>;
  statusFlash(text: string): void;
}

/* ────────────────────────── JSON-RPC / LSP wire types ────────────────────────── */

export interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface LspStartResult {
  available: boolean;
  id?: string;
  label?: string;
  reason?: string;
}

interface LspPosition {
  line: number;
  character: number;
}

interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

interface LspLocation {
  uri: string;
  range: LspRange;
}

interface LspLocationLink {
  targetUri: string;
  targetRange: LspRange;
  targetSelectionRange?: LspRange;
}

type LspLocationResult =
  | LspLocation
  | LspLocationLink
  | Array<LspLocation | LspLocationLink>
  | null
  | undefined;

interface LspDiagnostic {
  range: LspRange;
  message: string;
  severity?: number;
  source?: string;
  code?: string | number | { value: string | number };
  tags?: number[];
}

export interface PublishDiagnosticsParams {
  version?: number;
  uri: string;
  diagnostics?: LspDiagnostic[];
}

interface LspWorkspaceEdit {
  changes?: Record<string, Array<{ range: LspRange; newText: string }>>;
  documentChanges?: Array<{
    textDocument?: { uri: string; version?: number | null };
    edits: Array<{ range: LspRange; newText: string }>;
  }>;
}

export type MarkupContentInput =
  | string
  | { language?: string; value: string }
  | { kind?: "markdown" | "plaintext"; value: string }
  | Array<string | { language?: string; value: string }>
  | null
  | undefined;

interface LspCompletionItem {
  label: string;
  labelDetails?: { detail?: string; description?: string };
  kind?: number;
  detail?: string;
  documentation?: MarkupContentInput;
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: { range?: LspRange; insert?: LspRange; replace?: LspRange; newText: string };
  additionalTextEdits?: Array<{ range: LspRange; newText: string }>;
  sortText?: string;
  filterText?: string;
  preselect?: boolean;
  commitCharacters?: string[];
  deprecated?: boolean;
  tags?: number[];
}

interface LspCompletionList {
  isIncomplete?: boolean;
  items?: LspCompletionItem[];
}

interface PinkieCompletionItem extends Monaco.languages.CompletionItem {
  lspItem: LspCompletionItem;
  lspClient: LspClient;
}

/* ────────────────────────── Event bus payloads ────────────────────────── */

export interface GatewayEventDetail {
  event: string;
  payload?: unknown;
}

interface LspMessageEventPayload {
  id: string;
  exited?: boolean;
  message?: JsonRpcMessage;
}

interface AiScanEventPayload {
  finished?: boolean;
  done?: number;
  total?: number;
  ok?: number;
  model?: string;
  result?: { ok: boolean; ms?: number; error?: string };
}

export type ModelEventType = "open" | "save" | "close";

export interface ModelEventDetail {
  type: ModelEventType;
  model?: Monaco.editor.ITextModel;
  path?: string;
  absolute?: string;
}

/* ────────────────────────── AI model routing page data ────────────────────────── */

interface RouteTaskInfo {
  label: string;
  custom: boolean;
  models: string[];
}

interface RouteModelStat {
  ok: number;
  fail: number;
  avgMs: number;
  cooling?: number;
  streak?: number;
  lastError?: string;
}

interface RouteCatalogModel {
  id: string;
  name?: string;
  text?: boolean;
  tier?: number;
}

interface RouteTestResult {
  model: string;
  ok: boolean;
  ms?: number;
  error?: string;
}

interface RouteScanState {
  running?: boolean;
  done?: number;
  total?: number;
  ok?: number;
}

interface RouteData {
  error?: string;
  tasks: Record<string, RouteTaskInfo>;
  stats: Record<string, RouteModelStat>;
  catalog: RouteCatalogModel[];
  companion?: string;
  test?: RouteTestResult[];
  scan?: RouteScanState;
}

/* ────────────────────────── Pure helpers (exported, no DI needed) ────────────────────────── */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string | null,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) {
    node.className = cls;
  }
  if (text != null) {
    node.textContent = text;
  }
  return node;
}

export function icon(name: string): HTMLElement {
  const i = el("i", "codicon codicon-" + name);
  i.setAttribute("aria-hidden", "true");
  return i;
}

export interface LocalStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

export function createLocalStore(storage: Storage | undefined, prefix = "pinkie.wb."): LocalStore {
  return {
    get<T>(key: string, fallback: T): T {
      if (!storage) {
        return fallback;
      }
      try {
        const raw = storage.getItem(prefix + key);
        return raw == null ? fallback : (JSON.parse(raw) as T);
      } catch {
        return fallback;
      }
    },
    set(key: string, value: unknown): void {
      if (!storage) {
        return;
      }
      try {
        storage.setItem(prefix + key, JSON.stringify(value));
      } catch {
        /* storage quota or privacy mode — not fatal */
      }
    },
  };
}

/** Monaco language ID → LSP textDocument languageId. */
export const LSP_LANGUAGE_SERVERS: Record<string, string> = {
  python: "python",
  shell: "shellscript",
  go: "go",
  rust: "rust",
  c: "c",
  cpp: "cpp",
  "objective-c": "objective-c",
  swift: "swift",
  yaml: "yaml",
  dockerfile: "dockerfile",
  php: "php",
  lua: "lua",
  java: "java",
  kotlin: "kotlin",
  markdown: "markdown",
  sql: "sql",
};

/** monaco language id → the extension-market item that provides its language server, for the "not installed" status link. */
export const EXTENSION_MARKET_NAME_FOR_LANGUAGE: Record<string, string> = {
  python: "Pyright",
  shell: "Bash Language Server",
  go: "gopls",
  rust: "rust-analyzer",
  yaml: "YAML",
  dockerfile: "Dockerfile",
  php: "Intelephense",
  lua: "Lua Language Server",
  java: "JDT",
  kotlin: "Kotlin Language Server",
  markdown: "Marksman",
  sql: "sqls",
};

export function toMarkupContent(input: MarkupContentInput): { value: string } | undefined {
  if (!input) {
    return undefined;
  }
  if (typeof input === "string") {
    return { value: input };
  }
  if (Array.isArray(input)) {
    return {
      value: input
        .map((item) =>
          typeof item === "string"
            ? item
            : "```" + (item.language || "") + "\n" + item.value + "\n```",
        )
        .join("\n\n"),
    };
  }
  if ("kind" in input && input.kind) {
    return {
      value:
        input.kind === "markdown"
          ? input.value
          : input.value.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&"),
    };
  }
  if ("language" in input && input.language) {
    return { value: "```" + input.language + "\n" + input.value + "\n```" };
  }
  return { value: String(input.value ?? "") };
}

export function formatSeconds(ms: number | undefined): string {
  if (!ms) {
    return "—";
  }
  return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + " 秒";
}

export const MODEL_TIER_LABELS = ["轻量", "标准", "较强", "最强"];

export interface PathTools {
  quote(value: string): string;
  basename(path: string): string;
  dirname(path: string): string;
}

export function extensionOf(path: string, basename: (p: string) => string): string {
  const match = /\.([^.]+)$/.exec(basename(path));
  return (match?.[1] ?? "").toLowerCase();
}

/** Picks the shell command used to run a file by extension. Mirrors the F5 "run current file" mapping. */
export function runCommandFor(path: string, tools: PathTools, manifest = ""): string {
  const name = tools.basename(path);
  const dir = tools.dirname(path) || ".";
  const file = tools.quote(path);
  const out = tools.quote("/tmp/pinkie-run-" + name.replace(/\W/g, "_"));
  switch (extensionOf(path, tools.basename)) {
    // Only one interpreter/compiler is picked per run; if it errors, we don't retry with another.
    case "py":
      return (
        "if [ -x .venv/bin/python ]; then .venv/bin/python " +
        file +
        "; elif [ -x venv/bin/python ]; then venv/bin/python " +
        file +
        "; else python3 " +
        file +
        "; fi"
      );
    case "js":
    case "mjs":
    case "cjs":
      return "node " + file;
    case "ts":
    case "mts":
    case "cts":
      return "node " + file;
    case "tsx":
    case "jsx":
      return "deno run -A " + file;
    case "go":
      return manifest ? "(cd " + tools.quote(dir) + " && go run .)" : "go run " + file;
    case "rs":
      return manifest
        ? "cargo run --manifest-path " + tools.quote(manifest)
        : "rustc --edition 2021 " + file + " -o " + out + " && " + out;
    case "c":
      return "cc -std=c17 -Wall -g " + file + " -o " + out + " && " + out;
    case "cc":
    case "cpp":
    case "cxx":
      return "c++ -std=c++20 -Wall -g " + file + " -o " + out + " && " + out;
    case "m":
      return "clang -fobjc-arc -framework Foundation " + file + " -o " + out + " && " + out;
    case "java":
      return "java " + file;
    case "swift":
      return "swift " + file;
    case "kt":
    case "kts":
      return "kotlinc -script " + file;
    case "rb":
      return "ruby " + file;
    case "php":
      return "php " + file;
    case "pl":
      return "perl " + file;
    case "lua":
      return "lua " + file;
    case "sh":
    case "bash":
      return "bash " + file;
    case "zsh":
      return "zsh " + file;
    case "html":
    case "htm":
      return "open " + file;
    default:
      return "";
  }
}

/* ────────────────────────── LSP client ────────────────────────── */

export interface LspClientHandlers {
  onStarted(client: LspClient): void;
  onApplyEdit(edit: unknown, client: LspClient): boolean;
  onDiagnostics(params: PublishDiagnosticsParams, client: LspClient): void;
  onProgress(): void;
  onShowMessage(text: string): void;
}

export type LspClientState = "starting" | "ready" | "missing" | "error" | "stopped";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class LspClient {
  readonly language: string;
  readonly root: string;
  id = "";
  label = "";
  reason = "";
  progress = "";
  state: LspClientState = "starting";
  caps: Record<string, unknown> = {};
  ready: Promise<boolean> | null = null;
  private seq = 0;
  private readonly pending = new Map<number, PendingRequest>();

  constructor(
    language: string,
    root: string,
    private readonly rpc: WorkbenchHost["rpc"],
    private readonly fileUri: (absolutePath: string) => string,
    private readonly handlers: LspClientHandlers,
  ) {
    this.language = language;
    this.root = root;
  }

  private retired = false;

  stop(exited = false): Promise<unknown> {
    if (this.retired) {
      return Promise.resolve();
    }
    this.retired = true;
    this.state = "stopped";
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error("语言服务已停止"));
    }
    this.pending.clear();
    return this.id && !exited
      ? this.rpc("pinkie.lsp.stop", { id: this.id }).catch(() => {})
      : Promise.resolve();
  }

  async start(): Promise<boolean> {
    const result = await this.rpc<LspStartResult>(
      "pinkie.lsp.start",
      { language: this.language },
      20000,
    );
    if (this.retired) {
      if (result.available && result.id) {
        await this.rpc("pinkie.lsp.stop", { id: result.id }).catch(() => {});
      }
      return false;
    }
    if (!result.available) {
      this.state = "missing";
      this.reason = result.reason ?? "";
      this.label = result.label ?? "";
      return false;
    }
    this.id = result.id ?? "";
    this.label = result.label ?? "";
    this.handlers.onStarted(this);
    const rootUri = this.fileUri(this.root);
    const init = await this.request<{ capabilities?: Record<string, unknown> }>(
      "initialize",
      {
        processId: null,
        clientInfo: { name: "碧琪工作台", version: "1" },
        locale: "zh-cn",
        rootUri,
        rootPath: this.root,
        workspaceFolders: [{ uri: rootUri, name: this.root.split("/").pop() }],
        capabilities: {
          workspace: {
            configuration: true,
            workspaceFolders: true,
            applyEdit: true,
            workspaceEdit: { documentChanges: true },
            didChangeConfiguration: { dynamicRegistration: true },
          },
          textDocument: {
            synchronization: { didSave: true, dynamicRegistration: false },
            completion: {
              completionItem: {
                snippetSupport: true,
                documentationFormat: ["markdown", "plaintext"],
                insertReplaceSupport: true,
                labelDetailsSupport: true,
                resolveSupport: { properties: ["documentation", "detail"] },
              },
              contextSupport: true,
            },
            hover: { contentFormat: ["markdown", "plaintext"] },
            signatureHelp: {
              signatureInformation: {
                documentationFormat: ["markdown", "plaintext"],
                parameterInformation: { labelOffsetSupport: true },
                activeParameterSupport: true,
              },
            },
            definition: { linkSupport: true },
            typeDefinition: { linkSupport: true },
            implementation: { linkSupport: true },
            references: {},
            documentHighlight: {},
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
            formatting: {},
            rangeFormatting: {},
            rename: { prepareSupport: false },
            publishDiagnostics: { relatedInformation: true, tagSupport: { valueSet: [1, 2] } },
            codeAction: {
              codeActionLiteralSupport: {
                codeActionKind: { valueSet: ["quickfix", "refactor", "source"] },
              },
            },
          },
          window: { workDoneProgress: true, showMessage: {} },
          general: { positionEncodings: ["utf-16"] },
        },
        initializationOptions: {},
      },
      60000,
    );
    if (this.retired) {
      return false;
    }
    this.caps = init?.capabilities ?? {};
    this.notify("initialized", {});
    this.state = "ready";
    return true;
  }

  request<T = unknown>(method: string, params: unknown, timeout = 15000): Promise<T> {
    if (this.retired) {
      return Promise.reject(new Error("语言服务已停止"));
    }
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(method + " 超时"));
      }, timeout);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.rpc("pinkie.lsp.send", {
        id: this.id,
        message: { jsonrpc: "2.0", id, method, params },
      }).catch((error: Error) => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  notify(method: string, params: unknown): void {
    void this.rpc("pinkie.lsp.send", {
      id: this.id,
      message: { jsonrpc: "2.0", method, params },
    }).catch(() => {});
  }

  reply(id: number, result: unknown): void {
    void this.rpc("pinkie.lsp.send", {
      id: this.id,
      message: { jsonrpc: "2.0", id, result },
    }).catch(() => {});
  }

  receive(message: JsonRpcMessage): void {
    if (message.id != null && !message.method) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        return;
      }
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        pending.reject(new Error(message.error.message || "LSP 错误"));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    const { method, params } = message;
    if (message.id != null) {
      if (method === "workspace/configuration") {
        const items = (params as { items?: unknown[] } | undefined)?.items ?? [];
        this.reply(
          message.id,
          items.map(() => null),
        );
        return;
      }
      if (method === "workspace/workspaceFolders") {
        this.reply(message.id, [
          { uri: this.fileUri(this.root), name: this.root.split("/").pop() },
        ]);
        return;
      }
      if (method === "workspace/applyEdit") {
        let applied = false;
        try {
          applied = this.handlers.onApplyEdit(
            (params as { edit?: unknown } | undefined)?.edit,
            this,
          );
        } catch {
          // A malformed edit or a Monaco rejection must still receive a response.
        }
        this.reply(
          message.id,
          applied
            ? { applied }
            : { applied, failureReason: "无法应用修改，请检查文件是否打开、可写且版本一致。" },
        );
        return;
      }
      this.reply(message.id, null);
      return;
    }
    if (method === "textDocument/publishDiagnostics") {
      this.handlers.onDiagnostics(params as PublishDiagnosticsParams, this);
      return;
    }
    if (method === "$/progress") {
      const value = (params as { value?: { kind?: string; title?: string } } | undefined)?.value;
      if (value?.kind === "begin") {
        this.progress = value.title || "分析中";
      }
      if (value?.kind === "end") {
        this.progress = "";
      }
      this.handlers.onProgress();
      return;
    }
    if (method === "window/showMessage" && (params as { type?: number } | undefined)?.type === 1) {
      this.handlers.onShowMessage(this.label + "：" + (params as { message?: string }).message);
    }
  }
}

/* ────────────────────────── Feature factory ────────────────────────── */

export interface CodeEditorDeps {
  monaco: MonacoApi;
  workbench: WorkbenchHost;
}

export interface CodeEditorFeature extends Disposable {
  mount(): void;
}

export function createCodeEditorFeature(deps: CodeEditorDeps): CodeEditorFeature {
  const { monaco, workbench: wb } = deps;
  const store = createLocalStore(typeof localStorage === "undefined" ? undefined : localStorage);

  let mounted = false;
  const toDispose: Array<Monaco.IDisposable | undefined> = [];
  const windowListeners: Array<[string, EventListener]> = [];
  const documentListeners: Array<[string, EventListener, boolean?]> = [];

  const K = monaco.languages.CompletionItemKind;
  const completionKindTable: Array<Monaco.languages.CompletionItemKind | null> = [
    null,
    K.Text,
    K.Method,
    K.Function,
    K.Constructor,
    K.Field,
    K.Variable,
    K.Class,
    K.Interface,
    K.Module,
    K.Property,
    K.Unit,
    K.Value,
    K.Enum,
    K.Keyword,
    K.Snippet,
    K.Color,
    K.File,
    K.Reference,
    K.Folder,
    K.EnumMember,
    K.Constant,
    K.Struct,
    K.Event,
    K.Operator,
    K.TypeParameter,
  ];
  const severityTable: Array<Monaco.MarkerSeverity | null> = [
    null,
    monaco.MarkerSeverity.Error,
    monaco.MarkerSeverity.Warning,
    monaco.MarkerSeverity.Info,
    monaco.MarkerSeverity.Hint,
  ];

  const toRange = (r: LspRange): Monaco.Range =>
    new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
  const toPos = (p: Monaco.Position): LspPosition => ({
    line: p.lineNumber - 1,
    character: p.column - 1,
  });
  const fileUri = (absolutePath: string): string => monaco.Uri.file(absolutePath).toString();

  // The shell normalizes both relative and absolute paths to one leading
  // slash. Use the tab's original path and avoid decoding Uri.path twice.
  function tabPath(resource: Monaco.Uri) {
    const tab = wb.state.tabs.find(
      (item) =>
        item.model &&
        (item.model.uri === resource ||
          (resource.scheme === "pinkie" && item.model.uri.path === resource.path)),
    );
    return tab?.path ?? (resource.path ?? "").replace(/^\//, "");
  }

  function workbenchPath(uri: string): string {
    const absolute = monaco.Uri.parse(uri).fsPath ?? "";
    const root = wb.state.root.replace(/\/$/, "");
    return absolute.startsWith(root + "/") ? absolute.slice(root.length + 1) : absolute;
  }
  function modelUri(uri: string): Monaco.Uri {
    // The shell accepts both absolute and project-relative tab paths.
    const existing = wb.state.tabs.find(
      (tab) => tab.model && !tab.model.isDisposed() && fileUri(wb.absolute(tab.path)) === uri,
    );
    if (existing?.model) {
      return existing.model.uri;
    }
    return monaco.Uri.from({
      scheme: "pinkie",
      path: "/" + workbenchPath(uri).replace(/^\/+/, ""),
    });
  }

  // key: root + '\0' + language-server-id → client
  const clients = new Map<string, LspClient>();
  // key: language-server instance id → client
  const byId = new Map<string, LspClient>();

  interface OpenDocument {
    model: Monaco.editor.ITextModel;
    client: LspClient;
    version: number;
    uri: string;
    timer?: ReturnType<typeof setTimeout>;
    changes?: Disposable;
    disposal?: Disposable;
  }
  // key: monaco model uri string → open LSP document
  const docs = new Map<string, OpenDocument>();

  const opening = new WeakMap<Monaco.editor.ITextModel, symbol>();

  function closeDocument(key: string, model: Monaco.editor.ITextModel) {
    opening.delete(model);
    const doc = docs.get(key);
    if (doc?.model !== model) {
      return;
    }
    detachDocument(key);
    doc.client.notify("textDocument/didClose", { textDocument: { uri: doc.uri } });
  }

  function detachDocument(key: string) {
    const doc = docs.get(key);
    if (!doc) {
      return;
    }
    docs.delete(key);
    clearTimeout(doc.timer);
    doc.changes?.dispose();
    doc.disposal?.dispose();
  }

  // Capture every potential target before awaiting a rename or code action.
  // LSP versions track flushed changes; Monaco versions also include local typing.
  function workspaceSnapshot() {
    const targets = new Map<string, { model: Monaco.editor.ITextModel; current: () => boolean }>();
    for (const tab of wb.state.tabs) {
      const model = tab.model;
      if (model && !model.isDisposed()) {
        targets.set(fileUri(wb.absolute(tab.path)), { model, current: modelGuard(model, tab) });
      }
    }
    return targets;
  }

  function prepareWorkspaceEdit(
    edit: LspWorkspaceEdit,
    targets: ReturnType<typeof workspaceSnapshot>,
  ) {
    if (!edit || (!edit.changes && !edit.documentChanges)) {
      return null;
    }
    const groups = new Map<Monaco.editor.ITextModel, Monaco.languages.IWorkspaceTextEdit[]>();
    const ranges = new Map<Monaco.editor.ITextModel, LspRange[]>();
    const compare = (a: LspPosition, b: LspPosition) =>
      a.line - b.line || a.character - b.character;
    const add = (
      uri: string,
      list: Array<{ range: LspRange; newText: string }>,
      version?: number | null,
    ) => {
      const target = targets.get(uri);
      if (!target?.current() || !Array.isArray(list)) {
        return false;
      }
      const { model } = target;
      const doc = docs.get(model.uri.toString());
      if (doc?.timer || (version != null && (doc?.model !== model || doc.version !== version))) {
        return false;
      }
      const valid = (p: LspPosition) =>
        Number.isInteger(p.line) &&
        p.line >= 0 &&
        p.line < model.getLineCount() &&
        Number.isInteger(p.character) &&
        p.character >= 0 &&
        p.character < model.getLineMaxColumn(p.line + 1);
      const group = groups.get(model) ?? [];
      const spans = ranges.get(model) ?? [];
      for (const { range, newText } of list) {
        if (
          typeof newText !== "string" ||
          !valid(range.start) ||
          !valid(range.end) ||
          compare(range.end, range.start) < 0
        ) {
          return false;
        }
        spans.push(range);
        group.push({
          resource: model.uri,
          versionId: model.getVersionId(),
          textEdit: { range: toRange(range), text: newText },
        });
      }
      groups.set(model, group);
      ranges.set(model, spans);
      return true;
    };
    for (const [uri, list] of Object.entries(edit.changes ?? {})) {
      if (!add(uri, list)) {
        return null;
      }
    }
    for (const change of edit.documentChanges ?? []) {
      const id = change.textDocument;
      if (!id || !add(id.uri, change.edits, id.version)) {
        return null;
      }
    }
    // Validate overlap without changing the order of same-position insertions.
    for (const spans of ranges.values()) {
      spans.sort((a, b) => compare(a.start, b.start) || compare(a.end, b.end));
      if (spans.some((span, i) => i > 0 && compare(span.start, spans[i - 1].end) < 0)) {
        return null;
      }
    }
    return groups;
  }

  function providerEdits(source: OpenDocument) {
    const targets = workspaceSnapshot();
    return (edit: LspWorkspaceEdit) => {
      if (docs.get(source.model.uri.toString()) !== source || !targets.get(source.uri)?.current()) {
        return null;
      }
      const groups = prepareWorkspaceEdit(edit, targets);
      return groups ? [...groups.values()].flat() : null;
    };
  }

  function publishDiagnosticsToModel(params: PublishDiagnosticsParams, client: LspClient): void {
    const doc = docs.get(modelUri(params.uri).toString());
    if (
      !doc ||
      doc.client !== client ||
      doc.uri !== params.uri ||
      client.root !== wb.state.root ||
      doc.model.isDisposed() ||
      doc.timer ||
      (params.version != null && params.version !== doc.version)
    ) {
      return;
    }
    const { model } = doc;
    monaco.editor.setModelMarkers(
      model,
      "lsp",
      (params.diagnostics ?? []).map((d) => ({
        severity: severityTable[d.severity || 1] ?? monaco.MarkerSeverity.Error,
        message: d.message,
        source: d.source,
        code:
          typeof d.code === "object"
            ? String(d.code?.value ?? "")
            : d.code != null
              ? String(d.code)
              : undefined,
        startLineNumber: d.range.start.line + 1,
        startColumn: d.range.start.character + 1,
        endLineNumber: d.range.end.line + 1,
        endColumn: d.range.end.character + 1,
        tags: (d.tags ?? []).map((t) =>
          t === 1 ? monaco.MarkerTag.Unnecessary : monaco.MarkerTag.Deprecated,
        ),
      })),
    );
  }

  const clientHandlers: LspClientHandlers = {
    onStarted(client) {
      byId.set(client.id, client);
    },
    onApplyEdit(edit, client) {
      if (!mounted || wb.state.root !== client.root || byId.get(client.id) !== client) {
        return false;
      }
      const groups = prepareWorkspaceEdit(edit as LspWorkspaceEdit, workspaceSnapshot());
      if (!groups) {
        return false;
      }
      for (const [model, edits] of groups) {
        model.pushEditOperations(
          [],
          edits.map((e) => e.textEdit),
          () => null,
        );
      }
      return true;
    },
    onDiagnostics: publishDiagnosticsToModel,
    onProgress() {
      wb.renderStatus();
    },
    onShowMessage(text) {
      wb.toast(text);
    },
  };

  // The gateway keys servers by language family. Document language IDs are
  // separate: clangd serves three languages and Bash expects "shellscript".
  function serverLanguage(language: string) {
    return language === "cpp" || language === "objective-c" ? "c" : language;
  }

  async function clientFor(language: string): Promise<LspClient | null> {
    const lsp = serverLanguage(language);
    if (!LSP_LANGUAGE_SERVERS[language] || !wb.state.root) {
      return null;
    }
    const key = wb.state.root + "\0" + lsp;
    let client = clients.get(key);
    if (!client) {
      const created = new LspClient(lsp, wb.state.root, wb.rpc.bind(wb), fileUri, clientHandlers);
      client = created;
      clients.set(key, created);
      created.ready = created
        .start()
        .catch((error: Error) => {
          if (created.state === "stopped") {
            return false;
          }
          created.state = "error";
          created.reason = error.message;
          return false;
        })
        .finally(() => {
          if (mounted && clients.get(key) === created) {
            wb.renderStatus();
          }
        });
      wb.renderStatus();
    }
    return (await client.ready) ? client : null;
  }

  function flush(model: Monaco.editor.ITextModel): OpenDocument | null {
    const doc = docs.get(model.uri.toString());
    if (doc?.model !== model) {
      return null;
    }
    if (doc.timer) {
      clearTimeout(doc.timer);
      doc.timer = undefined;
      doc.version++;
      doc.client.notify("textDocument/didChange", {
        textDocument: { uri: doc.uri, version: doc.version },
        contentChanges: [{ text: model.getValue() }],
      });
    }
    return doc;
  }

  async function handleModelEvent(detail: ModelEventDetail): Promise<void> {
    const { type, model, absolute } = detail;
    if (!model || (model.isDisposed?.() && type !== "close")) {
      return;
    }
    const key = model.uri.toString();
    if (type === "close") {
      closeDocument(key, model);
      return;
    }
    if (type === "save") {
      // The server must see all edits before it runs its save hooks.
      const doc = flush(model);
      if (doc) {
        doc.client.notify("textDocument/didSave", {
          textDocument: { uri: doc.uri },
          text: model.getValue(),
        });
      }
      return;
    }
    const token = Symbol();
    opening.set(model, token);
    const language = model.getLanguageId();
    const client = await clientFor(language);
    if (opening.get(model) !== token) {
      return;
    }
    opening.delete(model);
    if (
      !mounted ||
      !client ||
      model.isDisposed() ||
      docs.has(key) ||
      model.getLanguageId() !== language ||
      clients.get(wb.state.root + "\0" + serverLanguage(language)) !== client
    ) {
      return;
    }
    const doc: OpenDocument = { model, client, version: 1, uri: fileUri(absolute ?? "") };
    docs.set(key, doc);
    client.notify("textDocument/didOpen", {
      textDocument: {
        uri: doc.uri,
        languageId: LSP_LANGUAGE_SERVERS[language],
        version: 1,
        text: model.getValue(),
      },
    });
    doc.changes = model.onDidChangeContent(() => {
      clearTimeout(doc.timer);
      doc.timer = setTimeout(() => {
        if (docs.get(key) !== doc || model.isDisposed()) {
          return;
        }
        flush(model);
      }, 160);
    });
    doc.disposal = model.onWillDispose?.(() => {
      monaco.editor.setModelMarkers(model, "lsp", []);
      closeDocument(key, model);
    });
  }

  function dispatchModelEvent(detail: ModelEventDetail): void {
    window.dispatchEvent(new CustomEvent<ModelEventDetail>("pinkie:wb-model", { detail }));
  }
  function resyncTab(tab: WorkbenchTab): void {
    if (!tab.model) {
      return;
    }
    dispatchModelEvent({
      type: "open",
      path: tab.path,
      model: tab.model,
      absolute: wb.absolute(tab.path),
    });
  }

  /* ── providers (completion, hover, signature help, navigation, symbols, formatting, rename, code actions) ── */

  const registeredLanguages = new Set<string>();
  function registerProviders(language: string): void {
    if (registeredLanguages.has(language) || !LSP_LANGUAGE_SERVERS[language]) {
      return;
    }
    registeredLanguages.add(language);
    const docFor = (model: Monaco.editor.ITextModel) => flush(model);

    toDispose.push(
      monaco.languages.registerCompletionItemProvider(language, {
        triggerCharacters: [".", ":", ">", '"', "'", "/", "@", "<", "(", ",", " ", "$", "-", "#"],
        async provideCompletionItems(model, position, context) {
          const doc = docFor(model);
          if (!doc) {
            return { suggestions: [] };
          }
          const trig = doc.client.caps.completionProvider as
            | { triggerCharacters?: string[] }
            | undefined;
          if (
            context.triggerKind === 1 &&
            context.triggerCharacter &&
            !(trig?.triggerCharacters ?? []).includes(context.triggerCharacter)
          ) {
            return { suggestions: [] };
          }
          let result: LspCompletionList | LspCompletionItem[] | undefined;
          try {
            result = await doc.client.request("textDocument/completion", {
              textDocument: { uri: doc.uri },
              position: toPos(position),
              context: {
                triggerKind: context.triggerKind === 1 ? 2 : context.triggerKind === 2 ? 3 : 1,
                triggerCharacter: context.triggerCharacter,
              },
            });
          } catch {
            return { suggestions: [] };
          }
          const items = Array.isArray(result) ? result : (result?.items ?? []);
          const word = model.getWordUntilPosition(position);
          const fallback = new monaco.Range(
            position.lineNumber,
            word.startColumn,
            position.lineNumber,
            word.endColumn,
          );
          return {
            incomplete: !Array.isArray(result) && Boolean(result?.isIncomplete),
            suggestions: items.slice(0, 400).map((item): PinkieCompletionItem => {
              const edit = item.textEdit;
              const range = edit
                ? edit.range
                  ? toRange(edit.range)
                  : {
                      insert: toRange(edit.insert as LspRange),
                      replace: toRange(edit.replace as LspRange),
                    }
                : fallback;
              return {
                label: item.labelDetails
                  ? {
                      label: item.label,
                      detail: item.labelDetails.detail,
                      description: item.labelDetails.description,
                    }
                  : item.label,
                kind: completionKindTable[item.kind ?? 0] ?? K.Text,
                detail: item.detail,
                documentation: toMarkupContent(item.documentation),
                insertText: edit?.newText ?? item.insertText ?? item.label,
                insertTextRules:
                  item.insertTextFormat === 2
                    ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
                    : 0,
                range,
                sortText: item.sortText,
                filterText: item.filterText,
                preselect: item.preselect,
                additionalTextEdits: (item.additionalTextEdits ?? []).map((e) => ({
                  range: toRange(e.range),
                  text: e.newText,
                })),
                commitCharacters: item.commitCharacters,
                tags:
                  item.deprecated || item.tags?.includes(1)
                    ? [monaco.languages.CompletionItemTag.Deprecated]
                    : undefined,
                lspItem: item,
                lspClient: doc.client,
              };
            }),
          };
        },
        async resolveCompletionItem(item) {
          const pinkieItem = item as PinkieCompletionItem;
          const resolveProvider = (
            pinkieItem.lspClient?.caps.completionProvider as
              | { resolveProvider?: boolean }
              | undefined
          )?.resolveProvider;
          if (!resolveProvider || item.documentation) {
            return item;
          }
          try {
            const r = await pinkieItem.lspClient.request<LspCompletionItem>(
              "completionItem/resolve",
              pinkieItem.lspItem,
              4000,
            );
            pinkieItem.documentation = toMarkupContent(r.documentation);
            pinkieItem.detail = r.detail || pinkieItem.detail;
          } catch {
            /* best-effort resolve */
          }
          return pinkieItem;
        },
      }),
    );

    toDispose.push(
      monaco.languages.registerHoverProvider(language, {
        async provideHover(model, position) {
          const doc = docFor(model);
          if (!doc) {
            return null;
          }
          try {
            const r = await doc.client.request<{ contents?: MarkupContentInput; range?: LspRange }>(
              "textDocument/hover",
              { textDocument: { uri: doc.uri }, position: toPos(position) },
            );
            if (!r?.contents) {
              return null;
            }
            const m = toMarkupContent(r.contents);
            return m?.value
              ? { contents: [m], range: r.range ? toRange(r.range) : undefined }
              : null;
          } catch {
            return null;
          }
        },
      }),
    );

    toDispose.push(
      monaco.languages.registerSignatureHelpProvider(language, {
        signatureHelpTriggerCharacters: ["(", ","],
        signatureHelpRetriggerCharacters: [")"],
        async provideSignatureHelp(model, position) {
          const doc = docFor(model);
          if (!doc) {
            return null;
          }
          try {
            const r = await doc.client.request<{
              activeSignature?: number;
              activeParameter?: number;
              signatures: Array<{
                label: string;
                documentation?: MarkupContentInput;
                parameters?: Array<{
                  label: string | [number, number];
                  documentation?: MarkupContentInput;
                }>;
                activeParameter?: number;
              }>;
            }>("textDocument/signatureHelp", {
              textDocument: { uri: doc.uri },
              position: toPos(position),
            });
            if (!r?.signatures?.length) {
              return null;
            }
            return {
              value: {
                activeSignature: r.activeSignature || 0,
                activeParameter: r.activeParameter || 0,
                signatures: r.signatures.map((s) => ({
                  label: s.label,
                  documentation: toMarkupContent(s.documentation),
                  parameters: (s.parameters ?? []).map((p) => ({
                    label: p.label,
                    documentation: toMarkupContent(p.documentation),
                  })),
                  activeParameter: s.activeParameter,
                })),
              },
              dispose() {},
            };
          } catch {
            return null;
          }
        },
      }),
    );

    const toLocations = (r: LspLocationResult): Array<{ uri: Monaco.Uri; range: Monaco.Range }> =>
      (Array.isArray(r) ? r : r ? [r] : []).map((l) =>
        "targetUri" in l
          ? { uri: modelUri(l.targetUri), range: toRange(l.targetSelectionRange || l.targetRange) }
          : { uri: modelUri(l.uri), range: toRange(l.range) },
      );
    const nav =
      (method: string) => async (model: Monaco.editor.ITextModel, position: Monaco.Position) => {
        const doc = docFor(model);
        if (!doc) {
          return null;
        }
        try {
          return toLocations(
            await doc.client.request<LspLocationResult>(method, {
              textDocument: { uri: doc.uri },
              position: toPos(position),
            }),
          );
        } catch {
          return null;
        }
      };
    toDispose.push(
      monaco.languages.registerDefinitionProvider(language, {
        provideDefinition: nav("textDocument/definition"),
      }),
    );
    toDispose.push(
      monaco.languages.registerTypeDefinitionProvider(language, {
        provideTypeDefinition: nav("textDocument/typeDefinition"),
      }),
    );
    toDispose.push(
      monaco.languages.registerImplementationProvider(language, {
        provideImplementation: nav("textDocument/implementation"),
      }),
    );
    toDispose.push(
      monaco.languages.registerReferenceProvider(language, {
        async provideReferences(model, position, context) {
          const doc = docFor(model);
          if (!doc) {
            return null;
          }
          try {
            return toLocations(
              await doc.client.request<LspLocationResult>("textDocument/references", {
                textDocument: { uri: doc.uri },
                position: toPos(position),
                context: { includeDeclaration: context.includeDeclaration },
              }),
            );
          } catch {
            return null;
          }
        },
      }),
    );

    toDispose.push(
      monaco.languages.registerDocumentHighlightProvider(language, {
        async provideDocumentHighlights(model, position) {
          const doc = docFor(model);
          if (!doc || !doc.client.caps.documentHighlightProvider) {
            return null;
          }
          try {
            const r = await doc.client.request<Array<{ range: LspRange; kind?: number }>>(
              "textDocument/documentHighlight",
              { textDocument: { uri: doc.uri }, position: toPos(position) },
            );
            return (r ?? []).map((h) => ({ range: toRange(h.range), kind: (h.kind || 1) - 1 }));
          } catch {
            return null;
          }
        },
      }),
    );

    interface LspDocumentSymbol {
      name: string;
      detail?: string;
      kind?: number;
      range?: LspRange;
      selectionRange?: LspRange;
      children?: LspDocumentSymbol[];
      containerName?: string;
      location?: { range: LspRange };
    }
    toDispose.push(
      monaco.languages.registerDocumentSymbolProvider(language, {
        async provideDocumentSymbols(model) {
          const doc = docFor(model);
          if (!doc) {
            return [];
          }
          try {
            const r = await doc.client.request<LspDocumentSymbol[]>("textDocument/documentSymbol", {
              textDocument: { uri: doc.uri },
            });
            const conv = (s: LspDocumentSymbol): Monaco.languages.DocumentSymbol =>
              s.location
                ? {
                    name: s.name,
                    detail: s.containerName || "",
                    kind: (s.kind || 1) - 1,
                    tags: [],
                    range: toRange(s.location.range),
                    selectionRange: toRange(s.location.range),
                    children: [],
                  }
                : {
                    name: s.name,
                    detail: s.detail || "",
                    kind: (s.kind || 1) - 1,
                    tags: [],
                    range: toRange(s.range as LspRange),
                    selectionRange: toRange(s.selectionRange || (s.range as LspRange)),
                    children: (s.children ?? []).map(conv),
                  };
            return (r ?? []).map(conv);
          } catch {
            return [];
          }
        },
      }),
    );

    toDispose.push(
      monaco.languages.registerDocumentFormattingEditProvider(language, {
        async provideDocumentFormattingEdits(model, options) {
          const doc = docFor(model);
          if (!doc || !doc.client.caps.documentFormattingProvider) {
            return [];
          }
          const current = modelGuard(model);
          if (!current()) {
            return [];
          }
          try {
            const r = await doc.client.request<Array<{ range: LspRange; newText: string }>>(
              "textDocument/formatting",
              {
                textDocument: { uri: doc.uri },
                options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
              },
              20000,
            );
            if (!current() || docs.get(model.uri.toString()) !== doc) {
              return [];
            }
            return (r ?? []).map((e) => ({ range: toRange(e.range), text: e.newText }));
          } catch (error) {
            wb.toast("格式化失败：" + (error as Error).message);
            return [];
          }
        },
      }),
    );

    toDispose.push(
      monaco.languages.registerRenameProvider(language, {
        async provideRenameEdits(model, position, newName) {
          const doc = docFor(model);
          if (!doc) {
            return null;
          }
          const prepare = providerEdits(doc);
          const r = await doc.client.request<LspWorkspaceEdit>(
            "textDocument/rename",
            { textDocument: { uri: doc.uri }, position: toPos(position), newName },
            20000,
          );
          if (!r) {
            return null;
          }
          const edits = prepare(r);
          if (!edits) {
            wb.toast("无法重命名，请确认相关文件均已打开、可写且没有新的修改。");
            return null;
          }
          return { edits };
        },
      }),
    );

    toDispose.push(
      monaco.languages.registerCodeActionProvider(language, {
        async provideCodeActions(model, range, context) {
          const doc = docFor(model);
          if (!doc || !doc.client.caps.codeActionProvider) {
            return { actions: [], dispose() {} };
          }
          try {
            const prepare = providerEdits(doc);
            const diagnostics = context.markers
              .filter((m) => m.owner === "lsp")
              .map((m) => ({
                range: {
                  start: { line: m.startLineNumber - 1, character: m.startColumn - 1 },
                  end: { line: m.endLineNumber - 1, character: m.endColumn - 1 },
                },
                message: m.message,
                severity:
                  m.severity === monaco.MarkerSeverity.Error
                    ? 1
                    : m.severity === monaco.MarkerSeverity.Warning
                      ? 2
                      : 3,
                source: m.source,
                code: m.code,
              }));
            const r = await doc.client.request<
              Array<{
                title: string;
                kind?: string;
                isPreferred?: boolean;
                edit?: LspWorkspaceEdit;
              }>
            >("textDocument/codeAction", {
              textDocument: { uri: doc.uri },
              range: {
                start: toPos({
                  lineNumber: range.startLineNumber,
                  column: range.startColumn,
                } as Monaco.Position),
                end: toPos({
                  lineNumber: range.endLineNumber,
                  column: range.endColumn,
                } as Monaco.Position),
              },
              context: { diagnostics },
            });
            const actions: Monaco.languages.CodeAction[] = [];
            for (const action of r ?? []) {
              const edits = action.edit && prepare(action.edit);
              if (edits?.length) {
                actions.push({
                  title: action.title,
                  kind: action.kind,
                  isPreferred: action.isPreferred,
                  edit: { edits },
                });
              }
            }
            return { actions, dispose() {} };
          } catch {
            return { actions: [], dispose() {} };
          }
        },
      }),
    );
  }

  /* ── status bar: current file's language-server state, click to restart ── */

  function retireClient(client: LspClient, exited = false) {
    if (byId.get(client.id) === client) {
      byId.delete(client.id);
    }
    for (const [uri, doc] of docs) {
      if (doc.client === client) {
        detachDocument(uri);
      }
    }
    return client.stop(exited);
  }

  function reconnect(onlyMissing: boolean): void {
    for (const [key, client] of clients) {
      if (onlyMissing && !["missing", "error", "stopped"].includes(client.state)) {
        continue;
      }
      clients.delete(key);
      void retireClient(client);
    }
    for (const t of wb.state.tabs) {
      if (
        t.model &&
        LSP_LANGUAGE_SERVERS[t.model.getLanguageId()] &&
        !docs.has(t.model.uri.toString())
      ) {
        resyncTab(t);
      }
    }
    wb.renderStatus();
  }

  function renderLspStatus(tab?: WorkbenchTab): HTMLElement | null {
    const lang = tab?.model?.getLanguageId?.();
    if (!lang || !LSP_LANGUAGE_SERVERS[lang]) {
      return null;
    }
    const lsp = serverLanguage(lang);
    const { root, key } = wb.state;
    const clientKey = root + "\0" + lsp;
    const client = clients.get(clientKey);
    const current = () =>
      mounted &&
      wb.state.root === root &&
      wb.state.key === key &&
      clients.get(clientKey) === client;
    const b = el("button", "pk-wb-status__item");
    b.type = "button";
    const busy = !client || client.state === "starting" || Boolean(client.progress);
    b.append(
      icon(
        client?.state === "ready"
          ? client.progress
            ? "sync"
            : "check-all"
          : client?.state === "missing" || client?.state === "error"
            ? "warning"
            : "sync",
      ),
    );
    if (busy) {
      (b.firstChild as HTMLElement).classList.add("codicon-modifier-spin");
    }
    b.append(
      el(
        "span",
        "",
        (client?.label || lsp) +
          (client?.progress
            ? " · " + client.progress
            : client?.state === "missing"
              ? " 未安装"
              : client?.state === "error"
                ? " 启动失败"
                : client?.state === "stopped"
                  ? " 已停止"
                  : ""),
      ),
    );
    b.title =
      client?.state === "missing"
        ? (client.reason || "") + " 点击去扩展市场安装"
        : client?.reason || "语言服务：补全、跳转、报错。点击重启";
    b.addEventListener("click", () => {
      if (!current() || client?.state === "starting" || client?.state === "stopped") {
        return;
      }
      if (client?.state === "missing") {
        wb.showExtension(EXTENSION_MARKET_NAME_FOR_LANGUAGE[lang as string] || (lang as string));
        return;
      }
      void (async () => {
        if (client) {
          await retireClient(client);
          if (clients.get(clientKey) !== client) {
            return;
          }
          clients.delete(clientKey);
          if (!mounted || wb.state.root !== root || wb.state.key !== key) {
            return;
          }
        }
        for (const t of wb.state.tabs) {
          if (t.model && serverLanguage(t.model.getLanguageId()) === lsp) {
            resyncTab(t);
          }
        }
      })();
    });
    return b;
  }

  /* ── formatting (format-on-save + externally-installed formatters) ── */

  const formatProviders = new Map<string, Disposable>();
  let formatOnSave = store.get<boolean>("formatOnSave", false);

  // Async editor operations may finish after the tab has been replaced or edited.
  function modelGuard(
    model: Monaco.editor.ITextModel,
    tab = wb.state.tabs.find((item) => item.model === model),
  ) {
    const { root, key } = wb.state;
    const path = tab?.path;
    const language = model.getLanguageId();
    const version = model.getVersionId();
    return () =>
      mounted &&
      wb.state.root === root &&
      wb.state.key === key &&
      tab?.model === model &&
      tab.path === path &&
      wb.state.tabs.includes(tab) &&
      !tab.readOnly &&
      !model.isDisposed() &&
      model.getLanguageId() === language &&
      model.getVersionId() === version &&
      !(wb.editor?.getModel() === model && wb.editor.getRawOptions().readOnly);
  }

  async function formatModel(model: Monaco.editor.ITextModel): Promise<{ text: string } | null> {
    const r = await wb.rpc<{ unavailable?: boolean; text: string }>(
      "pinkie.fs.format",
      {
        path: tabPath(model.uri),
        language: model.getLanguageId(),
        content: model.getValue(),
      },
      25000,
    );
    return r.unavailable || typeof r.text !== "string" ? null : r;
  }

  let formatterRevision = 0;
  async function refreshFormatters(): Promise<void> {
    const revision = ++formatterRevision;
    let map: Record<string, string>;
    try {
      map =
        (await wb.rpc<{ formatters?: Record<string, string> }>("pinkie.ext.formatters", {}, 10000))
          .formatters ?? {};
    } catch {
      return;
    }
    if (!mounted || revision !== formatterRevision) {
      return;
    }
    for (const [lang, disposable] of formatProviders) {
      if (!map[lang] || map[lang] !== wb.formatters?.[lang]) {
        disposable.dispose();
        formatProviders.delete(lang);
      }
    }
    for (const [lang, name] of Object.entries(map)) {
      if (formatProviders.has(lang)) {
        continue;
      }
      formatProviders.set(
        lang,
        monaco.languages.registerDocumentFormattingEditProvider(lang, {
          displayName: name,
          async provideDocumentFormattingEdits(model) {
            const current = modelGuard(model);
            if (!current()) {
              return [];
            }
            try {
              const r = await formatModel(model);
              if (
                !r ||
                !current() ||
                wb.formatters?.[lang] !== name ||
                r.text === model.getValue()
              ) {
                return [];
              }
              return [{ range: model.getFullModelRange(), text: r.text }];
            } catch (error) {
              wb.toast((error as Error).message);
              return [];
            }
          },
        }),
      );
    }
    wb.formatters = map;
  }

  async function beforeSave(tab: WorkbenchTab): Promise<void> {
    if (!formatOnSave || !tab.model || !wb.formatters?.[tab.model.getLanguageId()]) {
      return;
    }
    const model = tab.model;
    const current = modelGuard(model, tab);
    if (!current()) {
      return;
    }
    const formatter = wb.formatters[model.getLanguageId()];
    try {
      const r = await formatModel(model);
      if (
        r &&
        formatOnSave &&
        current() &&
        formatter === wb.formatters?.[model.getLanguageId()] &&
        r.text !== model.getValue()
      ) {
        const editor = wb.editor;
        const view = editor?.getModel() === model ? editor.saveViewState() : null;
        model.pushEditOperations(
          [],
          [{ range: model.getFullModelRange(), text: r.text }],
          () => null,
        );
        if (view) {
          editor?.restoreViewState(view);
        }
      }
    } catch (error) {
      wb.toast((error as Error).message);
    }
  }

  function toggleFormatOnSave(): void {
    formatOnSave = !formatOnSave;
    store.set("formatOnSave", formatOnSave);
    wb.toast(formatOnSave ? "保存时自动格式化：开" : "保存时自动格式化：关");
  }

  /* ── AI inline completion ── */

  let aiOn = store.get<boolean>("aiComplete", true);
  let aiSeq = 0;
  let aiBusy = 0;
  let cancelDelay: (() => void) | undefined;
  function invalidateSuggestions() {
    aiSeq++;
    cancelDelay?.();
    aiBusy = 0;
  }
  let lastAi = "";

  function registerAiInlineCompletions(): void {
    toDispose.push(
      monaco.languages.registerInlineCompletionsProvider("*", {
        async provideInlineCompletions(model, position, context, token) {
          if (
            !mounted ||
            !aiOn ||
            token.isCancellationRequested ||
            model.uri.scheme !== "pinkie" ||
            model.isDisposed()
          ) {
            return { items: [] };
          }
          const editor = wb.editor;
          const tab = wb.state.tabs.find((t) => t.model === model);
          if (!editor || !tab || wb.state.active !== tab.path || editor.getModel() !== model) {
            return { items: [] };
          }
          const writable = modelGuard(model, tab);
          if (!writable()) {
            return { items: [] };
          }
          const seq = ++aiSeq;
          cancelDelay?.();
          const current = () =>
            seq === aiSeq &&
            aiOn &&
            !token.isCancellationRequested &&
            writable() &&
            wb.state.active === tab.path &&
            wb.editor === editor &&
            editor.getModel() === model;
          // Automatic trigger: wait a beat so continuous typing doesn't fire a request per keystroke.
          if (context.triggerKind === 0) {
            await new Promise<void>((resolve) => {
              const finish = () => {
                cancelDelay = undefined;
                clearTimeout(timer);
                resolve();
              };
              const timer = setTimeout(finish, 700);
              cancelDelay = finish;
            });
          }
          if (!current()) {
            return { items: [] };
          }
          const line = model.getLineContent(position.lineNumber);
          const after = line.slice(position.column - 1);
          if (after.trim() && !/^[)\]}'"`;,\s]*$/.test(after)) {
            return { items: [] };
          }
          const full = model.getFullModelRange();
          const prefix = model.getValueInRange({
            startLineNumber: Math.max(1, position.lineNumber - 120),
            startColumn: 1,
            endLineNumber: position.lineNumber,
            endColumn: position.column,
          });
          const suffix = model.getValueInRange({
            startLineNumber: position.lineNumber,
            startColumn: position.column,
            endLineNumber: Math.min(full.endLineNumber, position.lineNumber + 40),
            endColumn: 10000,
          });
          aiBusy = seq;
          wb.renderStatus();
          try {
            const r = await wb.rpc<{ text?: string; model?: string; fallback?: boolean }>(
              "pinkie.ai.complete",
              {
                path: tabPath(model.uri),
                language: model.getLanguageId(),
                prefix,
                suffix,
              },
              12000,
            );
            if (!current() || !r.text?.trim()) {
              return { items: [] };
            }
            lastAi =
              (r.model ?? "").split("/").pop() +
              (r.fallback ? "（前面的模型没回应，已自动换）" : "");
            return {
              items: [
                {
                  insertText: r.text,
                  range: new monaco.Range(
                    position.lineNumber,
                    position.column,
                    position.lineNumber,
                    position.column,
                  ),
                },
              ],
            };
          } catch {
            return { items: [] };
          } finally {
            if (aiBusy === seq) {
              aiBusy = 0;
              if (mounted) {
                wb.renderStatus();
              }
            }
          }
        },
        freeInlineCompletions() {},
        disposeInlineCompletions() {},
      }),
    );
  }

  function renderAiStatus(): HTMLElement {
    const b = el("button", "pk-wb-status__item" + (aiOn ? " is-on" : ""));
    b.type = "button";
    b.append(
      icon(aiOn ? (aiBusy ? "loading" : "sparkle") : "circle-slash"),
      el("span", "", aiOn ? (aiBusy ? "AI 正在想…" : "AI 补全") : "AI 补全已关"),
    );
    if (aiBusy) {
      (b.firstChild as HTMLElement).classList.add("codicon-modifier-spin");
    }
    b.title =
      (aiOn ? "AI 行内补全已开（Tab 接受，Esc 忽略）" : "AI 行内补全已关") +
      (lastAi ? "\n上一次：" + lastAi : "") +
      "\n点击：开关 / 模型路由";
    b.addEventListener("click", (e) => {
      const r = b.getBoundingClientRect();
      wb.showMenu(
        [
          {
            label: aiOn ? "关闭 AI 行内补全" : "打开 AI 行内补全",
            icon: aiOn ? "circle-slash" : "sparkle",
            run: () => {
              if (!mounted) {
                return;
              }
              aiOn = !aiOn;
              invalidateSuggestions();
              store.set("aiComplete", aiOn);
              wb.renderStatus();
            },
          },
          { label: "AI 模型路由…", icon: "type-hierarchy", run: () => void openRoutePage() },
          {
            label: "让 AI 补全这里",
            icon: "lightbulb-sparkle",
            key: "⌥\\",
            run: () => wb.editor?.trigger("pinkie", "editor.action.inlineSuggest.trigger", {}),
          },
        ],
        r.left,
        r.top - 110,
      );
      e.stopPropagation();
    });
    return b;
  }

  /* ── AI model routing page ── */

  let routeData: RouteData | null = null;
  let routeBusy = "";

  async function openRoutePage(): Promise<void> {
    await wb.openPage("ai-route", "AI 模型路由", "type-hierarchy", renderRoute);
    try {
      routeData = await wb.rpc<RouteData>("pinkie.ai.route.get", {}, 20000);
    } catch (error) {
      routeData = { error: (error as Error).message, tasks: {}, stats: {}, catalog: [] };
    }
    wb.refreshPage("ai-route");
  }

  async function routeCall(method: string, params: unknown, busy?: string): Promise<void> {
    routeBusy = busy ?? "";
    wb.refreshPage("ai-route");
    try {
      routeData = await wb.rpc<RouteData>(method, params, method.endsWith("test") ? 90000 : 20000);
    } catch (error) {
      wb.toast((error as Error).message);
    }
    routeBusy = "";
    wb.refreshPage("ai-route");
  }

  function renderRoute(box: HTMLElement): void {
    const page = el("div", "pk-wb-page");
    page.append(el("h1", "pk-wb-page__title", "AI 模型路由"));
    page.append(
      el(
        "p",
        "pk-wb-page__lead",
        "补全、跳转和报错提示由本机的语言服务完成，不依赖任何模型，模型都挂了也照常工作。这里只管 AI 行内补全（灰色提示）和 ⌘I 行内修改：按顺序试，失败或超时自动换下一个，失败的模型先冷却 5 分钟，连续失败冷却更久。",
      ),
    );
    if (!routeData) {
      page.append(el("div", "pk-wb-progress"));
      box.append(page);
      return;
    }
    if (routeData.error) {
      page.append(el("p", "pk-wb-msg pk-wb-msg--error", routeData.error));
      box.append(page);
      return;
    }
    const testMap = new Map((routeData.test ?? []).map((t) => [t.model, t] as const));
    for (const [task, info] of Object.entries(routeData.tasks)) {
      const card = el("section", "pk-wb-route");
      const head = el("header", "pk-wb-route__head");
      head.append(
        el("h2", "", info.label),
        el("span", "pk-wb-route__tag", info.custom ? "自定义" : "默认"),
      );
      const acts = el("div", "pk-wb-route__acts");
      const test = el("button", "pk-wb-btn", routeBusy === "test:" + task ? "测速中…" : "全部测速");
      test.type = "button";
      test.disabled = Boolean(routeBusy);
      test.addEventListener(
        "click",
        () => void routeCall("pinkie.ai.route.test", { task }, "test:" + task),
      );
      acts.append(test);
      const auto = el("button", "pk-wb-btn", "按测速自动排序");
      auto.type = "button";
      auto.disabled = Boolean(routeBusy);
      auto.title = task === "edit" ? "先看能力档次（强模型优先），再看速度" : "越快越靠前";
      auto.addEventListener("click", () => void routeCall("pinkie.ai.route.auto", { task }));
      acts.append(auto);
      if (info.custom) {
        const reset = el("button", "pk-wb-btn", "恢复默认");
        reset.type = "button";
        reset.addEventListener(
          "click",
          () => void routeCall("pinkie.ai.route.set", { task, models: null }),
        );
        acts.append(reset);
      }
      head.append(acts);
      card.append(head);
      const list = el("ol", "pk-wb-route__list");
      const models = info.models;
      const save = (next: string[]) =>
        void routeCall("pinkie.ai.route.set", { task, models: next });
      models.forEach((model, i) => {
        const st = routeData!.stats[model] ?? ({} as RouteModelStat);
        const t = testMap.get(model);
        const li = el("li", "pk-wb-route__row" + (st.cooling ? " is-cooling" : ""));
        li.append(el("span", "pk-wb-route__n", String(i + 1)));
        const main = el("div", "pk-wb-route__main");
        const name = el("div", "pk-wb-route__name", model.split("/").pop() ?? model);
        if (model === routeData!.companion) {
          name.append(el("span", "pk-wb-route__chip", "小帮手模型"));
        }
        if (i === 0) {
          name.append(el("span", "pk-wb-route__chip is-first", "首选"));
        }
        main.append(name);
        const facts: string[] = [];
        if (t) {
          facts.push(t.ok ? "测速 " + formatSeconds(t.ms) : "测速失败：" + t.error);
        }
        if (st.ok || st.fail) {
          facts.push("平均 " + formatSeconds(st.avgMs) + " · 成功 " + st.ok + " · 失败 " + st.fail);
        }
        if (st.cooling) {
          facts.push("冷却中，" + Math.ceil(st.cooling / 60) + " 分钟后再试");
        } else if (st.lastError) {
          facts.push("上次失败：" + st.lastError.slice(0, 40));
        }
        main.append(el("div", "pk-wb-route__facts", facts.join("　") || model));
        const health = el(
          "span",
          "pk-wb-route__dot " +
            (st.cooling
              ? "is-bad"
              : t
                ? t.ok
                  ? "is-good"
                  : "is-bad"
                : st.ok
                  ? "is-good"
                  : st.fail
                    ? "is-warn"
                    : ""),
        );
        const ctl = el("div", "pk-wb-route__ctl");
        const mk = (
          ic: string,
          title: string,
          fn: () => void,
          disabled: boolean,
        ): HTMLButtonElement => {
          const btn = el("button", "pk-wb-icon");
          btn.type = "button";
          btn.title = title;
          btn.append(icon(ic));
          btn.disabled = disabled;
          btn.addEventListener("click", fn);
          return btn;
        };
        ctl.append(
          mk(
            "arrow-up",
            "提前",
            () => {
              const n = [...models];
              [n[i - 1], n[i]] = [n[i], n[i - 1]];
              save(n);
            },
            i === 0,
          ),
          mk(
            "arrow-down",
            "靠后",
            () => {
              const n = [...models];
              [n[i + 1], n[i]] = [n[i], n[i + 1]];
              save(n);
            },
            i === models.length - 1,
          ),
          mk(
            "close",
            "从路由里移除",
            () => save(models.filter((m) => m !== model)),
            models.length <= 1,
          ),
        );
        li.append(health, main, ctl);
        list.append(li);
      });
      card.append(list);
      const add = el("div", "pk-wb-route__add");
      const select = el("select", "pk-wb-input");
      select.append(Object.assign(el("option", "", "添加模型…"), { value: "" }));
      for (const m of routeData.catalog.filter((cm) => !models.includes(cm.id))) {
        select.append(
          Object.assign(
            el("option", "", m.name && m.name !== m.id ? m.name + "（" + m.id + "）" : m.id),
            { value: m.id },
          ),
        );
      }
      select.addEventListener("change", () => {
        if (select.value) {
          save([...models, select.value]);
        }
      });
      add.append(icon("add"), select);
      card.append(add);
      page.append(card);
    }
    page.append(renderAllModels());
    page.append(
      el(
        "p",
        "pk-wb-page__foot",
        "设置保存在 ~/Library/Application Support/SuperPinkie/workbench-ai-route.json。模型列表来自网关的模型配置；加新模型后在这里就能选。",
      ),
    );
    box.append(page);
  }

  let modelFilter = "";
  let scanLive: RouteScanState | null = null;

  function renderAllModels(): HTMLElement {
    const data = routeData as RouteData;
    const card = el("section", "pk-wb-route pk-wb-route--all");
    const head = el("header", "pk-wb-route__head");
    const text = data.catalog.filter((m) => m.text);
    const tested = text.filter((m) => data.stats[m.id]);
    head.append(
      el("h2", "", "全部上游模型"),
      el("span", "pk-wb-route__tag", text.length + " 个文字模型 · 已测 " + tested.length),
    );
    const acts = el("div", "pk-wb-route__acts");
    const scanning = data.scan?.running || scanLive?.running;
    const btn = el("button", "pk-wb-btn pk-wb-btn--accent", scanning ? "扫描中…" : "扫描全部模型");
    btn.type = "button";
    btn.disabled = Boolean(scanning);
    btn.title = "每个模型问一句最短的代码补全，记录耗时和能不能用（6 个并发，大约一两分钟）";
    btn.addEventListener("click", () => {
      void (async () => {
        try {
          scanLive = { running: true, done: 0, total: text.length, ok: 0 };
          wb.refreshPage("ai-route");
          await wb.rpc("pinkie.ai.route.scan", {}, 20000);
        } catch (error) {
          scanLive = null;
          wb.toast((error as Error).message);
          wb.refreshPage("ai-route");
        }
      })();
    });
    acts.append(btn);
    head.append(acts);
    card.append(head);
    const live = scanLive ?? data.scan;
    if (live?.running) {
      const bar = el("div", "pk-wb-scanbar");
      const fill = el("i");
      fill.style.width = Math.round((100 * (live.done || 0)) / Math.max(1, live.total || 1)) + "%";
      bar.append(fill);
      card.append(
        bar,
        el(
          "p",
          "pk-wb-msg",
          "已测 " + (live.done || 0) + " / " + (live.total || 0) + "，可用 " + (live.ok || 0),
        ),
      );
    }
    card.append(
      el(
        "p",
        "pk-wb-msg",
        "路由里的模型全都失败时，会从下面「可用」的模型里自动挑最多 3 个补位（补全挑最快的，行内修改挑最强的）。",
      ),
    );
    const filter = el("div", "pk-wb-field pk-wb-route__filter");
    const q = el("input");
    q.placeholder = "筛选模型（名字里的字）";
    q.value = modelFilter;
    q.spellcheck = false;
    q.addEventListener("input", () => {
      modelFilter = q.value;
      const list = card.querySelector(".pk-wb-models");
      list?.replaceWith(modelTable(text));
    });
    filter.append(icon("filter"), q);
    card.append(filter, modelTable(text));
    return card;
  }

  function modelTable(text: RouteCatalogModel[]): HTMLElement {
    const data = routeData as RouteData;
    const list = el("div", "pk-wb-models");
    const f = modelFilter.trim().toLowerCase();
    const rows = text
      .filter((m) => !f || (m.id + " " + (m.name ?? "")).toLowerCase().includes(f))
      .map((m) => ({ m, st: data.stats[m.id] }))
      .toSorted(
        (a, b) =>
          ((b.st?.ok ?? 0) > 0 && !b.st?.cooling ? 1 : 0) -
            ((a.st?.ok ?? 0) > 0 && !a.st?.cooling ? 1 : 0) ||
          (a.st?.avgMs ?? 9e9) - (b.st?.avgMs ?? 9e9) ||
          a.m.id.localeCompare(b.m.id),
      );
    for (const { m, st } of rows) {
      const row = el("div", "pk-wb-model");
      const good = Boolean(st) && st.ok > 0 && !st.cooling && !(st.streak && st.streak > 0);
      row.append(
        el(
          "span",
          "pk-wb-route__dot " +
            (!st ? "" : good ? "is-good" : st.cooling || st.streak ? "is-bad" : "is-warn"),
        ),
      );
      const main = el("div", "pk-wb-route__main");
      const name = el("div", "pk-wb-route__name", m.id.split("/").pop() ?? m.id);
      name.append(el("span", "pk-wb-route__chip", MODEL_TIER_LABELS[m.tier ?? 1] || "标准"));
      main.append(
        name,
        el(
          "div",
          "pk-wb-route__facts",
          !st
            ? "还没测过 · " + m.id
            : (good ? "可用 · " : st.cooling ? "冷却中 · " : "不可用 · ") +
                "平均 " +
                formatSeconds(st.avgMs) +
                " · 成功 " +
                st.ok +
                " · 失败 " +
                st.fail +
                (st.lastError && !good ? " · " + st.lastError.slice(0, 30) : ""),
        ),
      );
      const ctl = el("div", "pk-wb-model__ctl");
      for (const [task, label] of [
        ["complete", "补全"],
        ["edit", "修改"],
      ] as const) {
        const inRoute = data.tasks[task].models.includes(m.id);
        const b = el(
          "button",
          "pk-wb-chipbtn" + (inRoute ? " is-in" : ""),
          inRoute ? "✓ " + label : "+ " + label,
        );
        b.type = "button";
        b.title = inRoute
          ? "已在「" + data.tasks[task].label + "」路由里，点击移除"
          : "加入「" + data.tasks[task].label + "」路由末尾";
        b.addEventListener("click", () => {
          const cur = data.tasks[task].models;
          void routeCall("pinkie.ai.route.set", {
            task,
            models: inRoute ? cur.filter((x) => x !== m.id) : [...cur, m.id],
          });
        });
        ctl.append(b);
      }
      row.append(main, ctl);
      list.append(row);
    }
    if (!rows.length) {
      list.append(el("p", "pk-wb-msg", "没有匹配的模型。"));
    }
    return list;
  }

  let scanRefreshTimer: ReturnType<typeof setTimeout> | 0 = 0;

  function handleAiScanEvent(payload: AiScanEventPayload | undefined): void {
    const p = payload ?? {};
    scanLive = { running: !p.finished, done: p.done, total: p.total, ok: p.ok };
    if (p.model && routeData?.stats && p.result) {
      const st = (routeData.stats[p.model] ??= { ok: 0, fail: 0, avgMs: 0 });
      if (p.result.ok) {
        st.ok++;
        st.avgMs = st.avgMs
          ? Math.round(st.avgMs * 0.7 + (p.result.ms ?? 0) * 0.3)
          : (p.result.ms ?? 0);
        st.cooling = 0;
        st.streak = 0;
      } else {
        st.fail++;
        st.lastError = p.result.error;
        st.streak = (st.streak || 0) + 1;
      }
    }
    if (p.finished) {
      scanLive = null;
      void wb
        .rpc<RouteData>("pinkie.ai.route.get", {}, 20000)
        .then((r) => {
          routeData = r;
          wb.refreshPage("ai-route");
        })
        .catch(() => {
          /* keep the counts accumulated during the scan */
        });
      wb.toast(
        "扫描完了：" +
          (p.ok || 0) +
          " / " +
          (p.total || 0) +
          " 个模型可用。可以点「按测速自动排序」",
      );
      return;
    }
    // Throttle progress redraws so the filter input doesn't get redrawn out from under the user.
    if (!scanRefreshTimer) {
      scanRefreshTimer = setTimeout(() => {
        scanRefreshTimer = 0;
        if (!document.activeElement?.closest?.(".pk-wb-route__filter")) {
          wb.refreshPage("ai-route");
        }
      }, 700);
    }
  }

  /* ── ⌘I inline edit ── */

  let editWidget: Monaco.editor.IContentWidget | null = null;

  function inlineEdit(): void {
    const editor = wb.editor;
    const model = editor?.getModel();
    if (!editor || !model) {
      return;
    }
    editWidget?.dispose?.();
    const { root, key, active } = wb.state;
    const tab = wb.state.tabs.find((item) => item.path === active);
    const current = (revision: number) =>
      mounted &&
      wb.editor === editor &&
      wb.state.root === root &&
      wb.state.key === key &&
      wb.state.active === active &&
      tab?.model === model &&
      wb.state.tabs.includes(tab) &&
      !tab.readOnly &&
      !model.isDisposed() &&
      editor.getModel() === model &&
      !editor.getRawOptions().readOnly &&
      model.getVersionId() === revision;
    const version = model.getVersionId();
    if (!current(version)) {
      return;
    }
    let sel = editor.getSelection();
    if (!sel) {
      return;
    }
    if (sel.isEmpty?.()) {
      sel = new monaco.Selection(
        sel.startLineNumber,
        1,
        sel.startLineNumber,
        model.getLineMaxColumn(sel.startLineNumber),
      );
    }
    const selection = sel;
    const node = el("div", "pk-wb-iedit");
    const input = el("input", "pk-wb-iedit__input");
    input.placeholder = "告诉碧琪要怎么改选中的代码…（Enter 修改，Esc 取消）";
    input.spellcheck = false;
    const go = el("button", "pk-wb-iedit__go");
    go.type = "button";
    go.append(icon("sparkle"), el("span", "", "修改"));
    node.append(icon("edit"), input, go);
    const widget: Monaco.editor.IContentWidget = {
      getId: () => "pinkie.inlineEdit",
      getDomNode: () => node,
      getPosition: () => ({
        position: { lineNumber: selection.startLineNumber, column: 1 },
        preference: [
          monaco.editor.ContentWidgetPositionPreference.ABOVE,
          monaco.editor.ContentWidgetPositionPreference.BELOW,
        ],
      }),
    };
    const deco = editor.createDecorationsCollection([
      { range: selection, options: { className: "pk-wb-iedit-range", isWholeLine: false } },
    ]);
    const release = () => {
      if (editWidget !== widget) {
        return;
      }
      editWidget = null;
      clearTimeout(focusTimer);
      subscription.dispose();
      deco.clear();
      editor.removeContentWidget(widget);
    };
    const subscription = editor.onDidChangeModel(release);
    const focusTimer = setTimeout(() => input.focus(), 30);
    widget.dispose = release;
    editWidget = widget;
    editor.addContentWidget(widget);
    const close = () => {
      if (editWidget !== widget) {
        return;
      }
      release();
      editor.focus();
    };
    const run = async () => {
      const instruction = input.value.trim();
      if (!instruction || input.disabled || editWidget !== widget) {
        return;
      }
      if (!current(version)) {
        release();
        return;
      }
      node.classList.add("is-busy");
      input.disabled = true;
      go.disabled = true;
      try {
        const r = await wb.rpc<{ text: string }>(
          "pinkie.ai.edit",
          {
            path: tabPath(model.uri),
            language: model.getLanguageId(),
            instruction,
            code: model.getValueInRange(selection),
            before: model.getValueInRange({
              startLineNumber: Math.max(1, selection.startLineNumber - 40),
              startColumn: 1,
              endLineNumber: selection.startLineNumber,
              endColumn: selection.startColumn,
            }),
            after: model.getValueInRange({
              startLineNumber: selection.endLineNumber,
              startColumn: selection.endColumn,
              endLineNumber: Math.min(model.getLineCount(), selection.endLineNumber + 20),
              endColumn: 10000,
            }),
          },
          70000,
        );
        if (editWidget !== widget || !current(version)) {
          release();
          return;
        }
        if (typeof r?.text !== "string") {
          throw new Error("没有收到修改内容");
        }
        release();
        editor.pushUndoStop();
        if (
          !editor.executeEdits("pinkie.inlineEdit", [
            { range: selection, text: r.text, forceMoveMarkers: true },
          ])
        ) {
          wb.toast("未能应用行内修改");
          return;
        }
        const applied = model.getVersionId();
        editor.pushUndoStop();
        editor.focus();
        const lines = r.text.split("\n");
        const end = {
          lineNumber: selection.startLineNumber + lines.length - 1,
          column:
            lines.length > 1
              ? (lines.at(-1)?.length ?? 0) + 1
              : selection.startColumn + lines[0].length,
        };
        const changed = editor.createDecorationsCollection([
          {
            range: new monaco.Range(selection.startLineNumber, 1, end.lineNumber, 1),
            options: { isWholeLine: true, className: "pk-wb-iedit-done" },
          },
        ]);
        setTimeout(() => changed.clear(), 2400);
        wb.toast("碧琪改好了", {
          label: "撤销",
          run: () => {
            if (applied === version || !current(applied)) {
              return;
            }
            editor.trigger("pinkie", "undo", {});
            editor.focus();
          },
        });
      } catch (error) {
        if (editWidget !== widget || !current(version)) {
          release();
          return;
        }
        node.classList.remove("is-busy");
        input.disabled = false;
        go.disabled = false;
        input.focus();
        wb.toast("行内修改失败：" + (error as Error).message);
      }
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        void run();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    });
    go.addEventListener("click", () => void run());
  }

  /* ── ▶ run current file ── */

  const pathTools: PathTools = {
    quote: wb.shellQuote.bind(wb),
    basename: wb.basename.bind(wb),
    dirname: wb.dirname.bind(wb),
  };
  let runBusy = false;
  let runPhase = "";
  let closeRunPicker: (() => void) | null = null;
  const manifestCache = new Map<string, { at: number; exists: boolean }>();

  function updateRunButton(button: HTMLButtonElement): void {
    button.disabled = runBusy;
    button.setAttribute("aria-busy", String(runBusy));
    button.title = runBusy ? runPhase : "运行（F5）";
    button.setAttribute("aria-label", runBusy ? runPhase : "运行");
    button.replaceChildren(icon(runBusy ? "loading codicon-modifier-spin" : "play"));
  }
  function setRunBusy(busy: boolean, phase = ""): void {
    runBusy = busy;
    runPhase = phase;
    // renderTabs rebuilds the run button; every node (old and new) reads busy off this same state, not a single click's node.
    for (const button of document.querySelectorAll<HTMLButtonElement>(".pk-wb-run")) {
      updateRunButton(button);
    }
    if (phase) {
      wb.statusFlash(phase);
    }
  }
  const runContext = (): RunContext => ({
    root: wb.state.root,
    sessionKey: wb.state.key,
    active: wb.state.active,
  });
  function assertRunContext(context: RunContext): void {
    if (!context.root) {
      throw new Error("先打开项目文件夹。");
    }
    if (
      wb.state.root !== context.root ||
      wb.state.key !== context.sessionKey ||
      wb.state.active !== context.active
    ) {
      throw new Error("项目或当前文件已切换，本次运行已取消。");
    }
  }
  function projectRunPath(
    path: string,
    tab: WorkbenchTab | undefined,
    context: RunContext,
  ): string {
    if (tab?.readOnly) {
      throw new Error("这是项目外的参考文件，请先保存到当前项目再运行。");
    }
    const base = context.root.replace(/\/$/, "");
    let relative = String(path).replace(/^\.\//, "");
    if (relative.startsWith(base + "/")) {
      relative = relative.slice(base.length + 1);
    }
    if (
      !relative ||
      relative.startsWith("/") ||
      relative.split("/").some((part) => part === "..") ||
      /^[A-Za-z]:[\\/]/.test(relative)
    ) {
      throw new Error("只能运行当前项目里的文件。");
    }
    return relative;
  }
  async function runManifest(path: string, context: RunContext): Promise<string> {
    const ext = extensionOf(path, pathTools.basename);
    const filename = ext === "go" ? "go.mod" : ext === "rs" ? "Cargo.toml" : "";
    if (!filename) {
      return "";
    } // Single-file languages don't wait for a whole-project scan.
    const paths: string[] = [];
    for (let dir = wb.dirname(path); ; dir = wb.dirname(dir)) {
      paths.push((dir ? dir + "/" : "") + filename);
      if (!dir) {
        break;
      }
    }
    if (paths.length > 200) {
      throw new Error("文件目录层级过深，请在终端中运行。");
    }
    const prefix = context.sessionKey + "\0" + context.root + "\0";
    const missing = paths.filter((p) => {
      const cached = manifestCache.get(prefix + p);
      return !cached || Date.now() - cached.at >= (cached.exists ? 20000 : 3000);
    });
    if (missing.length) {
      assertRunContext(context);
      // Only the handful of manifest paths actually needed are checked — no directory walk or node_modules scan.
      const result = await wb.rpc<{
        stats?: Array<{ path: string; exists: boolean; kind: string }>;
      }>("pinkie.fs.stat", { paths: missing }, 4000);
      assertRunContext(context);
      if (
        !Array.isArray(result?.stats) ||
        missing.some((p) => !result.stats!.some((stat) => stat.path === p))
      ) {
        throw new Error("无法检查项目运行配置，请重试。");
      }
      if (manifestCache.size + result.stats.length > 300) {
        manifestCache.clear();
      }
      for (const stat of result.stats) {
        manifestCache.set(prefix + stat.path, {
          at: Date.now(),
          exists: stat.exists && stat.kind === "file",
        });
      }
    }
    return paths.find((p) => manifestCache.get(prefix + p)?.exists) || "";
  }
  async function saveRunFiles(context: RunContext): Promise<void> {
    assertRunContext(context);
    setRunBusy(true, "正在保存运行文件…");
    await wb.saveAll();
    assertRunContext(context);
    // saveAll already surfaces conflict/failure prompts; a stale dirty flag here means the file on disk may be outdated.
    if (wb.state.tabs.some((tab) => tab.dirty && tab.model)) {
      throw new Error("还有文件未保存成功，请处理保存提示后再运行。");
    }
  }
  async function sendRun(
    command: string | (() => Promise<string>),
    context: RunContext,
  ): Promise<void> {
    await saveRunFiles(context);
    let resolvedCommand = command;
    if (typeof resolvedCommand === "function") {
      setRunBusy(true, "正在检查运行配置…");
      resolvedCommand = await resolvedCommand();
    }
    assertRunContext(context);
    setRunBusy(true, "正在连接终端…");
    wb.togglePanel("terminal", true);
    await wb.terminalType(" cd " + wb.shellQuote(context.root) + " && " + resolvedCommand + "\r", {
      ...context,
      wait: true,
      timeoutMs: 10000,
    });
    wb.statusFlash("运行命令已发送到终端");
  }
  async function runActive(): Promise<void> {
    if (runBusy) {
      return;
    }
    const context = runContext();
    setRunBusy(true, "正在准备运行…");
    try {
      assertRunContext(context);
      const tab = wb.findTab(context.active);
      const rawPath = tab?.kind === "diff" ? tab.source : tab?.path;
      if (!rawPath) {
        await pickScript(context);
        return;
      }
      const path = projectRunPath(rawPath, tab, context);
      if (wb.basename(path) === "package.json") {
        await pickScript(context);
        return;
      }
      if (!runCommandFor(path, pathTools)) {
        throw new Error(
          "不知道怎么运行「" + wb.basename(path) + "」，可以在终端里自己跑，或者让碧琪来。",
        );
      }
      await sendRun(
        async () => runCommandFor(path, pathTools, await runManifest(path, context)),
        context,
      );
    } catch (error) {
      wb.toast("未运行：" + ((error as Error)?.message || String(error)));
    } finally {
      setRunBusy(false);
    }
  }
  async function runScript(name: string, context: RunContext): Promise<void> {
    if (runBusy) {
      return;
    }
    setRunBusy(true, "正在准备运行…");
    try {
      await sendRun("npm run " + wb.shellQuote(name), context);
    } catch (error) {
      wb.toast("未运行：" + ((error as Error)?.message || String(error)));
    } finally {
      setRunBusy(false);
    }
  }
  async function pickScript(context: RunContext): Promise<void> {
    closeRunPicker?.();
    await saveRunFiles(context);
    setRunBusy(true, "正在读取项目脚本…");
    const pkg = await wb.rpc<{ content: string }>("pinkie.fs.read", { path: "package.json" }, 4000);
    assertRunContext(context);
    const scripts = (JSON.parse(pkg.content) as { scripts?: Record<string, unknown> }).scripts;
    const names =
      scripts && typeof scripts === "object"
        ? Object.keys(scripts).filter((name) => typeof scripts[name] === "string")
        : [];
    if (!names.length) {
      throw new Error("package.json 里没有可运行的 scripts。");
    }
    showPicker(
      names.map((name) => ({ label: "npm run " + name, run: () => runScript(name, context) })),
    );
  }
  function showPicker(items: Array<{ label: string; run: () => Promise<void> }>): void {
    const box = el("div", "pk-wb-menu");
    box.setAttribute("role", "menu");
    const close = () => {
      box.remove();
      document.removeEventListener("pointerdown", off, true);
      if (closeRunPicker === close) {
        closeRunPicker = null;
      }
    };
    const off = (e: Event) => {
      if (!box.contains(e.target as Node)) {
        close();
      }
    };
    closeRunPicker = close;
    for (const item of items) {
      const b = el("button", "pk-wb-menu__item");
      b.type = "button";
      b.append(icon("play"), el("span", "", item.label));
      b.addEventListener("click", () => {
        close();
        void item.run();
      });
      box.append(b);
    }
    document.body.append(box);
    const r = document.querySelector(".pk-wb-tabs__actions")?.getBoundingClientRect();
    box.style.left =
      Math.max(8, Math.min((r?.right || 400) - 240, window.innerWidth - box.offsetWidth - 8)) +
      "px";
    box.style.top =
      Math.max(8, Math.min((r?.bottom || 80) + 4, window.innerHeight - box.offsetHeight - 8)) +
      "px";
    document.addEventListener("pointerdown", off, true);
    box.querySelector("button")?.focus();
  }
  function renderRunAction(tab?: WorkbenchTab): HTMLElement | null {
    const path = tab?.kind === "diff" ? null : tab?.path;
    if (!path || (!runCommandFor(path, pathTools) && wb.basename(path) !== "package.json")) {
      return null;
    }
    const b = el("button", "pk-wb-icon pk-wb-run");
    b.type = "button";
    updateRunButton(b);
    b.addEventListener("click", () => void runActive());
    return b;
  }

  /* ── editor commands & keybindings ── */

  const wiredEditors = new WeakSet<Monaco.editor.IStandaloneCodeEditor>();
  function wireEditor(editor: Monaco.editor.IStandaloneCodeEditor | undefined): void {
    if (!editor || wiredEditors.has(editor)) {
      return;
    }
    wiredEditors.add(editor);
    toDispose.push(
      editor.onDidChangeModel?.(() => {
        if (wb.editor === editor) {
          invalidateSuggestions();
        }
      }),
    );
    editor.updateOptions({
      inlineSuggest: { enabled: true, showToolbar: "onHover" },
      quickSuggestions: { other: true, comments: false, strings: true },
      suggestOnTriggerCharacters: true,
      parameterHints: { enabled: true },
      "semanticHighlighting.enabled": true,
    });
    toDispose.push(
      editor.addAction({
        id: "pinkie.inlineEdit",
        label: "让碧琪修改选中的代码（行内）",
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyI],
        contextMenuGroupId: "0_pinkie",
        contextMenuOrder: 3,
        run: inlineEdit,
      }),
    );
    toDispose.push(
      editor.addAction({
        id: "pinkie.run",
        label: "运行当前文件",
        keybindings: [
          monaco.KeyCode.F5,
          monaco.KeyMod.WinCtrl | monaco.KeyMod.Alt | monaco.KeyCode.KeyN,
        ],
        contextMenuGroupId: "1_run",
        contextMenuOrder: 1,
        run: () => void runActive(),
      }),
    );
    toDispose.push(
      editor.addAction({
        id: "pinkie.aiTrigger",
        label: "让 AI 补全这里",
        keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.Backslash],
        run: () => editor.trigger("pinkie", "editor.action.inlineSuggest.trigger", {}),
      }),
    );
  }

  /* ── window/document event wiring ── */

  function addWindowListener(type: string, handler: EventListener): void {
    window.addEventListener(type, handler);
    windowListeners.push([type, handler]);
  }
  function addDocumentListener(type: string, handler: EventListener, capture?: boolean): void {
    document.addEventListener(type, handler, capture);
    documentListeners.push([type, handler, capture]);
  }

  let wireInterval: ReturnType<typeof setInterval> | 0 = 0;

  function mount(): void {
    if (mounted) {
      return;
    }
    mounted = true;

    for (const language of Object.keys(LSP_LANGUAGE_SERVERS)) {
      registerProviders(language);
    }

    toDispose.push(
      monaco.editor.registerEditorOpener?.({
        openCodeEditor(_source, resource, selectionOrPosition) {
          if (resource.scheme !== "pinkie") {
            return false;
          }
          const path = tabPath(resource);
          const sel = selectionOrPosition as
            | {
                startLineNumber?: number;
                lineNumber?: number;
                startColumn?: number;
                column?: number;
              }
            | undefined;
          const line = sel ? sel.startLineNumber || sel.lineNumber : undefined;
          const column = sel ? sel.startColumn || sel.column : undefined;
          void wb.openFile(path, { pinned: true, line, column });
          return true;
        },
      }) ?? { dispose() {} },
    );

    wb.extraStatus.set("lsp", renderLspStatus);
    wb.extraStatus.set("ai", renderAiStatus);
    wb.tabActions.set("run", renderRunAction);

    addWindowListener("pinkie:gateway-event", (event) => {
      const detail = (event as CustomEvent<GatewayEventDetail>).detail;
      if (detail?.event === "plugin.pinkie.lsp.message") {
        const payload = detail.payload as LspMessageEventPayload | undefined;
        const client = payload?.id ? byId.get(payload.id) : undefined;
        if (!client) {
          return;
        }
        if (payload?.exited) {
          const key = client.root + "\0" + client.language;
          if (clients.get(key) === client) {
            clients.delete(key);
          }
          void retireClient(client, true);
          wb.renderStatus();
          return;
        }
        if (payload?.message) {
          client.receive(payload.message);
        }
        return;
      }
      if (detail?.event === "plugin.pinkie.ai.scan") {
        handleAiScanEvent(detail.payload as AiScanEventPayload | undefined);
      }
    });

    addWindowListener("pinkie:wb-model", (event) => {
      void handleModelEvent((event as CustomEvent<ModelEventDetail>).detail);
    });
    addWindowListener("pinkie:wb-model", (event) => {
      if ((event as CustomEvent<ModelEventDetail>).detail?.type === "save") {
        manifestCache.clear();
      }
    });

    // Files already open (tabs restored before this module loaded) get synced once.
    for (const t of wb.state.tabs) {
      resyncTab(t);
    }

    addWindowListener("pinkie:wb-ext-changed", () => {
      reconnect(true);
      void refreshFormatters();
    });

    void refreshFormatters();
    registerAiInlineCompletions();

    wireEditor(wb.editor);
    wireInterval = setInterval(() => {
      if (wb.editor) {
        wireEditor(wb.editor);
        clearInterval(wireInterval);
        wireInterval = 0;
      }
    }, 500);

    addDocumentListener(
      "keydown",
      (event) => {
        const e = event as KeyboardEvent;
        if (
          e.key === "F5" &&
          document.querySelector(".pk-wb")?.contains(e.target as Node) &&
          !(e.target as HTMLElement).closest?.(".monaco-editor")
        ) {
          e.preventDefault();
          void runActive();
        }
      },
      true,
    );

    wb.beforeSave = beforeSave;
    wb.toggleFormatOnSave = toggleFormatOnSave;
    wb.openRoutePage = openRoutePage;
    wb.runActive = runActive;
    wb.inlineEdit = inlineEdit;
    wb.lspClients = clients;

    wb.renderTabs();
    wb.renderStatus();
  }

  function dispose(): void {
    if (!mounted) {
      return;
    }
    mounted = false;
    invalidateSuggestions();
    formatterRevision++;

    if (wireInterval) {
      clearInterval(wireInterval);
      wireInterval = 0;
    }
    if (scanRefreshTimer) {
      clearTimeout(scanRefreshTimer);
      scanRefreshTimer = 0;
    }

    for (const [type, handler] of windowListeners) {
      window.removeEventListener(type, handler);
    }
    windowListeners.length = 0;
    for (const [type, handler, capture] of documentListeners) {
      document.removeEventListener(type, handler, capture);
    }
    documentListeners.length = 0;

    for (const disposable of toDispose) {
      try {
        disposable?.dispose?.();
      } catch {
        /* best-effort teardown */
      }
    }
    toDispose.length = 0;
    for (const disposable of formatProviders.values()) {
      disposable.dispose();
    }
    formatProviders.clear();
    registeredLanguages.clear();

    editWidget?.dispose?.();
    closeRunPicker?.();

    for (const client of clients.values()) {
      void retireClient(client);
    }
    clients.clear();
    byId.clear();
    for (const key of docs.keys()) {
      detachDocument(key);
    }
    manifestCache.clear();

    wb.extraStatus.delete("lsp");
    wb.extraStatus.delete("ai");
    wb.tabActions.delete("run");

    if (wb.beforeSave === beforeSave) {
      wb.beforeSave = undefined;
    }
    if (wb.toggleFormatOnSave === toggleFormatOnSave) {
      wb.toggleFormatOnSave = undefined;
    }
    if (wb.openRoutePage === openRoutePage) {
      wb.openRoutePage = undefined;
    }
    if (wb.runActive === runActive) {
      wb.runActive = undefined;
    }
    if (wb.inlineEdit === inlineEdit) {
      wb.inlineEdit = undefined;
    }
    if (wb.lspClients === clients) {
      wb.lspClients = undefined;
    }
  }

  return { mount, dispose };
}
