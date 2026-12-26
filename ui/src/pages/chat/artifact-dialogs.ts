// K6 artifact dialogs: host context, confirm box, P1 project settings dialog
// and N4 keyboard shortcut sheet (⌘/ · Ctrl+/). Migrated from super-pinkie
// `ui/injections/laolao-artifacts.js`. Runtime globals are looked up
// dynamically so the module stays inert outside the Pinkie app shell.

import { artifactAgentFor, artifactRevealLabel } from "./artifact-display.ts";
import { artifactCanOpen } from "./artifact-output-preview.ts";
import { createShortcutSheetFocus, shortcutSheetOpener } from "./artifact-shortcuts-focus.ts";

export type ArtifactRpcFn = (
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

export interface ArtifactHostContext {
  readonly win: Window & Record<string, unknown>;
  readonly doc: Document;
  readonly isMac: boolean;
  readonly isWindows: boolean;
  readonly revealLabel: () => string;
  readonly request: ArtifactRpcFn;
  readonly rpcOk: (
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
  readonly currentKey: () => string;
  readonly currentAgent: () => string;
  readonly el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ) => HTMLElementTagNameMap[K];
  readonly button: (
    label: string,
    className: string,
    onClick?: (event: MouseEvent) => void,
    text?: string,
  ) => HTMLButtonElement;
  readonly toast: (text: string) => void;
  readonly openFile: (path: string) => Promise<void>;
  readonly revealFile: (path: string) => Promise<void>;
  readonly icon: (kind: string) => SVGSVGElement;
}

export interface ShortcutGroup {
  title: string;
  items: Array<[string, string]>;
}

export interface ShortcutsHandle {
  open: () => Promise<{ mask: HTMLDivElement; close: () => void } | null>;
  close: () => void;
  dispose: () => void;
}

interface ShortcutSheet {
  mask: HTMLDivElement;
  close: () => void;
}

interface ProjectFile {
  path: string;
  rel: string;
}

type UnknownRecord = Record<string, unknown>;
type UnknownFn = (...args: unknown[]) => unknown;

const SVG_NS = "http://www.w3.org/2000/svg";
const RPC_TIMEOUT_MS = 20_000;
const NATIVE_TIMEOUT_MS = 15_000;
const INSTRUCTIONS_MAX = 8000;
const PINNED_MAX = 20;
const RESULTS_MAX = 8;
const SEARCH_DEBOUNCE_MS = 150;

const DOC_ICON = "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7";
const ARTIFACT_ICON: Readonly<Record<string, string>> = Object.freeze({
  html: "M8 9l-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1.5 1.5 0 1 0 0-.01",
  doc: DOC_ICON,
  slides: "M3 5h18v11H3zM12 16v4M8 20h8",
  sheet: "M4 4h16v16H4zM4 10h16M4 15h16M10 4v16",
  video: "M4 6h12v12H4zM16 10l5-3v10l-5-3",
  audio: "M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4",
});

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null;
}

function asRecord(value: unknown): UnknownRecord | undefined {
  return isRecord(value) ? value : undefined;
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function fnAt(target: UnknownRecord | undefined, key: string): UnknownFn | undefined {
  const value = target?.[key];
  return typeof value === "function" ? (value as UnknownFn) : undefined;
}

function stringAt(target: UnknownRecord, key: string): string {
  const value = target[key];
  return typeof value === "string" ? value : "";
}

function stringList(value: unknown): string[] {
  return isUnknownArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === "string" && error) {
    return error;
  }
  return fallback;
}

function parseProjectFiles(value: unknown): ProjectFile[] {
  if (!isUnknownArray(value)) {
    return [];
  }
  const files: ProjectFile[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record) {
      continue;
    }
    const path = stringAt(record, "path");
    if (!path) {
      continue;
    }
    files.push({ path, rel: stringAt(record, "rel") || path });
  }
  return files;
}

export function createArtifactHostContext(options: {
  win: Window & Record<string, unknown>;
  doc: Document;
  request?: ArtifactRpcFn;
}): ArtifactHostContext {
  const { win, doc } = options;
  const isMac = /Mac|iPhone|iPad/i.test(win.navigator.platform || "");
  const isWindows =
    /Windows/i.test(win.navigator.userAgent || "") ||
    doc.documentElement.dataset["pinkiePlatform"] === "windows";
  const sidebar = (): UnknownRecord | undefined => asRecord(win["__laolaoSidebar"]);

  const defaultRequest: ArtifactRpcFn = async (method, params, timeoutMs = RPC_TIMEOUT_MS) => {
    const rpc = fnAt(sidebar(), "gwRequest");
    if (!rpc) {
      throw new Error("网关未连接");
    }
    return rpc(method, params, timeoutMs);
  };
  const request = options.request ?? defaultRequest;

  const rpcOk = async (
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<UnknownRecord> => {
    const record = asRecord(await request(method, params, timeoutMs)) ?? {};
    if (record["ok"] === false) {
      const reason = record["error"];
      throw new Error(typeof reason === "string" && reason ? reason : "没有成功");
    }
    return record;
  };

  const currentKey = (): string => new URL(win.location.href).searchParams.get("session") || "";
  const currentAgent = (): string => {
    const mode = sidebar()?.["mode"];
    return artifactAgentFor(typeof mode === "string" ? mode : null, currentKey());
  };

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const button = (
    label: string,
    className: string,
    onClick?: (event: MouseEvent) => void,
    text: string = label,
  ): HTMLButtonElement => {
    const node = el("button", className, text);
    node.type = "button";
    node.setAttribute("aria-label", label);
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick?.(event);
    });
    return node;
  };

  const toast = (text: string): void => {
    const direct = fnAt(win, "__laolaoToast") ?? fnAt(win, "__pinkieNotice");
    if (direct) {
      direct(text);
      return;
    }
    const bar = sidebar();
    fnAt(bar, "toast")?.call(bar, text);
  };

  // WKWebView (macOS) or pywebview (Windows) shell present, bridge not yet injected.
  const inAppShell = (): boolean =>
    asRecord(asRecord(win["webkit"])?.["messageHandlers"]) !== undefined ||
    asRecord(win["pywebview"]) !== undefined;

  const native = async (message: UnknownRecord): Promise<unknown> => {
    const call = fnAt(win, "pinkieNative");
    if (!call) {
      throw new Error(inAppShell() ? "碧琪 App 还没准备好，稍后再试" : "这个功能要在碧琪 App 里用");
    }
    return call(message, NATIVE_TIMEOUT_MS);
  };

  const openFile = async (path: string): Promise<void> => {
    try {
      // A preview never authorizes running a generated script or executable.
      await native({ type: artifactCanOpen(win, path) ? "openFile" : "revealFile", path });
    } catch (error) {
      toast(errorText(error, "没能打开"));
    }
  };
  const revealFile = async (path: string): Promise<void> => {
    try {
      await native({ type: "revealFile", path });
    } catch (error) {
      toast(errorText(error, "没能显示"));
    }
  };

  const icon = (kind: string): SVGSVGElement => {
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("pinkie-art-icon");
    const path = doc.createElementNS(SVG_NS, "path");
    const d = Object.hasOwn(ARTIFACT_ICON, kind) ? ARTIFACT_ICON[kind] : undefined;
    path.setAttribute("d", d ?? DOC_ICON);
    svg.append(path);
    return svg;
  };

  return Object.freeze({
    win,
    doc,
    isMac,
    isWindows,
    revealLabel: () => artifactRevealLabel(isWindows ? "Windows" : win.navigator.platform || ""),
    request,
    rpcOk,
    currentKey,
    currentAgent,
    el,
    button,
    toast,
    openFile,
    revealFile,
    icon,
  });
}

export function confirmArtifactAction(
  ctx: ArtifactHostContext,
  title: string,
  text: string,
  okLabel: string,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const { doc, el, button } = ctx;
    const mask = el("div", "laolao-modal-mask pinkie-tools-mask pinkie-art-confirm");
    const box = el("div", "laolao-modal pinkie-tools-modal");
    box.setAttribute("role", "alertdialog");
    box.append(el("h3", "laolao-modal__title", title), el("p", "pinkie-art-confirm__text", text));
    const buttons = el("div", "laolao-modal__buttons");
    function done(value: boolean): void {
      mask.remove();
      doc.removeEventListener("keydown", onKey, true);
      resolve(value);
    }
    function onKey(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        done(false);
      }
    }
    doc.addEventListener("keydown", onKey, true);
    const cancel = button("取消", "laolao-modal__button", () => {
      done(false);
    });
    const ok = button(okLabel, "laolao-modal__button laolao-modal__button--primary", () => {
      done(true);
    });
    buttons.append(cancel, ok);
    box.append(buttons);
    mask.append(box);
    doc.body.append(mask);
    ok.focus();
  });
}

// ---------- P1 project settings ----------
const activeProjectSettingsClose = new WeakMap<Document, () => void>();

export function closeProjectSettingsDialog(doc: Document): void {
  const active = activeProjectSettingsClose.get(doc);
  if (active) {
    activeProjectSettingsClose.delete(doc);
    active();
  }
  doc.querySelector(".pinkie-project-settings")?.closest(".laolao-modal-mask")?.remove();
}

export async function openProjectSettingsDialog(
  ctx: ArtifactHostContext,
  name: string,
  folder = "",
): Promise<void> {
  const { win, doc, el, button } = ctx;
  closeProjectSettingsDialog(doc);
  let data: UnknownRecord;
  try {
    data = await ctx.rpcOk("pinkie.project.settings.get", { name, ...(folder ? { folder } : {}) });
  } catch (error) {
    ctx.toast(errorText(error, "没有成功"));
    return;
  }
  const projectFolder = stringAt(data, "folder");
  let pinned = stringList(data["pinned"]);
  let seq = 0;
  let timer = 0;

  const mask = el("div", "laolao-modal-mask pinkie-tools-mask");
  const box = el("form", "laolao-modal pinkie-tools-modal pinkie-project-settings");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "项目设置");
  box.append(el("h3", "laolao-modal__title", "项目设置"));
  const field = (labelText: string, control: HTMLElement, hint?: HTMLElement): void => {
    const wrap = el("label", "pinkie-ps-field");
    wrap.append(el("span", "pinkie-ps-label", labelText), control);
    if (hint) {
      wrap.append(hint);
    }
    box.append(wrap);
  };

  field("名称", el("div", "pinkie-ps-static", name));

  const folderRow = el("div", "pinkie-ps-folder");
  const folderText = el(
    "span",
    "pinkie-ps-folder__path",
    projectFolder ? projectFolder.replace(/^\/Users\/[^/]+/, "~") : "还没有选文件夹",
  );
  folderText.title = projectFolder;
  folderRow.append(folderText);
  if (projectFolder) {
    folderRow.append(
      button(ctx.revealLabel(), "pinkie-art-btn", () => {
        const bar = asRecord(win["__laolaoSidebar"]);
        const revealProject = fnAt(bar, "revealProject");
        if (!fnAt(win, "pinkieNative") && revealProject) {
          revealProject.call(bar, projectFolder);
          return;
        }
        void ctx.revealFile(projectFolder);
      }),
    );
  }
  field("文件夹", folderRow);

  const area = el("textarea", "pinkie-ps-instructions");
  area.maxLength = INSTRUCTIONS_MAX;
  area.rows = 8;
  area.placeholder = "碧琪在这个项目的每个会话里都会看到";
  area.value = stringAt(data, "instructions");
  const count = el("span", "pinkie-ps-count");
  const paintCount = (): void => {
    count.textContent = `${[...area.value].length} / ${INSTRUCTIONS_MAX}`;
  };
  area.addEventListener("input", paintCount);
  paintCount();
  field("项目说明", area, count);

  const pinList = el("ul", "pinkie-ps-pins");
  const picker = el("div", "pinkie-ps-picker");
  const find = el("input", "pinkie-ps-find");
  find.type = "search";
  find.placeholder = projectFolder ? "在项目文件夹里找文件…" : "先给项目选文件夹";
  find.disabled = !projectFolder;
  const results = el("ul", "pinkie-ps-results");
  picker.append(find, results);
  const pinWrap = el("div", "pinkie-ps-pinwrap");
  pinWrap.append(pinList, picker);
  field(`常看资料（最多 ${PINNED_MAX} 个，碧琪只看到路径，需要时再去读）`, pinWrap);

  const status = el("p", "pinkie-art-status");
  const buttons = el("div", "laolao-modal__buttons");
  const cancel = button("取消", "laolao-modal__button", () => {
    close();
  });
  const save = el("button", "laolao-modal__button laolao-modal__button--primary", "保存");
  save.type = "submit";
  buttons.append(cancel, save);
  box.append(status, buttons);

  const rel = (path: string): string =>
    projectFolder && path.startsWith(projectFolder)
      ? path.slice(projectFolder.length).replace(/^[\\/]/, "")
      : path;

  function paintPins(): void {
    pinList.replaceChildren();
    if (!pinned.length) {
      pinList.append(el("li", "pinkie-ps-empty", "还没有常看资料"));
    }
    for (const path of pinned) {
      const row = el("li", "pinkie-ps-pin");
      const text = el("span", "pinkie-ps-pin__path", rel(path));
      text.title = path;
      row.append(
        text,
        button(
          `移除 ${rel(path)}`,
          "pinkie-ps-pin__x",
          () => {
            pinned = pinned.filter((item) => item !== path);
            paintPins();
            void search();
          },
          "×",
        ),
      );
      pinList.append(row);
    }
    find.disabled = !projectFolder || pinned.length >= PINNED_MAX;
    if (pinned.length >= PINNED_MAX) {
      find.placeholder = `已经 ${PINNED_MAX} 个了`;
    }
  }

  async function search(): Promise<void> {
    if (!projectFolder) {
      return;
    }
    const mine = ++seq;
    let files: ProjectFile[] = [];
    try {
      const reply = await ctx.rpcOk("pinkie.project.settings.files", {
        name,
        folder: projectFolder,
        query: find.value.trim(),
      });
      files = parseProjectFiles(reply["files"]);
    } catch (error) {
      status.textContent = errorText(error, "没有成功");
    }
    if (mine !== seq) {
      return;
    }
    results.replaceChildren();
    for (const file of files.filter((item) => !pinned.includes(item.path)).slice(0, RESULTS_MAX)) {
      const row = el("li", "pinkie-ps-result");
      const pick = button(
        `加入常看资料：${file.rel}`,
        "pinkie-ps-result__btn",
        () => {
          if (pinned.length >= PINNED_MAX) {
            status.textContent = `常看资料最多 ${PINNED_MAX} 个`;
            return;
          }
          pinned.push(file.path);
          paintPins();
          void search();
        },
        file.rel,
      );
      row.append(pick);
      results.append(row);
    }
  }

  find.addEventListener("input", () => {
    win.clearTimeout(timer);
    timer = win.setTimeout(() => {
      void search();
    }, SEARCH_DEBOUNCE_MS);
  });
  find.addEventListener("focus", () => {
    void search();
  });

  function onKey(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }
  function close(): void {
    win.clearTimeout(timer);
    seq += 1;
    mask.remove();
    doc.removeEventListener("keydown", onKey, true);
    if (activeProjectSettingsClose.get(doc) === close) {
      activeProjectSettingsClose.delete(doc);
    }
  }
  doc.addEventListener("keydown", onKey, true);
  activeProjectSettingsClose.set(doc, close);
  mask.addEventListener("pointerdown", (event) => {
    if (event.target === mask) {
      close();
    }
  });

  const submit = async (): Promise<void> => {
    save.disabled = true;
    try {
      await ctx.rpcOk("pinkie.project.settings.set", {
        name,
        ...(projectFolder ? { folder: projectFolder } : {}),
        instructions: area.value,
        pinned,
      });
      close();
      ctx.toast("项目设置已保存，这个项目的会话下一轮起就会照做");
    } catch (error) {
      status.textContent = errorText(error, "没有成功");
      save.disabled = false;
    }
  };
  box.addEventListener("submit", (event) => {
    event.preventDefault();
    void submit();
  });

  paintPins();
  mask.append(box);
  doc.body.append(mask);
  win.setTimeout(() => {
    area.focus();
  }, 0);
}

// ---------- N4 shortcut sheet ----------
function hotkeyLabel(ctx: ArtifactHostContext): string {
  const { win, isMac } = ctx;
  const prefs = win["__pinkieNativeBridge"] ? asRecord(win["__pinkieShortcutPrefs"]) : undefined;
  const value = prefs?.["hotkey"];
  if (value === null) {
    return "已关闭";
  }
  if (typeof value !== "string" || !value || value === "default") {
    return isMac ? "⌥Space" : "Ctrl+Alt+Space";
  }
  return isMac
    ? value
        .replaceAll(/Alt\+?/gi, "⌥")
        .replaceAll(/(Ctrl|Control)\+?/gi, "⌃")
        .replaceAll(/Shift\+?/gi, "⇧")
        .replaceAll(/(Cmd|Command|Meta)\+?/gi, "⌘")
    : value;
}

export function buildShortcutGroups(ctx: ArtifactHostContext): ShortcutGroup[] {
  const k = (mac: string, other?: string): string =>
    ctx.isMac
      ? mac
      : other ||
        mac
          .replaceAll("⌘", "Ctrl+")
          .replaceAll("⇧", "Shift+")
          .replaceAll("⌥", "Alt+")
          .replaceAll("⌃", "Ctrl+");
  return [
    {
      title: "会话",
      items: [
        ["新会话", k("⌘N")],
        ["临时会话", k("⌘⇧N")],
        ["命令面板（找页面、会话）", k("⌘K")],
        ["上一条 / 下一条提问", k("⌥↑ / ⌥↓", "Alt+↑ / Alt+↓")],
        ["长对话目录", "顶栏「目录」"],
      ],
    },
    {
      title: "输入框",
      items: [
        ["发送", "Enter"],
        ["换行", k("⇧Enter", "Shift+Enter")],
        ["提及文件或会话", "@"],
        ["编辑消息时发送", k("⌘Enter")],
        ["取消编辑 / 关闭弹窗", "Esc"],
      ],
    },
    {
      title: "侧栏",
      items: [
        ["多选会话", `${k("⌘ 点击", "Ctrl+点击")} · ${k("⇧ 点击", "Shift+点击")}`],
        ["在列表里移动", "↑ / ↓"],
        ["打开会话", "Enter"],
        ["改名", "F2"],
        ["归档（可撤销）", "Delete"],
        ["取消选择", "Esc"],
      ],
    },
    {
      title: "作品",
      items: [
        ["上一个 / 下一个版本", "← / →"],
        ["关闭预览", "Esc"],
      ],
    },
    {
      title: "全局",
      items: [
        ["快速提问（在任何地方）", hotkeyLabel(ctx)],
        ["快捷键一览", k("⌘/")],
        ["显示 / 隐藏侧栏", k("⌘B")],
        ["打开 / 收起工作台", k("⌥⌘B")],
        ["终端面板", k("⌃`", "Ctrl+`")],
      ],
    },
    {
      title: "代码工作台",
      items: [
        ["快速打开文件", k("⌘P")],
        ["命令", k("⇧⌘P", "Ctrl+Shift+P")],
        ["在文件中搜索", k("⇧⌘F", "Ctrl+Shift+F")],
        ["保存", k("⌘S")],
        ["问碧琪（带上选中的代码）", k("⌘L")],
        ["行内修改", k("⌘I")],
      ],
    },
  ];
}

function parseGroupTuples(value: unknown): ShortcutGroup[] | null {
  if (!isUnknownArray(value)) {
    return null;
  }
  const groups: ShortcutGroup[] = [];
  for (const entry of value) {
    if (!isUnknownArray(entry)) {
      return null;
    }
    const [title, rows] = entry;
    if (typeof title !== "string" || !isUnknownArray(rows)) {
      return null;
    }
    const items: Array<[string, string]> = [];
    for (const row of rows) {
      if (!isUnknownArray(row)) {
        continue;
      }
      const [label, keys] = row;
      if (typeof label === "string" && typeof keys === "string") {
        items.push([label, keys]);
      }
    }
    groups.push({ title, items });
  }
  return groups;
}

// L38: in Metre mode `Pinkie.metreKeymap.groups` adds rows for the real key
// bindings (laolao-metre-keymap.js); it speaks the injected tuple shape.
function applyMetreKeymap(ctx: ArtifactHostContext, groups: ShortcutGroup[]): ShortcutGroup[] {
  const keymap = asRecord(asRecord(ctx.win["Pinkie"])?.["metreKeymap"]);
  const hook = fnAt(keymap, "groups");
  if (!hook) {
    return groups;
  }
  const tuples = groups.map((group): [string, Array<[string, string]>] => [
    group.title,
    group.items.map(([label, keys]): [string, string] => [label, keys]),
  ]);
  try {
    return parseGroupTuples(hook.call(keymap, tuples)) ?? groups;
  } catch {
    return groups;
  }
}

export function createShortcutsController(ctx: ArtifactHostContext): ShortcutsHandle {
  const { win, doc, el, button } = ctx;
  let sheet: ShortcutSheet | null = null;
  let openSeq = 0;
  let disposed = false;

  const loadPrefs = async (token: number): Promise<void> => {
    const bridge = asRecord(win["__pinkieNativeBridge"]);
    try {
      const load = fnAt(bridge, "loadPrefs");
      const prefs = load ? await load.call(bridge) : undefined;
      // Cache publication belongs to the same generation as the sheet.
      // Reversed native responses (or disposal) must not overwrite the
      // current preferences even when the stale sheet itself is suppressed.
      if (!disposed && token === openSeq) {
        win["__pinkieShortcutPrefs"] = prefs;
      }
    } catch {
      // Keep the last known prefs; the sheet falls back to the default hotkey.
    }
  };

  const open = async (): Promise<ShortcutSheet | null> => {
    if (sheet) {
      sheet.close();
      return null;
    }
    const token = ++openSeq;
    const opener = shortcutSheetOpener(doc);
    await loadPrefs(token);
    if (disposed || token !== openSeq) {
      return null;
    }
    const mask = el("div", "laolao-modal-mask pinkie-tools-mask");
    const box = el("div", "laolao-modal pinkie-tools-modal pinkie-shortcuts");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "快捷键");
    box.setAttribute("aria-modal", "true");
    const head = el("div", "pinkie-shortcuts__head");
    const close = button("关闭快捷键一览", "pinkie-art-close", closeSheet, "×");
    const focus = createShortcutSheetFocus(box, close, opener);
    head.append(el("h3", "laolao-modal__title", "快捷键"), close);
    const grid = el("div", "pinkie-shortcuts__grid");
    for (const group of applyMetreKeymap(ctx, buildShortcutGroups(ctx))) {
      const section = el("section", "pinkie-shortcuts__group");
      section.append(el("h4", "pinkie-shortcuts__title", group.title));
      const list = el("dl", "pinkie-shortcuts__list");
      for (const [label, keys] of group.items) {
        const row = el("div", "pinkie-shortcuts__row");
        row.append(el("dt", "", label), el("dd", "", keys));
        list.append(row);
      }
      section.append(list);
      grid.append(section);
    }
    box.append(head, grid);

    // Like the legacy shortcut sheet, own Escape before document-level
    // drawer listeners can collapse the underlying surface or move its focus.
    const keyOwner: EventTarget = doc.defaultView ?? doc;
    function onKey(event: Event): void {
      if (
        event instanceof KeyboardEvent &&
        event.target instanceof Node &&
        mask.contains(event.target) &&
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing &&
        event.keyCode !== 229
      ) {
        event.preventDefault();
        event.stopPropagation();
        closeSheet();
      }
    }
    function closeSheet(): void {
      const restoreFocus = focus.beforeClose();
      mask.remove();
      keyOwner.removeEventListener("keydown", onKey, true);
      if (sheet?.mask === mask) {
        sheet = null;
        restoreFocus();
      }
    }
    keyOwner.addEventListener("keydown", onKey, true);
    mask.addEventListener("pointerdown", (event) => {
      if (event.target === mask) {
        closeSheet();
      }
    });
    mask.append(box);
    doc.body.append(mask);
    sheet = { mask, close: closeSheet };
    focus.enter();
    return sheet;
  };

  const onShortcut = (event: KeyboardEvent): void => {
    const mod = ctx.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!mod || event.altKey || !(event.key === "/" || event.code === "Slash")) {
      return;
    }
    const target = event.target;
    if (target instanceof Element && target.closest(".monaco-editor")) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void open();
  };
  doc.addEventListener("keydown", onShortcut, true);

  return {
    open,
    close: () => {
      sheet?.close();
    },
    dispose: () => {
      disposed = true;
      openSeq += 1;
      doc.removeEventListener("keydown", onShortcut, true);
      sheet?.close();
    },
  };
}
