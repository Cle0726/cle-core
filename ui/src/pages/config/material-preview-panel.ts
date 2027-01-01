// Native material bridge, action menu and preview panel migrated from
// super-pinkie's ui/injections/laolao-material-preview.js (K6-18 settings family).
// Every bridge / `__*` global is reached through bracket notation on the
// injected `win`, and everything this module installs is undone by `dispose()`.

import {
  clampSize,
  extensionOf,
  isAbsolute,
  nextRequestId,
  previewBounds,
  previewKind,
  revealLabel,
  typeLabel,
  type MaterialTarget,
} from "./material-preview-paths.ts";

export interface NativeMaterialResult {
  requestId?: string;
  ok?: boolean;
  error?: string;
  kind?: string;
  url?: string;
  text?: string;
  html?: string;
  truncated?: boolean;
  size?: number;
  bytes?: number;
  path?: string;
  name?: string;
  [key: string]: unknown;
}

export interface MaterialPreviewPanelDeps {
  win: Window & Record<string, unknown>;
  doc: Document;
}

export interface MaterialPreviewPanelHandle {
  requestNativeAction: (target: MaterialTarget, action: string) => Promise<NativeMaterialResult>;
  nativeBridgeAvailable: () => boolean;
  pathFromRow: (row: Element, rail: Element | null) => MaterialTarget | null;
  makeButton: (label: string, className: string) => HTMLButtonElement;
  openPreview: (
    rail: Element | null,
    target: MaterialTarget,
    registered?: NativeMaterialResult | null,
  ) => void;
  closePreview: (rail?: Element | null) => void;
  runFileAction: (target: MaterialTarget, action: string, rail?: Element | null) => Promise<void>;
  showActionMenu: (target: MaterialTarget, anchor: Element, rail?: Element | null) => void;
  checkAndShowActionMenu: (
    target: MaterialTarget | readonly MaterialTarget[],
    anchor: Element,
    rail?: Element | null,
    isCurrent?: () => boolean,
  ) => void;
  closeActionMenu: () => void;
  dismissActionMenuOutside: (target: Node) => void;
  dispose: () => void;
}

type PendingRequest = {
  resolve: (result: NativeMaterialResult) => void;
  reject: (error: Error) => void;
  timeout: number;
};

type MessageHandler = { postMessage: (message: unknown) => void };
type PreviewBridge = (payload: Record<string, unknown>) => unknown;
type ResultCallback = (payload: unknown) => void;
type ToastPayload = { message?: string; path?: string; actionLabel?: string };
type PanelSize = { width: number; height: number };

type ActiveMaterialBridge = {
  available: () => boolean;
  request: (target: MaterialTarget, action: string) => Promise<NativeMaterialResult>;
  revealToast: (payload: ToastPayload) => void;
};

const activeMaterialBridges = new WeakMap<Window, ActiveMaterialBridge>();

export function hasActiveMaterialBridge(win: Window): boolean {
  return activeMaterialBridges.get(win)?.available() ?? false;
}

export function requestActiveMaterialAction(
  win: Window,
  target: MaterialTarget,
  action: string,
): Promise<NativeMaterialResult> {
  const bridge = activeMaterialBridges.get(win);
  if (!bridge || !bridge.available()) {
    return Promise.reject(new Error("当前环境不支持原生文件预览。"));
  }
  return bridge.request(target, action);
}

export function showActiveMaterialToast(win: Window, payload: ToastPayload): void {
  activeMaterialBridges.get(win)?.revealToast(payload);
}

const RESULT_GLOBAL = "__laolaoMaterialPreviewResult";
const TOAST_GLOBAL = "__laolaoMaterialPreviewToast";
const SIZE_STORAGE_KEY = "laolao-material-preview-size-v2";
const PANEL_MARGIN = 16;
const TOAST_ID = "laolao-material-preview-toast";
const RESIZING_CLASS = "laolao-material-preview-resizing";
const EXPANDED_LABEL = "恢复侧栏预览（右下角可自由调节大小）";

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function isMessageHandler(value: unknown): value is MessageHandler {
  return typeof asRecord(value)?.["postMessage"] === "function";
}

function isPreviewBridge(value: unknown): value is PreviewBridge {
  return typeof value === "function";
}

function isResultCallback(value: unknown): value is ResultCallback {
  return typeof value === "function";
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function toResult(value: unknown): NativeMaterialResult {
  return (asRecord(value) ?? {}) as NativeMaterialResult;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return textOf(asRecord(error)?.["message"]) || fallback;
}

function failureMessage(result: NativeMaterialResult, fallback: string): string {
  return textOf(result["message"]) || textOf(result.error) || fallback;
}

// WKScriptMessageHandler.postMessage takes exactly one argument; it is not
// window.postMessage, so there is no target origin to pass.
function postToNative(handler: MessageHandler, message: unknown): void {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  handler.postMessage(message);
}

let requestNumber = 0;

export function createMaterialPreviewPanel(
  deps: MaterialPreviewPanelDeps,
): MaterialPreviewPanelHandle {
  const { win, doc } = deps;
  const pending = new Map<string, PendingRequest>();
  const sidebarPreviews = new Map<string, Promise<boolean>>();
  const sidebarAbandons = new Set<() => void>();
  const previewCleanups = new WeakMap<Element, () => void>();
  const errorNotes = new Set<HTMLElement>();
  const timers = new Set<number>();
  const lifecycle = new AbortController();
  const hadPreviousResult = Object.hasOwn(win, RESULT_GLOBAL);
  const previousResult = win[RESULT_GLOBAL];
  const hadPreviousToast = Object.hasOwn(win, TOAST_GLOBAL);
  const previousToast = win[TOAST_GLOBAL];
  let actionMenu: HTMLElement | null = null;
  let actionCheck: object | null = null;
  let disposed = false;
  let previewIntent = 0;

  const later = (callback: () => void, delay: number): number => {
    const id = win.setTimeout(() => {
      timers.delete(id);
      callback();
    }, delay);
    timers.add(id);
    return id;
  };

  const cancel = (id: number): void => {
    timers.delete(id);
    win.clearTimeout(id);
  };

  const currentRevealLabel = (): string => revealLabel(win.navigator?.userAgent ?? "");

  const messageHandler = (name: string): MessageHandler | null => {
    const handlers = asRecord(asRecord(win["webkit"])?.["messageHandlers"]);
    const handler = handlers?.[name];
    return isMessageHandler(handler) ? handler : null;
  };

  const outputPreview = (): Record<string, unknown> | null =>
    asRecord(asRecord(win["Pinkie"])?.["outputPreview"]);

  const windowsBridge = (): PreviewBridge | null => {
    const api = asRecord(asRecord(win["pywebview"])?.["api"]);
    const bridge = api?.["preview_material"];
    return api && isPreviewBridge(bridge) ? (payload) => bridge.call(api, payload) : null;
  };

  const textIn = (root: Element | null, selector: string): string =>
    root?.querySelector(selector)?.textContent?.trim() ?? "";

  function pathFromRow(row: Element, rail: Element | null): MaterialTarget | null {
    const name = textIn(row, ".chat-workspace-rail__file-name");
    const meta = textIn(row, ".chat-workspace-rail__file-meta");
    /* Browser rows are rendered as `relative/path / 12 KB`; session rows
       already put their path in the name. Split only a recognised size tail,
       so normal paths with spaces remain untouched. */
    const metadataPath = meta.match(/^(.*?)\s+\/\s+\d+(?:\.\d+)?\s*(?:B|KB|MB|GB)$/i)?.[1]?.trim();
    const visiblePath = metadataPath || name;
    if (!visiblePath) {
      return null;
    }
    const root = textIn(rail, ".chat-workspace-rail__path");
    const path =
      isAbsolute(visiblePath) || !root
        ? visiblePath
        : `${root.replace(/[\\/]+$/, "")}/${visiblePath.replace(/^[\\/]+/, "")}`;
    return {
      name: visiblePath.split(/[\\/]/).pop() || visiblePath,
      path,
      kind: extensionOf(visiblePath) ? previewKind(visiblePath) : "external",
    };
  }

  function nativeBridgeAvailable(): boolean {
    return Boolean(messageHandler("laolaoMaterialPreview") || windowsBridge());
  }

  function requestNativeAction(
    target: MaterialTarget,
    action: string,
  ): Promise<NativeMaterialResult> {
    if (disposed) {
      return Promise.reject(new Error("文件操作功能已经关闭。"));
    }
    const payload: Record<string, unknown> = { action, path: target.path };
    if (target.kind) {
      payload["kind"] = target.kind;
    }
    const macHandler = messageHandler("laolaoMaterialPreview");
    if (macHandler) {
      const requestId = nextRequestId(Date.now(), ++requestNumber);
      return new Promise<NativeMaterialResult>((resolve, reject) => {
        const timeout = later(
          () => {
            pending.delete(requestId);
            reject(new Error("文件操作没有及时回应，请再点一次。"));
          },
          action === "save" ? 120_000 : 8_000,
        );
        pending.set(requestId, { resolve, reject, timeout });
        try {
          postToNative(macHandler, { ...payload, requestId });
        } catch (error) {
          cancel(timeout);
          pending.delete(requestId);
          reject(error instanceof Error ? error : new Error(errorMessage(error, "文件操作失败。")));
        }
      });
    }
    const bridge = windowsBridge();
    if (bridge) {
      return Promise.resolve()
        .then(() => {
          if (disposed) {
            throw new Error("文件操作已取消。");
          }
          return bridge(payload);
        })
        .then((value) => {
          const result = toResult(value);
          if (result.ok === false) {
            throw new Error(failureMessage(result, "这个文件暂时无法打开。"));
          }
          return result;
        });
    }
    return Promise.reject(new Error("当前 App 还没有加载文件操作功能。"));
  }

  const onNativeResult = (payload: unknown): void => {
    const result = toResult(payload);
    const request =
      typeof result.requestId === "string" ? pending.get(result.requestId) : undefined;
    if (!request || typeof result.requestId !== "string") {
      if (isResultCallback(previousResult)) {
        previousResult(payload);
      }
      return;
    }
    pending.delete(result.requestId);
    cancel(request.timeout);
    if (result.ok) {
      request.resolve(result);
    } else {
      request.reject(new Error(failureMessage(result, "这个材料暂时无法预览。")));
    }
  };
  win[RESULT_GLOBAL] = onNativeResult;

  function closePreview(rail: Element | null = null): void {
    previewIntent += 1;
    const panels: Element[] = [...doc.querySelectorAll(".laolao-material-preview")];
    if (!panels.length) {
      const panel = rail?.querySelector(":scope > .laolao-material-preview");
      if (panel) {
        panels.push(panel);
      }
    }
    for (const panel of panels) {
      previewCleanups.get(panel)?.();
      previewCleanups.delete(panel);
      panel.remove();
    }
  }

  const rememberedSize = (): PanelSize | null => {
    try {
      const raw: unknown = JSON.parse(win.localStorage.getItem(SIZE_STORAGE_KEY) ?? "null");
      const value = asRecord(raw);
      const width = value?.["width"];
      const height = value?.["height"];
      return typeof width === "number" &&
        Number.isFinite(width) &&
        typeof height === "number" &&
        Number.isFinite(height)
        ? { width, height }
        : null;
    } catch {
      return null;
    }
  };

  const setExpandedSize = (
    panel: HTMLElement,
    requested: PanelSize | null = rememberedSize(),
  ): PanelSize => {
    const { maxWidth, maxHeight } = previewBounds(win.innerWidth, win.innerHeight, PANEL_MARGIN);
    const width = clampSize(
      requested?.width ?? Math.min(1080, maxWidth),
      Math.min(420, maxWidth),
      maxWidth,
    );
    const height = clampSize(
      requested?.height ?? Math.min(780, maxHeight),
      Math.min(340, maxHeight),
      maxHeight,
    );
    panel.style.setProperty("--laolao-material-preview-width", `${Math.round(width)}px`);
    panel.style.setProperty("--laolao-material-preview-height", `${Math.round(height)}px`);
    return { width, height };
  };

  const rememberSize = (size: PanelSize): void => {
    try {
      win.localStorage.setItem(
        SIZE_STORAGE_KEY,
        JSON.stringify({ width: Math.round(size.width), height: Math.round(size.height) }),
      );
    } catch {
      // Private browsing and strict storage policies must not block a preview.
    }
  };

  const stopResizing = (): void => {
    doc.documentElement.classList.remove(RESIZING_CLASS);
  };

  const attachResizeHandle = (
    panel: HTMLElement,
    handle: HTMLElement,
    signal: AbortSignal,
  ): (() => void) => {
    let active: { id: number; x: number; y: number; width: number; height: number } | null = null;
    const finish = (): void => {
      const previous = active;
      if (!previous) {
        return;
      }
      active = null;
      stopResizing();
      if (handle.hasPointerCapture?.(previous.id)) {
        handle.releasePointerCapture(previous.id);
      }
    };
    handle.addEventListener(
      "pointerdown",
      (event: PointerEvent) => {
        if (active || !panel.classList.contains("is-expanded") || event.button !== 0) {
          return;
        }
        try {
          handle.setPointerCapture?.(event.pointerId);
        } catch {
          return;
        }
        const bounds = panel.getBoundingClientRect();
        active = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          width: bounds.width,
          height: bounds.height,
        };
        doc.documentElement.classList.add(RESIZING_CLASS);
        event.preventDefault();
        event.stopPropagation();
      },
      { signal },
    );
    handle.addEventListener(
      "pointermove",
      (move: PointerEvent) => {
        const start = active;
        if (
          !start ||
          move.pointerId !== start.id ||
          !panel.isConnected ||
          !panel.classList.contains("is-expanded")
        ) {
          return;
        }
        rememberSize(
          setExpandedSize(panel, {
            width: start.width + move.clientX - start.x,
            height: start.height + move.clientY - start.y,
          }),
        );
      },
      { signal },
    );
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      handle.addEventListener(
        name,
        (event) => {
          if (active?.id === event.pointerId) {
            finish();
          }
        },
        { signal },
      );
    }
    signal.addEventListener("abort", finish, { once: true });
    return finish;
  };

  function makeButton(label: string, className: string): HTMLButtonElement {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = className;
    button.setAttribute("aria-label", label);
    button.title = label;
    return button;
  }

  const requestSidebarPreview = (target: MaterialTarget): Promise<boolean> => {
    // Windows has a separate, unprivileged web browser. Keep local materials
    // in the existing validated native preview instead of sending file paths
    // to that browser (which intentionally only accepts HTTP(S) URLs).
    if (doc.documentElement?.dataset["pinkiePlatform"] === "windows" && windowsBridge()) {
      return Promise.resolve(false);
    }
    const handler = messageHandler("laolaoBrowserWorkspace");
    if (!handler || disposed) {
      return Promise.resolve(false);
    }
    const existing = sidebarPreviews.get(target.path);
    if (existing) {
      return existing;
    }
    const request = new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const finish = (ok: boolean, reason = ""): void => {
        if (settled) {
          return;
        }
        settled = true;
        cancel(timeout);
        win.removeEventListener("laolao:browser-show-file", onResult);
        sidebarPreviews.delete(target.path);
        sidebarAbandons.delete(abandon);
        if (ok) {
          resolve(true);
        } else {
          reject(new Error(reason || "浏览器里的文件没有打开，请再试一次。"));
        }
      };
      const onResult = (event: Event): void => {
        const detail = asRecord((event as CustomEvent<unknown>).detail);
        if (detail?.["path"] === target.path) {
          finish(detail["ok"] === true, textOf(detail["reason"]));
        }
      };
      const abandon = (): void => {
        finish(false, "文件预览已取消。");
      };
      // This bridge owns the preview. A slow acknowledgement must never open
      // a second iframe viewer while the native browser is still navigating.
      const timeout = later(() => {
        finish(false, "浏览器正在打开文件，请稍后再试。");
      }, 8000);
      win.addEventListener("laolao:browser-show-file", onResult, { signal: lifecycle.signal });
      sidebarAbandons.add(abandon);
      try {
        postToNative(handler, { action: "show-file", path: target.path });
      } catch (error) {
        finish(false, errorMessage(error, ""));
      }
    });
    sidebarPreviews.set(target.path, request);
    void request
      .finally(() => {
        sidebarPreviews.delete(target.path);
      })
      .catch(() => undefined);
    return request;
  };

  function runFileAction(
    target: MaterialTarget,
    action: string,
    rail: Element | null = null,
  ): Promise<void> {
    if (action === "preview") {
      if (target.kind !== "external") {
        const tabEvent = new CustomEvent("pinkie:open-file-tab", {
          detail: { path: target.path },
          cancelable: true,
        });
        if (!doc.dispatchEvent(tabEvent)) {
          closePreview(rail);
          return Promise.resolve();
        }
      }
      if (messageHandler("laolaoBrowserWorkspace")) {
        closePreview(rail);
      }
      const intent = ++previewIntent;
      return requestSidebarPreview(target)
        .then((opened) => {
          if (disposed || intent !== previewIntent) {
            return;
          }
          if (opened) {
            closePreview(rail);
          } else {
            openPreview(rail, target);
          }
        })
        .catch((error: unknown) => {
          if (!disposed && intent === previewIntent) {
            showFileActionError(errorMessage(error, "文件预览没有打开。"));
          }
        });
    }
    return requestNativeAction(target, action)
      .then((result) => {
        if (action === "save") {
          revealToast({
            message: `已保存到下载：「${target.name}」`,
            path: result.path,
            actionLabel: currentRevealLabel(),
          });
        } else if (action === "open-default") {
          revealToast({
            message: `已用默认应用打开「${target.name}」`,
            path: target.path,
            actionLabel: currentRevealLabel(),
          });
        } else if (action === "open") {
          openPreview(rail, target, result);
        }
      })
      .catch((error: unknown) => {
        showFileActionError(errorMessage(error, "文件操作失败。"));
      });
  }

  function closeActionMenu(): void {
    actionMenu?.remove();
    actionMenu = null;
    actionCheck = null;
  }

  function dismissActionMenuOutside(target: Node): void {
    // No mounted menu can also mean a check is still pending. Invalidate its
    // token on outside interaction so a late success/error cannot show a menu.
    if (!actionMenu?.contains(target)) {
      closeActionMenu();
    }
  }

  function showFileActionError(message: string): void {
    if (disposed) {
      return;
    }
    const note = doc.createElement("div");
    note.className = "laolao-material-menu laolao-material-menu--error";
    note.textContent = message;
    doc.body.append(note);
    const left = Math.max(12, Math.min(win.innerWidth - 300, (win.innerWidth - 280) / 2));
    note.style.left = `${left}px`;
    note.style.top = `${Math.max(12, win.innerHeight - 92)}px`;
    errorNotes.add(note);
    later(() => {
      errorNotes.delete(note);
      note.remove();
    }, 4200);
  }

  function showActionMenu(
    target: MaterialTarget,
    anchor: Element,
    rail: Element | null = null,
    isCurrent: () => boolean = () => true,
  ): void {
    closeActionMenu();
    if (disposed || !anchor.isConnected || !isCurrent()) {
      return;
    }
    const menu = doc.createElement("div");
    menu.className = "laolao-material-menu";
    menu.setAttribute("role", "menu");
    const entries: Array<[string, string]> = [
      ["预览", "preview"],
      ["保存到下载", "save"],
      [currentRevealLabel(), "reveal"],
    ];
    for (const [label, action] of entries) {
      const button = makeButton(label, "laolao-material-menu__item");
      button.textContent = label;
      button.setAttribute("role", "menuitem");
      button.addEventListener(
        "click",
        () => {
          if (actionMenu !== menu || !menu.isConnected) {
            return;
          }
          closeActionMenu();
          if (anchor.isConnected && isCurrent()) {
            void runFileAction(target, action, rail);
          }
        },
        { signal: lifecycle.signal },
      );
      menu.append(button);
    }
    doc.body.append(menu);
    const bounds = anchor.getBoundingClientRect();
    const left = Math.max(10, Math.min(win.innerWidth - 210, bounds.left));
    const top = Math.max(10, Math.min(win.innerHeight - 160, bounds.bottom + 5));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    actionMenu = menu;
  }

  function checkAndShowActionMenu(
    targetOrCandidates: MaterialTarget | readonly MaterialTarget[],
    anchor: Element,
    rail: Element | null = null,
    isCurrent: () => boolean = () => true,
  ): void {
    closeActionMenu();
    const candidates = Array.isArray(targetOrCandidates)
      ? targetOrCandidates
      : [targetOrCandidates];
    if (candidates.length === 0) {
      return;
    }
    const check = {};
    actionCheck = check;
    const current = (): boolean => actionCheck === check && anchor.isConnected && isCurrent();
    void (async () => {
      let lastError: unknown = null;
      for (const candidate of candidates) {
        if (!current()) {
          return;
        }
        try {
          await requestNativeAction(candidate, "check");
          if (current()) {
            showActionMenu(candidate, anchor, rail, isCurrent);
          }
          return;
        } catch (error: unknown) {
          if (lastError === null) {
            lastError = error;
          } else {
            const previous = errorMessage(lastError, "");
            const next = errorMessage(error, "");
            // Prefer an explicit policy/access error over a generic "missing" when probing alternatives.
            if (/不存在|已移动|已删除|没有找到|原位置/.test(previous) && next) {
              lastError = error;
            }
          }
        }
      }
      if (current()) {
        showFileActionError(errorMessage(lastError, "这个文件不存在或无法打开。"));
      }
    })();
  }

  function revealToast(payload: ToastPayload): void {
    if (disposed) {
      return;
    }
    doc.getElementById(TOAST_ID)?.remove();
    const toast = doc.createElement("div");
    toast.id = TOAST_ID;
    toast.className = "laolao-material-toast";
    toast.setAttribute("role", "status");
    const message = doc.createElement("span");
    message.textContent = payload.message || "文件操作已完成。";
    toast.append(message);
    const path = payload.path;
    if (typeof path === "string" && path) {
      const label = payload.actionLabel || currentRevealLabel();
      const reveal = makeButton(label, "laolao-material-toast__reveal");
      reveal.textContent = label;
      reveal.addEventListener(
        "click",
        () => {
          reveal.disabled = true;
          requestNativeAction({ path, name: path.split(/[\\/]/).pop() || path, kind: "" }, "reveal")
            .then(() => {
              message.textContent = "已经在访达中显示。";
              later(() => {
                toast.remove();
              }, 1800);
            })
            .catch((error: unknown) => {
              message.textContent = errorMessage(error, "无法在访达中显示这个文件。");
              reveal.disabled = false;
            });
        },
        { signal: lifecycle.signal },
      );
      toast.append(reveal);
    }
    doc.body.append(toast);
    later(() => {
      toast.remove();
    }, 12_000);
  }
  const onNativeToast = (payload: unknown): void => {
    const record = asRecord(payload);
    revealToast({
      message: textOf(record?.["message"]),
      path: textOf(record?.["path"]),
      actionLabel: textOf(record?.["actionLabel"]),
    });
  };
  win[TOAST_GLOBAL] = onNativeToast;

  const loadingText = (kind: string): string => {
    if (["pdf", "word", "sheet", "slides"].includes(kind)) {
      return "正在翻开文档…";
    }
    if (kind === "html") {
      return "正在打开网页…";
    }
    if (kind === "video") {
      return "正在加载视频…";
    }
    if (kind === "audio") {
      return "正在加载音频…";
    }
    return kind === "text" ? "正在读取文本…" : "正在展开图片…";
  };

  function openPreview(
    rail: Element | null,
    target: MaterialTarget,
    registered: NativeMaterialResult | null = null,
  ): void {
    if (disposed) {
      return;
    }
    const host = rail && rail.getBoundingClientRect().width >= 260 ? rail : null;
    if (target.kind === "external") {
      requestNativeAction(target, "open-default")
        .then(() => {
          revealToast({
            message: `已用默认应用打开「${target.name}」`,
            path: target.path,
            actionLabel: currentRevealLabel(),
          });
        })
        .catch((error: unknown) => {
          showFileActionError(errorMessage(error, "无法打开这个文件。"));
        });
      return;
    }
    closePreview(host);
    const panel = doc.createElement("section");
    panel.className = `laolao-material-preview is-loading${host ? "" : " is-detached"}`;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", `${target.name} 预览`);
    const panelLifecycle = new AbortController();
    const abortPanel = (): void => {
      panelLifecycle.abort();
    };
    lifecycle.signal.addEventListener("abort", abortPanel, {
      once: true,
      signal: panelLifecycle.signal,
    });
    previewCleanups.set(panel, abortPanel);
    const signal = panelLifecycle.signal;

    const header = doc.createElement("header");
    header.className = "laolao-material-preview__header";
    const back = makeButton("返回文件", "laolao-material-preview__back");
    back.textContent = "‹";
    const title = doc.createElement("strong");
    title.className = "laolao-material-preview__title";
    title.textContent = target.name;
    title.title = target.path;
    const type = doc.createElement("span");
    type.className = "laolao-material-preview__type";
    type.textContent = typeLabel(target.kind);
    const expand = makeButton("放大预览", "laolao-material-preview__expand");
    expand.textContent = "⛶";
    const close = makeButton("关闭预览", "laolao-material-preview__close");
    close.textContent = "×";

    const resizeHandle = doc.createElement("div");
    resizeHandle.className = "laolao-material-preview__resize";
    resizeHandle.setAttribute("role", "separator");
    resizeHandle.setAttribute("aria-label", "拖动以调节预览大小");
    resizeHandle.title = "拖动以调节宽度和高度";
    resizeHandle.hidden = true;

    const stopResize = attachResizeHandle(panel, resizeHandle, signal);
    expand.addEventListener(
      "click",
      () => {
        const expanded = panel.classList.toggle("is-expanded");
        if (expanded) {
          setExpandedSize(panel);
        } else {
          stopResize();
          panel.style.removeProperty("--laolao-material-preview-width");
          panel.style.removeProperty("--laolao-material-preview-height");
        }
        resizeHandle.hidden = !expanded;
        expand.textContent = expanded ? "↙" : "⛶";
        expand.setAttribute("aria-label", expanded ? EXPANDED_LABEL : "放大预览");
        expand.title = expanded ? EXPANDED_LABEL : "放大预览";
        panel.setAttribute("aria-modal", expanded ? "true" : "false");
      },
      { signal },
    );
    back.addEventListener("click", () => closePreview(host), { signal });
    close.addEventListener("click", () => closePreview(host), { signal });
    header.append(back, title, type, expand, close);

    const body = doc.createElement("div");
    body.className = "laolao-material-preview__body";
    const loading = doc.createElement("p");
    loading.className = "laolao-material-preview__loading";
    loading.textContent = loadingText(target.kind);
    body.append(loading);
    win.addEventListener(
      "resize",
      () => {
        if (panel.isConnected && panel.classList.contains("is-expanded")) {
          const bounds = panel.getBoundingClientRect();
          setExpandedSize(panel, { width: bounds.width, height: bounds.height });
        }
      },
      { passive: true, signal },
    );
    panel.append(header, body, resizeHandle);
    (host ?? doc.body).append(panel);

    const opening: Promise<NativeMaterialResult> = registered
      ? Promise.resolve(registered)
      : requestNativeAction(target, "open");
    opening
      .then((result) => {
        if (!panel.isConnected) {
          return;
        }
        const source = textOf(result.url) || textOf(result["src"]);
        if (!source) {
          throw new Error("预览地址为空。");
        }
        panel.classList.remove("is-loading");
        body.replaceChildren();
        const documents = outputPreview();
        const isDocument = documents?.["isDocument"];
        const fromNative = documents?.["fromNative"];
        if (
          typeof isDocument === "function" &&
          isDocument.call(documents, target.path) === true &&
          typeof fromNative === "function" &&
          /^data:/i.test(source)
        ) {
          return fromNative.call(documents, body, target, source, signal);
        }
        // Office bytes require the existing document renderer. Do not treat a
        // missing renderer or malformed source as an image or launch an app.
        if (["word", "sheet", "slides"].includes(target.kind)) {
          throw new Error("此文档暂时无法预览。");
        }
        if (target.kind === "pdf" || target.kind === "html" || target.kind === "text") {
          const frame = doc.createElement("iframe");
          frame.className = `laolao-material-preview__document laolao-material-preview__${target.kind}`;
          frame.src = source;
          frame.title = `${target.name} ${typeLabel(target.kind)} 预览`;
          /* HTML needs its own document for styles and interaction, but must
             never inherit access to or navigate the surrounding chat page. */
          if (target.kind === "html") {
            frame.setAttribute("sandbox", "allow-scripts");
            frame.referrerPolicy = "no-referrer";
          } else if (target.kind === "text") {
            frame.setAttribute("sandbox", "");
          }
          body.append(frame);
        } else if (target.kind === "video" || target.kind === "audio") {
          const media: HTMLMediaElement =
            target.kind === "video" ? doc.createElement("video") : doc.createElement("audio");
          media.className = `laolao-material-preview__media laolao-material-preview__${target.kind}`;
          media.src = source;
          media.controls = true;
          media.preload = "metadata";
          media.setAttribute("playsinline", "");
          media.setAttribute("aria-label", target.name);
          body.append(media);
        } else {
          const image = doc.createElement("img");
          image.className = "laolao-material-preview__image chat-tool-card__preview-image";
          image.src = source;
          image.alt = target.name;
          image.decoding = "async";
          body.append(image);
        }
      })
      .catch((error: unknown) => {
        if (!panel.isConnected) {
          return;
        }
        panel.classList.remove("is-loading");
        const message = doc.createElement("p");
        message.className = "laolao-material-preview__error";
        message.textContent = error instanceof Error ? error.message : "这个材料暂时无法预览。";
        body.replaceChildren(message);
        const documents = outputPreview();
        const offerDefault = documents?.["offerDefault"];
        if (typeof offerDefault === "function") {
          offerDefault.call(documents, body, target, () => {
            void runFileAction(target, "open-default", rail);
          });
        }
      });
  }

  const bridgeEntry: ActiveMaterialBridge = {
    available: nativeBridgeAvailable,
    request: requestNativeAction,
    revealToast,
  };
  activeMaterialBridges.set(win, bridgeEntry);

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (activeMaterialBridges.get(win) === bridgeEntry) {
      activeMaterialBridges.delete(win);
    }
    // Each abandon/cancel deletes only its own entry; Set and Map iteration
    // tolerates deleting the current entry.
    for (const abandon of sidebarAbandons) {
      abandon();
    }
    sidebarAbandons.clear();
    sidebarPreviews.clear();
    for (const [requestId, request] of pending) {
      pending.delete(requestId);
      cancel(request.timeout);
      request.reject(new Error("文件操作已取消。"));
    }
    closeActionMenu();
    closePreview();
    lifecycle.abort();
    for (const id of timers) {
      cancel(id);
    }
    doc.getElementById(TOAST_ID)?.remove();
    for (const note of errorNotes) {
      note.remove();
    }
    errorNotes.clear();
    stopResizing();
    if (win[RESULT_GLOBAL] === onNativeResult) {
      if (hadPreviousResult) {
        win[RESULT_GLOBAL] = previousResult;
      } else {
        delete win[RESULT_GLOBAL];
      }
    }
    if (win[TOAST_GLOBAL] === onNativeToast) {
      if (hadPreviousToast) {
        win[TOAST_GLOBAL] = previousToast;
      } else {
        delete win[TOAST_GLOBAL];
      }
    }
  }

  return {
    requestNativeAction,
    nativeBridgeAvailable,
    pathFromRow,
    makeButton,
    openPreview,
    closePreview,
    runFileAction,
    showActionMenu,
    checkAndShowActionMenu,
    closeActionMenu,
    dismissActionMenuOutside,
    dispose,
  };
}
