/**
 * Shared helpers for the native session tools (K6, replacing super-pinkie
 * `ui/injections/laolao-session-tools.js` "shared" section). Every legacy
 * global the injection read is looked up lazily on use, so a provider that
 * appears later (the sidebar gateway, the toast, the native bridge) is picked
 * up on the next call, exactly like the injection's `window.__x?.` reads.
 */

export const MODE_AGENT: Readonly<Record<string, string>> = Object.freeze({
  chat: "main",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
});

const TEMP_KEY = /^agent:[a-z\d][a-z\d_-]*:dashboard:temp-[0-9a-f-]{36}$/i;
export const isTemp = (key: unknown): boolean => TEMP_KEY.test(String(key ?? ""));

export const INTERNAL =
  /^\s*(?:【子会话简报】|【来自关联会话的消息】|【就在这里继续】|NO_REPLY\s*$|HEARTBEAT_OK\s*$|\[Pinkie|\[CLE|<\w+-context)/u;

export const SIDEBAR_KEY = "__laolaoSidebar";
export const TOAST_KEY = "__laolaoToast";

export type ChatMessage = {
  role?: unknown;
  content?: unknown;
  text?: unknown;
  timestamp?: number;
  toolName?: unknown;
};
export type ChatAttachment = {
  id?: string;
  mimeType?: string;
  fileName?: string;
  sizeBytes?: number;
  dataUrl?: string;
};
export type ChatPaneState = {
  sessionKey?: string;
  chatMessages?: ChatMessage[];
  chatAttachments?: ChatAttachment[];
  chatMessage?: string;
  chatRunId?: unknown;
  chatSending?: unknown;
  handleSendChat?: (text: string, options?: { restoreDraft?: boolean }) => Promise<unknown>;
  requestUpdate?: () => void;
};
export type ChatPaneElement = HTMLElement & {
  state?: ChatPaneState;
  active?: boolean;
  requestUpdate?: () => void;
};

export type RpcResult = Record<string, unknown> & { ok?: boolean; error?: string };

export type SessionToolsTarget = Record<string, unknown> & {
  document?: Document;
  navigator?: Navigator;
};

export const textOf = (item: ChatMessage | null | undefined): string => {
  const content = item?.content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return typeof item?.text === "string" ? item.text : "";
  }
  return content
    .filter(
      (part: { type?: unknown; text?: unknown }) =>
        part?.type === "text" && typeof part.text === "string",
    )
    .map((part: { text: string }) => part.text)
    .join("\n");
};

export const chars = (text: unknown): string[] => [...String(text ?? "")];

export const clip = (text: unknown, n: number): string => {
  const list = chars(
    String(text ?? "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  return list.length > n ? `${list.slice(0, n).join("")}…` : list.join("");
};

export const pad = (n: number): string => String(n).padStart(2, "0");

export const stamp = (date = new Date()): string =>
  `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;

export const agentOf = (key: unknown): string =>
  /^agent:([^:]+):/.exec(String(key ?? ""))?.[1] ?? "";

export const utf8Base64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
};

export const fromBase64 = (b64: string): string =>
  new TextDecoder().decode(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));

/** dom-watch env bound to the kit's window, so its timers are the window's own. */
export const domWatchEnv = (kit: { doc: Document; win: Window }) => ({
  doc: kit.doc,
  setInterval: (handler: () => void, ms: number) =>
    kit.win.setInterval(handler, ms) as unknown as ReturnType<typeof setInterval>,
  clearInterval: (id: ReturnType<typeof setInterval>) =>
    kit.win.clearInterval(id as unknown as number),
});

export interface SessionToolsKit {
  readonly target: SessionToolsTarget;
  readonly doc: Document;
  readonly win: Window;
  readonly isMac: boolean;
  at<T>(key: string): T | null;
  fn<F>(owner: unknown, key: string): F | null;
  request(method: string, params?: Record<string, unknown>, timeout?: number): Promise<RpcResult>;
  rpcOk(method: string, params?: Record<string, unknown>, timeout?: number): Promise<RpcResult>;
  currentKey(): string;
  currentAgent(): string;
  sidebarMode(): string;
  pane(): ChatPaneElement | null;
  el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K];
  button(
    label: string,
    className: string,
    onClick?: (event: MouseEvent) => void,
    text?: string,
  ): HTMLButtonElement;
  toast(text: string): void;
  modal(
    title: string,
    build: (box: HTMLElement, close: () => void) => void,
    options?: { className?: string },
  ): { mask: HTMLElement; box: HTMLElement; close: () => void };
}

export function createSessionToolsKit(target: SessionToolsTarget): SessionToolsKit {
  const doc = target.document as Document;
  const win = target as unknown as Window;
  const at = <T>(key: string): T | null => {
    const value = target[key];
    return value !== null &&
      value !== undefined &&
      (typeof value === "object" || typeof value === "function")
      ? (value as T)
      : null;
  };
  const fn = <F>(owner: unknown, key: string): F | null => {
    if (owner === null || owner === undefined || typeof owner !== "object") {
      return null;
    }
    const value = (owner as Record<string, unknown>)[key];
    return typeof value === "function" ? (value as F) : null;
  };
  const sidebar = () => at<Record<string, unknown>>(SIDEBAR_KEY);

  const request: SessionToolsKit["request"] = (method, params, timeout = 20_000) => {
    const rpc = fn<(m: string, p?: unknown, t?: number) => Promise<RpcResult>>(
      sidebar(),
      "gwRequest",
    );
    return rpc ? rpc(method, params, timeout) : Promise.reject(new Error("网关未连接"));
  };
  const rpcOk: SessionToolsKit["rpcOk"] = async (method, params, timeout) => {
    const value = await request(method, params, timeout);
    if (value?.ok === false) {
      throw new Error(value.error || "没有成功");
    }
    return value;
  };
  const currentKey = (): string => {
    try {
      return new URL(win.location.href).searchParams.get("session") || "";
    } catch {
      return "";
    }
  };
  const sidebarMode = (): string => {
    const mode = sidebar()?.mode;
    return typeof mode === "string" ? mode : "";
  };
  const currentAgent = (): string => MODE_AGENT[sidebarMode()] || agentOf(currentKey()) || "main";
  const pane = (): ChatPaneElement | null =>
    doc.querySelector<ChatPaneElement>("openclaw-chat-pane[active]") ??
    doc.querySelector<ChatPaneElement>("openclaw-chat-pane");

  const el: SessionToolsKit["el"] = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
  const button: SessionToolsKit["button"] = (label, className, onClick, text = label) => {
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
    const own = target[TOAST_KEY];
    if (typeof own === "function") {
      (own as (t: string) => void)(text);
      return;
    }
    fn<(t: string) => void>(sidebar(), "toast")?.(text);
  };
  const modal: SessionToolsKit["modal"] = (title, build, { className = "" } = {}) => {
    const mask = el("div", "laolao-modal-mask pinkie-tools-mask");
    const box = el("div", `laolao-modal pinkie-tools-modal ${className}`);
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", title);
    box.append(el("h3", "laolao-modal__title", title));
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    const close = () => {
      mask.remove();
      doc.removeEventListener("keydown", onKey, true);
    };
    doc.addEventListener("keydown", onKey, true);
    mask.addEventListener("pointerdown", (event) => {
      if (event.target === mask) {
        close();
      }
    });
    build(box, close);
    mask.append(box);
    doc.body.append(mask);
    return { mask, box, close };
  };

  return {
    target,
    doc,
    win,
    isMac: /Mac|iPhone|iPad/i.test(target.navigator?.platform || ""),
    at,
    fn,
    request,
    rpcOk,
    currentKey,
    currentAgent,
    sidebarMode,
    pane,
    el,
    button,
    toast,
    modal,
  };
}
