/** Document-owned link viewer, including sidebar and reader routes without a chat pane. */
import { createLinkViewerController, type LinkViewerController } from "./link-viewer-controller.ts";
import { sharedLinkPreview } from "./link-viewer-preview.ts";

let owner: LinkViewerController | null = null;
export function installLinkViewer(): void {
  if (owner || !globalThis.document) {
    return;
  }
  owner = createLinkViewerController({
    document: globalThis.document,
    onWorkspaceOpen(url, trigger) {
      if (trigger?.closest(".chat-thread,.pinkie-tab-menu") && /^https?:\/\//i.test(url)) {
        document.dispatchEvent(new CustomEvent("pinkie:workspace-url", { detail: url }));
      }
    },
    browserBridge: () => {
      const scope = globalThis as Record<string, unknown>;
      const webkit = scope["webkit"] as
        | {
            messageHandlers?: {
              laolaoBrowserWorkspace?: { postMessage: (message: unknown) => void };
            };
          }
        | undefined;
      const handler = webkit?.messageHandlers?.laolaoBrowserWorkspace;
      if (handler && typeof handler.postMessage === "function") {
        const send = handler.postMessage.bind(handler);
        return { postMessage: (message) => send(message) };
      }
      const pywebview = scope["pywebview"] as
        | { api?: { browser_workspace?: (payload: { action: string; url?: string }) => void } }
        | undefined;
      const doc = globalThis.document;
      const isWindows = doc?.documentElement?.dataset?.["pinkiePlatform"] === "windows";
      const api = pywebview?.api;
      if (isWindows && typeof api?.browser_workspace === "function") {
        return {
          postMessage: (message) => {
            if (message.action === "open") {
              api.browser_workspace?.({ action: "open", url: message.url || "" });
            }
          },
        };
      }
      return null;
    },
    platform: () => globalThis.document?.documentElement?.dataset?.["pinkiePlatform"] ?? "",
    baseHref: () => globalThis.location?.href ?? "",
    openExternal: (url) => {
      const scope = globalThis as Record<string, unknown>;
      const pywebview = scope["pywebview"] as
        | { api?: { open_external?: (url: string) => void } }
        | undefined;
      pywebview?.api?.open_external?.(url);
    },
    showPreview: (url, trigger) => {
      if (!globalThis.document?.documentElement?.hasAttribute("data-laolao-mode")) {
        return false;
      }
      sharedLinkPreview().open(url, trigger);
      return true;
    },
  });
}

export function openChatWebsite(url: string, trigger?: HTMLElement) {
  if (!/^https?:\/\//i.test(url)) {
    return false;
  }
  const win = globalThis as typeof globalThis & {
    webkit?: { messageHandlers?: { laolaoBrowserWorkspace?: unknown } };
    pywebview?: { api?: { browser_workspace?: unknown } };
  };
  if (
    !win.webkit?.messageHandlers?.laolaoBrowserWorkspace &&
    !(
      document.documentElement.dataset.pinkiePlatform === "windows" &&
      win.pywebview?.api?.browser_workspace
    )
  ) {
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  }
  return owner?.openUrl(url, trigger) ?? false;
}

export function hideChatWebsite() {
  const scope = globalThis as typeof globalThis & {
    pywebview?: { api?: { browser_workspace?: (payload: { action: string }) => void } };
  };
  const handler = (
    globalThis as typeof globalThis & {
      webkit?: {
        messageHandlers?: { laolaoBrowserWorkspace?: { postMessage: (message: object) => void } };
      };
    }
  ).webkit?.messageHandlers?.laolaoBrowserWorkspace;
  if (handler) {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WebKit 原生消息通道
    handler.postMessage({ action: "hide-work-tab" });
  } else {
    scope.pywebview?.api?.browser_workspace?.({ action: "close" });
  }
}

export function resetLinkViewerForTests(): void {
  owner?.dispose();
  owner = null;
}
