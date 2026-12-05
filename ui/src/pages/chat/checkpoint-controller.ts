/**
 * K6-16 checkpoint runtime controller.
 *
 * Drives the "回到这一轮之前" (restore from a compaction checkpoint) flow
 * with pure state transitions. No DOM, no CSS, no window globals, no observers.
 * Gateway requests are injected by the host. The native sessions page already
 * has checkpoint list / branch / restore UI; this controller is the chat-side
 * per-turn action that super-pinkie's laolao-checkpoint.js provided.
 *
 * NOTE: `pinkie.checkpoint.*` RPCs live in super-pinkie rich-runtime, not in
 * cle-core. The host passes a request fn; errors surface as Chinese status.
 */

import {
  CHECKPOINT_BUSY,
  CHECKPOINT_LABEL,
  normalizeCheckpointPlan,
  restoreSuccessMessage,
  type CheckpointPlan,
} from "./checkpoint-helpers.ts";

export type CheckpointRequest = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

export type CheckpointRpcResult = {
  ok?: boolean;
  error?: string;
  running?: boolean;
  turn?: number;
  restored?: number;
  [key: string]: unknown;
};

export type CheckpointSnapshot = {
  key: string;
  turns: unknown[];
  running: boolean;
  loading: boolean;
  preview: ReturnType<typeof normalizeCheckpointPlan> | null;
  busy: boolean;
  status: string;
  error: string;
};

export type CheckpointSnapshotListener = (snapshot: CheckpointSnapshot) => void;

export type CheckpointControllerOptions = {
  request: CheckpointRequest;
  onChange?: CheckpointSnapshotListener;
  onHistoryReload?: (sessionKey: string) => Promise<void>;
  onDraftFill?: (text: string) => void;
};

export type CheckpointControllerApi = {
  load: (sessionKey: string) => Promise<void>;
  preview: (sessionKey: string, assistantEntryId: string) => Promise<void>;
  confirm: (
    sessionKey: string,
    assistantEntryId: string,
    overwrite: readonly string[],
  ) => Promise<void>;
  dismiss: () => void;
  getSnapshot: () => CheckpointSnapshot;
  dispose: () => void;
};

const EMPTY: CheckpointSnapshot = {
  key: "",
  turns: [],
  running: false,
  loading: false,
  preview: null,
  busy: false,
  status: "",
  error: "",
};

async function call(
  request: CheckpointRequest,
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
): Promise<CheckpointRpcResult> {
  try {
    const result = (await request(method, params, timeoutMs)) as CheckpointRpcResult;
    return result && typeof result === "object" ? result : { ok: false };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "" };
  }
}

export function createCheckpointController(
  options: CheckpointControllerOptions,
): CheckpointControllerApi {
  const request = options.request;
  const onChange = options.onChange;
  let snapshot: CheckpointSnapshot = EMPTY;
  let disposed = false;

  const emit = (): void => {
    if (!disposed) {
      onChange?.({ ...snapshot });
    }
  };

  const patch = (next: Partial<CheckpointSnapshot>): void => {
    snapshot = { ...snapshot, ...next };
    emit();
  };

  async function load(sessionKey: string): Promise<void> {
    if (disposed) {
      return;
    }
    patch({ key: sessionKey, loading: true, error: "" });
    const result = await call(request, "pinkie.checkpoint.list", { sessionKey }, 20_000);
    if (disposed || snapshot.key !== sessionKey) {
      return;
    }
    patch({
      turns: Array.isArray(result.turns) ? result.turns : [],
      running: Boolean(result.running),
      loading: false,
      preview: null,
      error: result.ok === false ? result.error || "" : "",
    });
  }

  async function preview(sessionKey: string, assistantEntryId: string): Promise<void> {
    if (disposed || snapshot.busy) {
      return;
    }
    if (snapshot.running) {
      patch({ status: CHECKPOINT_BUSY });
      return;
    }
    patch({ busy: true, status: "", error: "" });
    const result = (await call(request, "pinkie.checkpoint.preview", {
      sessionKey,
      assistantEntryId,
    })) as CheckpointRpcResult & CheckpointPlan;
    if (disposed) {
      return;
    }
    if (result.ok === false) {
      patch({ busy: false, error: result.error || "没回退成功，请稍后再试" });
      return;
    }
    if (result.running) {
      patch({ busy: false, status: CHECKPOINT_BUSY });
      return;
    }
    patch({ busy: false, preview: normalizeCheckpointPlan(result) });
  }

  async function confirm(
    sessionKey: string,
    assistantEntryId: string,
    overwrite: readonly string[],
  ): Promise<void> {
    if (disposed || snapshot.busy || !snapshot.preview) {
      return;
    }
    patch({ busy: true, status: "正在回退…", error: "" });
    const result = await call(
      request,
      "pinkie.checkpoint.restore",
      { sessionKey, assistantEntryId, overwrite: [...overwrite] },
      60_000,
    );
    if (disposed) {
      return;
    }
    if (result.ok === false) {
      patch({ busy: false, error: result.error || "没回退成功，请稍后再试" });
      return;
    }
    const plan = snapshot.preview;
    await options.onHistoryReload?.(sessionKey);
    options.onDraftFill?.(plan.text);
    patch({
      busy: false,
      preview: null,
      status: restoreSuccessMessage(
        typeof result.turn === "number" ? result.turn : plan.turn,
        Number(result.restored) || 0,
      ),
    });
    void load(sessionKey);
  }

  function dismiss(): void {
    patch({ preview: null, busy: false, status: "", error: "" });
  }

  return {
    load,
    preview,
    confirm,
    dismiss,
    getSnapshot: () => snapshot,
    dispose: () => {
      disposed = true;
    },
  };
}

export { CHECKPOINT_LABEL };
