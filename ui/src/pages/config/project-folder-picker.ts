// Shared native picker callback: only consume our request and preserve the previous owner.
type FolderReply = { requestId?: string; path?: unknown; cancelled?: boolean; error?: unknown };
export type FolderWindow = Window & {
  webkit?: { messageHandlers?: { laolaoProjectFolder?: { postMessage: (data: unknown) => void } } };
  __laolaoProjectFolderResult?: (data: FolderReply) => void;
};
const pending = new WeakSet<FolderWindow>();

export function isAbsoluteProjectPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !value.includes(String.fromCharCode(0)) &&
    !/[\r\n]/.test(value) &&
    /^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(value)
  );
}

export function pickSettingsProjectFolder(
  initial: string,
  win: FolderWindow,
  signal?: AbortSignal,
): Promise<string | null> {
  const bridge = win.webkit?.messageHandlers?.laolaoProjectFolder;
  if (!bridge || pending.has(win) || signal?.aborted) {
    return Promise.resolve(null);
  }
  const requestId = win.crypto.randomUUID?.() ?? `pinkie-qq-${Date.now()}-${Math.random()}`;
  pending.add(win);
  return new Promise((resolve) => {
    const previous = win["__laolaoProjectFolderResult"];
    let settled = false;
    const finish = (path: string | null) => {
      if (settled) {
        return;
      }
      settled = true;
      win.clearTimeout(timer);
      pending.delete(win);
      signal?.removeEventListener("abort", cancel);
      if (win["__laolaoProjectFolderResult"] === receive) {
        if (previous) {
          win["__laolaoProjectFolderResult"] = previous;
        } else {
          delete win["__laolaoProjectFolderResult"];
        }
      }
      resolve(path);
    };
    const receive = (value: FolderReply) => {
      if (value?.requestId !== requestId) {
        previous?.(value);
        return;
      }
      const path = typeof value.path === "string" ? value.path.trim() : "";
      finish(!value.cancelled && !value.error && isAbsoluteProjectPath(path) ? path : null);
    };
    win["__laolaoProjectFolderResult"] = receive;
    const cancel = () => finish(null);
    const timer = win.setTimeout(cancel, 120_000);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      // WKWebView native handler, not Window.postMessage.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      bridge.postMessage({ action: "choose", context: "qq", requestId, path: initial.trim() });
    } catch {
      finish(null);
    }
  });
}
