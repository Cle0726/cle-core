// Native project-folder picker bridge (K6-18 / 17a), ported from super-pinkie
// ui/injections/laolao-settings-user.js:1018-1042. Requests a folder through
// window.webkit.messageHandlers.laolaoProjectFolder and settles on the shell's
// window.__laolaoProjectFolderResult callback.
//
// Not installed yet: nothing in cle-core chooses a folder (the legacy QQ binding panel has
// no counterpart here). Wire installProjectFolderBridge() together with that consumer.
//
// Ownership: in Pinkie mode the base callback is laolao-sidebar.js:640, a synchronous head
// script that runs before modules, so the typeof guard below yields to it. settings-user,
// capabilities and workbench only swap in their own handler for one request and restore
// the previous one afterwards; they are not owners.

export const PROJECT_FOLDER_RESULT_KEY = "__laolaoProjectFolderResult";
export const PROJECT_FOLDER_TIMEOUT_MS = 120_000;

export type ProjectFolderPayload = {
  requestId?: string;
  path?: string;
  cancelled?: boolean;
  timeout?: boolean;
  error?: boolean;
};

type Poster = { postMessage: (message: unknown) => void };

export type ProjectFolderTarget = {
  webkit?: { messageHandlers?: { laolaoProjectFolder?: Partial<Poster> } };
  crypto?: { randomUUID?: () => string };
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  [key: string]: unknown;
};

export type ProjectFolderBridge = {
  available: () => boolean;
  choose: (path?: string) => Promise<ProjectFolderPayload>;
};

/** Same shape check as the injection: POSIX, drive-letter or UNC absolute path. */
export function absoluteProjectPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    // oxlint-disable-next-line no-control-regex
    !/[\u0000\r\n]/.test(value) &&
    /^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(value.trim())
  );
}

/** Folder path from a shell payload, or null for cancel/timeout/error/relative. */
export function pickedFolderPath(payload: ProjectFolderPayload | null | undefined): string | null {
  if (!payload || payload.cancelled || payload.timeout || payload.error) {
    return null;
  }
  return absoluteProjectPath(payload.path) ? payload.path.trim() : null;
}

export function installProjectFolderBridge(
  target: ProjectFolderTarget = globalThis as unknown as ProjectFolderTarget,
): ProjectFolderBridge | null {
  if (typeof target[PROJECT_FOLDER_RESULT_KEY] === "function") {
    return null; // laolao-sidebar.js already owns the callback
  }
  const pending = new Map<string, (payload: ProjectFolderPayload) => void>();
  const poster = (): Poster | null => {
    const handler = target.webkit?.messageHandlers?.laolaoProjectFolder;
    return typeof handler?.postMessage === "function" ? (handler as Poster) : null;
  };
  target[PROJECT_FOLDER_RESULT_KEY] = (payload: unknown) => {
    if (!payload || typeof payload !== "object") {
      return;
    }
    const id = (payload as ProjectFolderPayload).requestId;
    const settle = typeof id === "string" ? pending.get(id) : undefined;
    if (settle) {
      settle(payload as ProjectFolderPayload);
    }
  };
  let seq = 0;
  return {
    available: () => poster() !== null,
    choose: (path = "") =>
      new Promise<ProjectFolderPayload>((resolve) => {
        const bridge = poster();
        if (!bridge) {
          resolve({ error: true });
          return;
        }
        seq += 1;
        const requestId = target.crypto?.randomUUID?.() ?? `${Date.now()}-${seq}`;
        const finish = (payload: ProjectFolderPayload) => {
          if (!pending.delete(requestId)) {
            return;
          }
          target.clearTimeout(timer);
          resolve(payload);
        };
        const timer = target.setTimeout(() => finish({ timeout: true }), PROJECT_FOLDER_TIMEOUT_MS);
        pending.set(requestId, finish);
        try {
          // WebKit messageHandlers.postMessage takes no targetOrigin; this is not window.postMessage.
          // oxlint-disable-next-line unicorn/require-post-message-target-origin
          bridge.postMessage({ action: "choose", context: "qq", requestId, path });
        } catch {
          finish({ error: true });
        }
      }),
  };
}
