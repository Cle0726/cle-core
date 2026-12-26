import {
  registerWebGptBeforeSend,
  type WebGptBeforeSendResult,
} from "./web-gpt-collab-send-hook.ts";
import { createWebGptCollabTurn, type WebGptCollabTurn } from "./web-gpt-collab-turn.ts";
import {
  createWebGptCollab,
  deliverBrowserControlResult,
  isCollabEnabled,
  resolveSessionKey,
  type CollabBrowserBridge,
  type CollabBrowserControlResult,
  type CollabEnv,
  type CollabGateway,
  type CollabScheduler,
  type CollabSidebarState,
  type WebGptCollabController,
} from "./web-gpt-collab.ts";

export interface PinkieWebGptCollabApi {
  openPanel(): Promise<void>;
  closePanel(): void;
  isEnabled(): boolean;
  sync(): void;
}

export interface WebGptCollabBootHandle {
  publicApi: Readonly<PinkieWebGptCollabApi>;
  dispose(): void;
}

export interface WebGptCollabBootOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

const LEGACY_SCRIPT = 'script[src*="/laolao-web-gpt-collab.js"]';
const POLL_MS = 700;
const COMPAT_RESULT = "__laolaoBrowserControlResult";
const COMPAT_PREPARE = "__laolaoWebGptPrepareNextTurn";
const COMPAT_ALLOW = "__laolaoWebGptAllowNextSend";
const WINDOW_TICK_EVENTS = ["popstate", "laolao:sessions-changed"] as const;

type Unsubscribe = () => void;
type BootWindow = Window & Record<string, unknown>;

interface DomWatch {
  poll?: (tick: () => void, intervalMs: number) => Unsubscribe | { stop(): void } | void;
}

interface SidebarBridge {
  gwRequest?: CollabGateway["request"];
  state?: CollabSidebarState;
  toast?: (message: string) => void;
}

interface WebkitHost {
  webkit?: { messageHandlers?: Record<string, CollabBrowserBridge | undefined> };
}

// 逆序执行并清空，后注册的先撤销。
function drain(fns: Unsubscribe[]): void {
  for (const fn of fns.splice(0).toReversed()) {
    fn();
  }
}

export function installWebGptCollab(
  options: WebGptCollabBootOptions = {},
): WebGptCollabBootHandle | null {
  const win = options.win ?? (window as unknown as BootWindow);
  const doc = options.doc ?? win.document;

  const getPinkie = (): Record<string, unknown> | undefined => {
    const pinkie = win["Pinkie"];
    return pinkie && typeof pinkie === "object" ? (pinkie as Record<string, unknown>) : undefined;
  };
  const hasLegacyScript = (): boolean => doc.querySelector(LEGACY_SCRIPT) !== null;
  const isOccupied = (): boolean =>
    getPinkie()?.["webGptCollab"] !== undefined ||
    win[COMPAT_PREPARE] !== undefined ||
    hasLegacyScript();

  // 旧脚本或其他实现已接管：完全不动 window.Pinkie。
  if (isOccupied()) {
    return null;
  }

  const sidebar = (): SidebarBridge | undefined =>
    win["__laolaoSidebar"] as SidebarBridge | undefined;
  const ls = <T>(fn: (storage: Storage) => T, fallback: T): T => {
    try {
      return fn(win.localStorage);
    } catch {
      return fallback; // SecurityError / QuotaExceededError：存储不可用
    }
  };

  const env: CollabEnv = {
    storage: {
      getItem: (key: string) => ls((s) => s.getItem(key), null),
      setItem: (key: string, value: string) => ls((s) => s.setItem(key, value), undefined),
      removeItem: (key: string) => ls((s) => s.removeItem(key), undefined),
    },
    timers: {
      setTimeout: (fn: () => void, ms: number) => win.setTimeout(fn, ms),
      clearTimeout: (id: number) => win.clearTimeout(id),
    },
    toast: {
      show(message: string): void {
        const legacy = win["__laolaoToast"];
        const show =
          typeof legacy === "function" ? (legacy as (m: string) => void) : sidebar()?.toast;
        if (typeof show === "function") {
          show(message);
        } else {
          win.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
        }
      },
    },
    domQuery: {
      querySelector: (selector: string) => doc.querySelector<HTMLElement>(selector),
    },
    dom: {
      createElement: <TagName extends keyof HTMLElementTagNameMap>(tagName: TagName) =>
        doc.createElement(tagName),
    },
    location: win.location,
    gateway(): CollabGateway | undefined {
      const request = sidebar()?.gwRequest;
      return typeof request === "function" ? { request } : undefined;
    },
    browserBridge(): CollabBrowserBridge | undefined {
      return (win as unknown as WebkitHost).webkit?.messageHandlers?.["laolaoBrowserWorkspace"];
    },
    sidebarState(): CollabSidebarState | undefined {
      return sidebar()?.state;
    },
    openExternal(url): void {
      win.open(url, "_blank", "noopener,noreferrer");
    },
    clipboardWriteText(text: string): Promise<void> {
      const clipboard = win.navigator?.clipboard;
      return clipboard?.writeText
        ? clipboard.writeText(text)
        : Promise.reject(new Error("剪贴板不可用"));
    },
  };

  let disposed = false;
  let activated = false;
  let bypassUntil = 0;
  const BYPASS_TTL_MS = 1500;
  let controller: WebGptCollabController | null = null;
  const cleanups: Unsubscribe[] = [];

  let triggerTick: (() => void) | null = null;
  const scheduler: CollabScheduler = {
    onTick(tick: () => void): Unsubscribe {
      triggerTick = tick;
      const domWatch = getPinkie()?.["domWatch"] as DomWatch | undefined;
      const stopPoll = domWatch?.poll?.(tick, POLL_MS);
      const stops: Unsubscribe[] =
        typeof stopPoll === "function"
          ? [stopPoll]
          : stopPoll && typeof stopPoll.stop === "function"
            ? [() => stopPoll.stop()]
            : [];
      for (const type of WINDOW_TICK_EVENTS) {
        win.addEventListener(type, tick);
        stops.push(() => win.removeEventListener(type, tick));
      }
      const stop = (): void => {
        if (triggerTick === tick) {
          triggerTick = null;
        }
        drain(stops);
      };
      cleanups.push(stop);
      return stop;
    },
  };

  // 激活前（等待 DOMContentLoaded 期间）调用均为安全空操作。
  const publicApi: Readonly<PinkieWebGptCollabApi> = Object.freeze({
    openPanel: async (): Promise<void> => controller?.openPanel(),
    closePanel: (): void => controller?.closePanel(),
    isEnabled: (): boolean => isCollabEnabled(env),
    sync: (): void => {
      triggerTick?.();
    },
  });

  function activate(): void {
    if (disposed || activated || isOccupied()) {
      return;
    }
    activated = true;

    const ctl: WebGptCollabController = createWebGptCollab({
      env,
      scheduler,
      composerActions: () => doc.querySelector<HTMLElement>(".agent-chat__composer-actions"),
      panelContainer: () => doc.body,
      openChatGpt: (isCurrent) => turn.openChatGpt(isCurrent),
      browserBusy: () => turn.isBrowserBusy(),
      runBrowserManagement: (operation) => turn.runBrowserManagement(operation),
    });
    const turn: WebGptCollabTurn = createWebGptCollabTurn({
      env,
      state: ctl.state,
      activity: ctl.activity,
      onSync: () => {
        triggerTick?.();
      },
    });
    controller = ctl;
    ctl.mount();

    cleanups.push(
      // 非 async：同步前缀须在 send.click() 内立即执行，旧 delegateNativeSend 才能接住按钮。
      registerWebGptBeforeSend(
        ({ sessionKey, message, hasAttachments, isCurrent }): Promise<WebGptBeforeSendResult> => {
          // Project auto and the connection panel belong to the routed
          // session. Another pane must never borrow their opt-in, workspace
          // or one-shot bypass when submitting its own message.
          if (sessionKey !== resolveSessionKey(env)) {
            return Promise.resolve("native");
          }
          if (bypassUntil > 0) {
            const active = Date.now() <= bypassUntil;
            bypassUntil = 0;
            if (active) {
              return Promise.resolve("native");
            }
          }
          if (!isCollabEnabled(env) || doc.querySelector(".laolao-deep-think-btn.is-selected")) {
            return Promise.resolve("native");
          }
          const work: Promise<WebGptBeforeSendResult> = hasAttachments
            ? (env.toast.show("网页 GPT 协作不支持附件；消息与附件仍在输入框，未调用本地模型"),
              Promise.resolve("blocked" as const))
            : turn.prepare(message, isCurrent).catch((err: unknown) => {
                env.toast.show(
                  `${err instanceof Error ? err.message : "网页 GPT 协作暂时不可用"}；消息仍在输入框，未调用本地模型`,
                );
                return "blocked" as const;
              });
          const startupHome = win["__laolaoStartupHome"] as
            | {
                delegateNativeSend?: (
                  button: HTMLButtonElement,
                  prepare: () => Promise<{ status: WebGptBeforeSendResult; notified?: boolean }>,
                ) => boolean;
              }
            | undefined;
          if (typeof startupHome?.delegateNativeSend === "function") {
            for (const btn of Array.from(
              doc.querySelectorAll<HTMLButtonElement>(".chat-send-btn"),
            )) {
              if (
                startupHome.delegateNativeSend(btn, async () => {
                  const status = await work;
                  return { status, notified: status === "blocked" || status === "cancelled" };
                })
              ) {
                break;
              }
            }
          }
          return work;
        },
      ),
    );

    // 旧全局名：laolao-deep-think.js 与 WebKit 宿主仍会读取。
    const compat: Record<string, unknown> = {
      [COMPAT_RESULT]: (result: CollabBrowserControlResult) =>
        deliverBrowserControlResult(ctl.state, env, result),
      [COMPAT_PREPARE]: (preview?: string, isCurrent?: () => boolean) =>
        turn.prepare(preview, isCurrent),
      [COMPAT_ALLOW]: (): void => {
        bypassUntil = Date.now() + BYPASS_TTL_MS;
      },
    };
    Object.assign(win, compat);
    cleanups.push(() => {
      for (const [key, fn] of Object.entries(compat)) {
        if (win[key] === fn) {
          delete win[key];
        }
      }
    });

    const onKeydown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !ctl.panel.root.hidden) {
        ctl.closePanel();
      }
    };
    doc.addEventListener("keydown", onKeydown);
    cleanups.push(() => doc.removeEventListener("keydown", onKeydown));

    const pinkie = getPinkie() ?? {};
    win["Pinkie"] = pinkie;
    pinkie["webGptCollab"] = publicApi;
  }

  const stopWaiting = (): void => {
    doc.removeEventListener("DOMContentLoaded", onReady);
    win.removeEventListener("load", onReady);
  };
  function onReady(): void {
    stopWaiting();
    activate();
  }

  if (doc.readyState === "complete") {
    activate();
  } else {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
    win.addEventListener("load", onReady, { once: true });
  }

  return {
    publicApi,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      stopWaiting();
      drain(cleanups);
      controller?.dispose();
      controller = null;
      const pinkie = getPinkie();
      if (pinkie?.["webGptCollab"] === publicApi) {
        delete pinkie["webGptCollab"];
      }
    },
  };
}
