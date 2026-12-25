/**
 * K6: native wiring of super-pinkie `ui/injections/laolao-checkpoint.js`
 * (「回到这一轮之前」).
 *
 * The pure pieces were already migrated (`checkpoint-helpers.ts`,
 * `checkpoint-controller.ts`) but nothing mounted them. This host owns one
 * controller per chat pane and gives the view layer exactly what the legacy
 * injection painted:
 *
 * - `sync()` per render: reloads `pinkie.checkpoint.list` when the session,
 *   history length or run state changes (the legacy cache signature).
 * - `view()`: entryId -> turn for the last assistant entry of every turn,
 *   plus the disabled state (pane run active or backend reports running).
 * - `dialog()`: the confirm box while a preview is open.
 *
 * Stand-down: while the legacy injection is on the page (`Pinkie.checkpoint`)
 * or the session is a subagent / persona session, `view()` returns null.
 * No observers, no new globals: toasts reuse `__laolaoToast` when present.
 */
import {
  createCheckpointController,
  type CheckpointControllerApi,
  type CheckpointRequest,
} from "./checkpoint-controller.ts";
import {
  checkpointTargets,
  isCheckpointReadonlyKey,
  type NormalizedCheckpointPlan,
} from "./checkpoint-helpers.ts";

type Scope = Record<string, unknown>;

/** True while the legacy `laolao-checkpoint.js` injection is installed. */
export function isLegacyCheckpointInstalled(scope: object = globalThis): boolean {
  const ns = (scope as Scope)["Pinkie"];
  if (typeof ns !== "object" || ns === null) {
    return false;
  }
  const legacy = (ns as Scope)["checkpoint"];
  return (
    typeof legacy === "object" &&
    legacy !== null &&
    typeof (legacy as Scope)["refresh"] === "function"
  );
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** Same toast route as the legacy injection (`__laolaoToast`, else `.pinkie-ckpt-toast`). */
export function notifyCheckpoint(message: string, scope: object = globalThis): void {
  const toast = (scope as Scope)["__laolaoToast"];
  if (typeof toast === "function") {
    (toast as (message: string) => void)(message);
    return;
  }
  const doc = (scope as { document?: Document }).document;
  if (!doc?.body) {
    return;
  }
  let node = doc.querySelector<HTMLElement>(".pinkie-ckpt-toast");
  if (!node) {
    node = doc.createElement("div");
    node.className = "pinkie-ckpt-toast";
    node.setAttribute("role", "status");
    doc.body.append(node);
  }
  const shown = node;
  shown.textContent = message;
  shown.dataset.show = "1";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    delete shown.dataset.show;
  }, 2600);
}

/** What a message group needs to draw its per-turn button. */
export interface CheckpointButtonView {
  /** entryId -> turn, one entry per turn (the last assistant entry). */
  targets: ReadonlyMap<string, number>;
  /** Pane run active or backend reports a run: button is aria-disabled. */
  busy: boolean;
  open: (entryId: string) => void;
}

/** What the confirm box needs while a preview is open. */
export interface CheckpointDialogView {
  plan: NormalizedCheckpointPlan;
  busy: boolean;
  error: string;
  confirm: (overwrite: readonly string[]) => void;
  cancel: () => void;
}

export interface NativeCheckpoint {
  sync: () => void;
  view: () => CheckpointButtonView | null;
  dialog: () => CheckpointDialogView | null;
  version: () => number;
  dispose: () => void;
}

export interface NativeCheckpointOptions {
  request: CheckpointRequest;
  sessionKey: () => string;
  sessionId?: () => string | null | undefined;
  connectionGeneration?: () => number;
  connected?: () => boolean;
  /** Do not start an action against the previous history while startup is still loading. */
  historyReady?: () => boolean;
  history: () => readonly unknown[] | null | undefined;
  running: () => boolean;
  reload: (limit: 200) => Promise<void>;
  fillDraft: (text: string, isCurrent: () => boolean) => void;
  changed: () => void;
  notify?: (message: string) => void;
  scope?: object;
}

export function createNativeCheckpoint(options: NativeCheckpointOptions): NativeCheckpoint {
  const scope = options.scope ?? globalThis;
  const notify = options.notify ?? ((message: string) => notifyCheckpoint(message, scope));
  const historyReady = () => options.historyReady?.() !== false;
  let version = 0;
  let disposed = false;
  let key = options.sessionKey();
  let sessionId = options.sessionId?.()?.trim() ?? "";
  let generation = options.connectionGeneration?.();
  let opened: { entryId: string } | null = null;
  let waitingForList = false;
  let signature = "";
  let loading: Promise<void> | null = null;
  let cache: {
    turns: readonly unknown[];
    history: readonly unknown[] | null | undefined;
    targets: Map<string, number>;
  } | null = null;

  function ensureOwner(): void {
    if (disposed) {
      return;
    }
    const nextKey = options.sessionKey();
    const nextId = options.sessionId?.()?.trim() ?? "";
    const nextGeneration = options.connectionGeneration?.();
    const moved = nextKey !== key;
    // A transient omitted ID is not evidence of a different transcript.
    const replaced = Boolean(sessionId && nextId && sessionId !== nextId);
    sessionId = moved ? nextId : nextId || sessionId;
    if (!moved && !replaced && nextGeneration === generation) {
      return;
    }
    controller.dispose();
    key = nextKey;
    generation = nextGeneration;
    opened = null;
    waitingForList = false;
    signature = "";
    loading = null;
    cache = null;
    controller = bindController();
    version += 1;
  }

  const active = () =>
    !disposed &&
    options.connected?.() !== false &&
    Boolean(key) &&
    !isCheckpointReadonlyKey(key) &&
    !isLegacyCheckpointInstalled(scope);

  const isCurrent = (owner: CheckpointControllerApi) => {
    ensureOwner();
    return owner === controller && active();
  };

  function bindController(): CheckpointControllerApi {
    const owner = createCheckpointController({
      request: options.request,
      onHistoryReload: async () => {
        if (isCurrent(owner)) {
          await options.reload(200);
        }
      },
      onDraftFill: (text) => {
        if (isCurrent(owner)) {
          options.fillDraft(text, () => isCurrent(owner));
        }
      },
      onChange: (snapshot) => {
        if (!isCurrent(owner)) {
          return;
        }
        if (opened && !waitingForList && !snapshot.busy && !snapshot.preview) {
          opened = null;
          // Preview refused / failed, or restore completed. List failures stay silent.
          const text = snapshot.status || snapshot.error;
          if (text) {
            notify(text);
          }
        }
        version += 1;
        options.changed();
      },
    });
    return owner;
  }
  let controller = bindController();

  const open = (owner: CheckpointControllerApi, entryId: string): void => {
    if (!isCurrent(owner) || !historyReady() || !entryId || opened || options.running()) {
      return;
    }
    const snapshot = owner.getSnapshot();
    if (snapshot.busy || snapshot.running) {
      return;
    }
    const flow = { entryId };
    opened = flow;
    waitingForList = Boolean(loading);
    const sessionKey = key;
    // Hold a concrete owner and flow while the in-flight list settles.
    void (loading ?? Promise.resolve()).then(() => {
      if (!isCurrent(owner) || opened !== flow) {
        return;
      }
      if (historyReady()) {
        waitingForList = false;
        return owner.preview(sessionKey, entryId);
      }
      waitingForList = false;
      opened = null;
    });
  };

  return {
    sync() {
      ensureOwner();
      if (!active() || !historyReady()) {
        return;
      }
      const next = `${key}:${options.history()?.length ?? -1}:${options.running()}`;
      const snapshot = controller.getSnapshot();
      if (next === signature || opened || snapshot.busy || snapshot.preview) {
        return;
      }
      signature = next;
      const pending = controller.load(key).finally(() => {
        if (loading === pending) {
          loading = null;
        }
      });
      loading = pending;
    },
    view() {
      ensureOwner();
      if (!active() || !historyReady()) {
        return null;
      }
      const owner = controller;
      const snapshot = owner.getSnapshot();
      const turns = snapshot.key === key ? snapshot.turns : [];
      const history = options.history();
      if (!cache || cache.turns !== turns || cache.history !== history) {
        cache = { turns, history, targets: checkpointTargets(turns, history) };
      }
      return {
        targets: cache.targets,
        busy: options.running() || snapshot.running,
        open: (entryId) => open(owner, entryId),
      };
    },
    dialog() {
      ensureOwner();
      const owner = controller;
      const flow = opened;
      const snapshot = owner.getSnapshot();
      if (!active() || !snapshot.preview || !flow) {
        return null;
      }
      const canAct = () => isCurrent(owner) && opened === flow;
      return {
        plan: snapshot.preview,
        busy: snapshot.busy,
        error: snapshot.error,
        confirm: (overwrite) => {
          if (canAct() && historyReady()) {
            void owner.confirm(key, flow.entryId, overwrite);
          }
        },
        cancel: () => {
          if (canAct() && !owner.getSnapshot().busy) {
            owner.dismiss();
          }
        },
      };
    },
    version: () => version,
    dispose: () => {
      disposed = true;
      controller.dispose();
    },
  };
}
