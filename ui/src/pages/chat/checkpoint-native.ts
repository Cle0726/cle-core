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
import { createCheckpointController, type CheckpointRequest } from "./checkpoint-controller.ts";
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
  history: () => readonly unknown[] | null | undefined;
  running: () => boolean;
  reload: () => Promise<void>;
  fillDraft: (text: string) => void;
  changed: () => void;
  notify?: (message: string) => void;
  scope?: object;
}

export function createNativeCheckpoint(options: NativeCheckpointOptions): NativeCheckpoint {
  const scope = options.scope ?? globalThis;
  const notify = options.notify ?? ((message: string) => notifyCheckpoint(message, scope));
  let version = 0;
  // True from a click until the preview / restore flow settles with no dialog.
  let acting = false;
  // True while a click waits for an in-flight list: that list's result is not the
  // end of the flow and must not close it (the preview has not even been sent).
  let waitingForList = false;
  let openKey = "";
  let openEntryId = "";
  let signature = "";
  let loading: Promise<void> | null = null;
  let cache: {
    turns: readonly unknown[];
    history: readonly unknown[] | null | undefined;
    targets: Map<string, number>;
  } | null = null;

  const controller = createCheckpointController({
    request: options.request,
    onHistoryReload: () => options.reload(),
    onDraftFill: (text) => options.fillDraft(text),
    onChange: (snapshot) => {
      if (acting && !waitingForList && !snapshot.busy && !snapshot.preview) {
        acting = false;
        openEntryId = "";
        // Preview refused ("先停下再回退"), preview failed, or restore done.
        // List failures stay silent, as in the legacy injection.
        const text = snapshot.status || snapshot.error;
        if (text) {
          notify(text);
          // Toasted once: clear it so a later list result cannot carry it again.
          controller.dismiss();
        }
      }
      version += 1;
      options.changed();
    },
  });

  const active = (): boolean => {
    const key = options.sessionKey();
    return Boolean(key) && !isCheckpointReadonlyKey(key) && !isLegacyCheckpointInstalled(scope);
  };

  const open = (entryId: string): void => {
    const snapshot = controller.getSnapshot();
    if (!entryId || acting || snapshot.busy || snapshot.running || options.running()) {
      return;
    }
    acting = true;
    openKey = options.sessionKey();
    openEntryId = entryId;
    const key = openKey;
    // Let an in-flight list settle first; until then onChange must not end the flow.
    waitingForList = true;
    void (loading ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        waitingForList = false;
        return controller.preview(key, entryId);
      });
  };

  return {
    sync() {
      if (!active()) {
        return;
      }
      const key = options.sessionKey();
      const next = `${key}:${options.history()?.length ?? -1}:${options.running()}`;
      const snapshot = controller.getSnapshot();
      if (next === signature || acting || snapshot.busy || snapshot.preview) {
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
      if (!active()) {
        return null;
      }
      const snapshot = controller.getSnapshot();
      const turns = snapshot.key === options.sessionKey() ? snapshot.turns : [];
      const history = options.history();
      if (!cache || cache.turns !== turns || cache.history !== history) {
        cache = { turns, history, targets: checkpointTargets(turns, history) };
      }
      return {
        targets: cache.targets,
        busy: options.running() || snapshot.running,
        open,
      };
    },
    dialog() {
      const snapshot = controller.getSnapshot();
      if (!snapshot.preview || !openEntryId) {
        return null;
      }
      const key = openKey;
      const entryId = openEntryId;
      return {
        plan: snapshot.preview,
        busy: snapshot.busy,
        error: snapshot.error,
        confirm: (overwrite) => {
          void controller.confirm(key, entryId, overwrite);
        },
        cancel: () => {
          if (!controller.getSnapshot().busy) {
            controller.dismiss();
          }
        },
      };
    },
    version: () => version,
    dispose: () => controller.dispose(),
  };
}
