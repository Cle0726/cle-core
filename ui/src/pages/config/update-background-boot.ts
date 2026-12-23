import {
  createUpdateBackground,
  type UpdateBackgroundApi,
  type UpdateBackgroundController,
  type UpdateBackgroundPort,
  type UpdateOffer,
} from "./update-background.ts";
import type { UpdateDialogBoot, UpdateDialogTarget } from "./update-dialog-boot.ts";
import { UPDATE_DIALOG_ID } from "./update-dialog-boot.ts";
import type { UpdateDialogState, UpdateInfo, UpdateRoute } from "./update-dialog-view.ts";
import { isUpdateSupportedMode } from "./update-dialog.ts";

const RESULT_KEY = "__pinkieUpdateResult";
const LEGACY_BACKGROUND = "laolao-update-background.js";
const LEGACY_DIALOG = "laolao-update-dialog.js";
const CHECK_TIMEOUT = 150_000;
const PREPARE_TIMEOUT = 31 * 60_000;
const MAC_REQUEST_START = 900_000_000;
const MAC_REQUEST_LIMIT = 1_000_000_000;

function activeScripts(doc: Document, filename: string): HTMLScriptElement[] {
  return Array.from(doc.querySelectorAll<HTMLScriptElement>(`script[src*="${filename}"]`)).filter(
    (script) => {
      const type = script.type.trim().split(";")[0].trim().toLowerCase();
      return (
        type === "module" ||
        (!script.noModule &&
          (!type ||
            /^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/.test(
              type,
            )))
      );
    },
  );
}

export function hasLegacyUpdateDialog(doc: Document): boolean {
  return activeScripts(doc, LEGACY_DIALOG).length > 0;
}

type Timer = {
  set: (cb: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;

function macHandler(target: UpdateDialogTarget) {
  return target["__pinkieMacUpdaterV2"] ? target.webkit?.messageHandlers?.laolaoUpdate : undefined;
}

function attachCoreController(
  target: UpdateDialogTarget,
  doc: Document,
  dialog: UpdateDialogBoot,
  timer: Timer,
) {
  // The existing native result callback owns the dialog's low request IDs.
  // Borrow the same WebKit channel for background check/prepare in a disjoint,
  // bounded range accepted by Launcher.swift. Never send an apply request.
  let next = MAC_REQUEST_START;
  const requests = new Map<number, { resolve: (value: unknown) => void; timeout: unknown }>();
  const foregroundResult = target[RESULT_KEY];
  let wrappedResult = false;
  let disposed = false;
  const onResult = (id: unknown, value: unknown): void => {
    const request = typeof id === "number" ? requests.get(id) : undefined;
    if (request && typeof id === "number") {
      requests.delete(id);
      timer.clear(request.timeout);
      request.resolve(value);
    } else if (typeof foregroundResult === "function") {
      foregroundResult.call(target, id, value);
    }
  };

  const macRequest = (action: "check" | "prepare", route: UpdateRoute): Promise<unknown> => {
    const handler = macHandler(target);
    if (
      disposed ||
      !handler ||
      next >= MAC_REQUEST_LIMIT ||
      typeof foregroundResult !== "function"
    ) {
      return Promise.resolve(undefined);
    }
    if (!wrappedResult && target[RESULT_KEY] === foregroundResult) {
      target[RESULT_KEY] = onResult;
      wrappedResult = true;
    }
    if (target[RESULT_KEY] !== onResult) {
      return Promise.resolve(undefined);
    }
    const request = next++;
    return new Promise((resolve) => {
      const timeout = timer.set(
        () => {
          requests.delete(request);
          resolve(undefined);
        },
        action === "prepare" ? PREPARE_TIMEOUT : CHECK_TIMEOUT,
      );
      requests.set(request, { resolve, timeout });
      try {
        const postUpdate = handler.postMessage.bind(handler);
        postUpdate({ action, route, request });
      } catch {
        requests.delete(request);
        timer.clear(timeout);
        resolve(undefined);
      }
    });
  };

  const api = (): UpdateBackgroundApi | null => {
    const windows = target.pywebview?.api;
    if (windows) {
      // Preserve the existing manual bridge capability gate.
      if (typeof windows.apply_update !== "function") {
        return null;
      }
      const check = windows.check_for_updates?.bind(windows);
      const prepare = windows.prepare_update?.bind(windows);
      return check && prepare ? { check_for_updates: check, prepare_update: prepare } : null;
    }
    return macHandler(target) && typeof foregroundResult === "function"
      ? {
          check_for_updates: (route) => macRequest("check", route),
          prepare_update: (route) => macRequest("prepare", route),
        }
      : null;
  };

  let running = false;
  let pendingOpen: { info?: UpdateInfo } | undefined;
  const originalOpen = dialog.bridge.open;
  const state: UpdateDialogState = {
    ...dialog.state(),
    get busy() {
      return running || dialog.state().busy;
    },
    set busy(busy: boolean) {
      running = busy;
    },
  };
  const supported = () =>
    !disposed && isUpdateSupportedMode(doc.documentElement.dataset.laolaoMode) && Boolean(api());
  const open: UpdateDialogBoot["bridge"]["open"] = (info) => {
    if (!supported()) {
      return false;
    }
    if (running) {
      pendingOpen = { info };
      return true;
    }
    return originalOpen.call(
      dialog.bridge,
      info ?? (state.stage === "ready" ? (state.info ?? undefined) : undefined),
    );
  };
  dialog.bridge.open = open;
  const ui: UpdateBackgroundController = {
    state,
    supported() {
      if (!state.busy) {
        state.route = dialog.state().route;
      }
      return supported();
    },
    api,
    node: () => doc.getElementById(UPDATE_DIALOG_ID),
    paint() {
      if (!running && pendingOpen) {
        const { info } = pendingOpen;
        pendingOpen = undefined;
        // The request that just finished knows more than a snapshot passed
        // while the package was still being prepared.
        open(state.stage === "ready" ? (state.info ?? info) : info);
      }
    },
  };
  return {
    ui,
    dispose() {
      disposed = true;
      pendingOpen = undefined;
      if (dialog.bridge.open === open) {
        dialog.bridge.open = originalOpen;
      }
      if (target[RESULT_KEY] === onResult) {
        target[RESULT_KEY] = foregroundResult;
      }
      for (const { timeout, resolve } of requests.values()) {
        timer.clear(timeout);
        resolve(undefined);
      }
      requests.clear();
    },
  };
}

/** One WebView owner. Existing Product scripts (including pending defer tags) go first. */
export function installUpdateBackground(
  target: UpdateDialogTarget = globalThis as unknown as UpdateDialogTarget,
  dialog?: UpdateDialogBoot | null,
): { dispose: () => void; port?: UpdateBackgroundPort } | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const timer: Timer = {
    set: target.setTimeout?.bind(target) ?? ((cb, delay) => setTimeout(cb, delay)),
    clear:
      target.clearTimeout?.bind(target) ??
      ((id) => clearTimeout(id as ReturnType<typeof setTimeout>)),
  };
  const ns = () => asRecord(target["Pinkie"]);
  const legacy = activeScripts(doc, LEGACY_BACKGROUND);
  const existing = ns()?.["updates"];
  const core = dialog ? attachCoreController(target, doc, dialog, timer) : null;
  const cleanup = new AbortController();
  if (existing || legacy.length) {
    if (!core) {
      return null;
    }
    let bound: unknown;
    const bindLegacy = (): void => {
      const port = asRecord(ns()?.["updates"]);
      if (port && port !== bound && typeof port["bind"] === "function") {
        bound = port;
        port["bind"](core.ui);
      }
    };
    bindLegacy();
    for (const script of legacy) {
      script.addEventListener("load", bindLegacy, { once: true, signal: cleanup.signal });
    }
    return {
      dispose() {
        cleanup.abort();
        core.dispose();
      },
    };
  }

  const pinkie = ns() ?? {};
  const sameStorage = {
    getItem: (key: string) => target.localStorage?.getItem(key) ?? null,
    setItem: (key: string, value: string) => target.localStorage?.setItem(key, value),
  };
  const background = createUpdateBackground({
    doc,
    storage: sameStorage,
    setTimer: timer.set,
    clearTimer: timer.clear,
    isMac: () => Boolean(macHandler(target)),
    owns: () =>
      ns()?.["updates"] === background.port && activeScripts(doc, LEGACY_BACKGROUND).length === 0,
    open(info: UpdateOffer) {
      if (dialog) {
        dialog.bridge.open(info);
        return;
      }
      const owner = asRecord(target["__pinkieUpdateDialog"]);
      if (typeof owner?.["open"] === "function") {
        owner["open"](info);
      }
    },
  });
  pinkie["updates"] = background.port;
  target["Pinkie"] = pinkie;
  if (core) {
    background.port.bind(core.ui);
  }
  return {
    port: background.port,
    dispose() {
      background.dispose();
      core?.dispose();
      if (pinkie["updates"] === background.port) {
        delete pinkie["updates"];
      }
    },
  };
}
