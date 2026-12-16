/**
 * Barrel for the composer-extension modules: re-exports each module's
 * public surface, plus `createComposerExtensions`, a single factory that
 * instantiates every controller with shared injected deps and exposes one
 * explicit `mount`/`dispose` pair. Constructing the returned handle has no
 * side effects; nothing touches the DOM or adds a listener until `mount()`
 * is called.
 */

import { createComposerBangController } from "./bang.ts";
import type { BangHost, ComposerBangController } from "./bang.ts";
import { createComposerDock, mountComposerDock } from "./dock.ts";
import type { ComposerDockHandle, ComposerDockMountHandle } from "./dock.ts";
import { mountComposerHistorySync } from "./history.ts";
import type { ComposerHistorySyncHandle } from "./history.ts";
import { createLiveVoiceController } from "./live-voice.ts";
import type { LiveVoiceDeps, LiveVoiceController } from "./live-voice.ts";
import { QueueSteerController } from "./queue-steer.ts";
import type { QueueSteerControllerOptions } from "./queue-steer.ts";
import { createComposerTrayController } from "./tray.ts";
import type { TrayAdapters, TrayController } from "./tray.ts";
import { createWebGptCollab } from "./web-gpt-collab.ts";
import type { WebGptCollabDeps, WebGptCollabController } from "./web-gpt-collab.ts";

// history.ts and queue-steer.ts each declare their own `ChatPaneState`
// (different shapes for different concerns), so they're re-exported by name
// below instead of via `export *`, with the colliding type aliased per
// module. Everything else re-exports its full public surface as-is.
export type {
  ChatPaneState as HistoryChatPaneState,
  ChatPaneLike,
  ComposerHistorySyncHandle,
} from "./history.ts";
export { resolveChatPane, syncComposerHistory, mountComposerHistorySync } from "./history.ts";

export type {
  ChatQueueItemKind,
  ChatQueueItem,
  ChatPaneState as QueueChatPaneState,
  ChatPane,
  SteerReceipt,
  NativeQueueMethod,
  SteerOutcomeState,
  SteerOutcome,
  SteerOptions,
  FollowUpMode,
  QueueRecoveryBridge,
  QueueSteerControllerOptions,
  FollowUpToggleCopy,
} from "./queue-steer.ts";
export { QueueSteerController, followUpToggleCopy, queueRowLabel } from "./queue-steer.ts";

export * from "./dock.ts";
export * from "./tray.ts";
export * from "./live-voice.ts";
export * from "./shot.ts";
export * from "./bang.ts";
export * from "./web-gpt-collab.ts";
export * from "./context-compact.ts";

/** Shared deps for every controller `createComposerExtensions` wires up. */
export interface ComposerExtensionsDeps {
  liveVoice: LiveVoiceDeps;
  bangHost: BangHost;
  webGptCollab: WebGptCollabDeps;
  trayAdapters?: TrayAdapters;
  queueSteer?: QueueSteerControllerOptions;
  /** Defaults to `document`, per `mountComposerHistorySync`. */
  historyTarget?: Document | HTMLElement;
  /** Defaults to `window`, per `mountComposerDock`. */
  dockTarget?: Window;
}

/** The composed set of controllers, plus one mount/dispose pair for all of them. */
export interface ComposerExtensionsHandle {
  dock: ComposerDockHandle;
  tray: TrayController;
  liveVoice: LiveVoiceController;
  bang: ComposerBangController;
  queueSteer: QueueSteerController;
  webGptCollab: WebGptCollabController;
  /** Attaches listeners and mounts DOM-facing controllers. Safe to call once; a second call is a no-op until `dispose()`. */
  mount(): void;
  /** Tears down everything `mount()` attached. Safe to call multiple times. */
  dispose(): void;
}

/**
 * Builds every composer-extension controller with shared injected deps.
 * Construction alone has zero module-load side effects — nothing runs
 * until the returned handle's `mount()` is called.
 */
export function createComposerExtensions(deps: ComposerExtensionsDeps): ComposerExtensionsHandle {
  const dock = createComposerDock();
  const tray = createComposerTrayController(deps.trayAdapters);
  const liveVoice = createLiveVoiceController(deps.liveVoice);
  const bang = createComposerBangController(deps.bangHost);
  const queueSteer = new QueueSteerController(deps.queueSteer);
  const webGptCollab = createWebGptCollab(deps.webGptCollab);

  let historyHandle: ComposerHistorySyncHandle | null = null;
  let dockMountHandle: ComposerDockMountHandle | null = null;
  let mounted = false;

  function mount(): void {
    if (mounted) {
      return;
    }
    mounted = true;
    historyHandle = mountComposerHistorySync(deps.historyTarget);
    dockMountHandle = mountComposerDock(dock, deps.dockTarget);
    tray.mount();
    webGptCollab.mount();
  }

  function dispose(): void {
    if (!mounted) {
      return;
    }
    mounted = false;
    historyHandle?.dispose();
    historyHandle = null;
    dockMountHandle?.dispose();
    dockMountHandle = null;
    dock.dispose();
    tray.dispose();
    liveVoice.dispose();
    webGptCollab.dispose();
  }

  return { dock, tray, liveVoice, bang, queueSteer, webGptCollab, mount, dispose };
}
