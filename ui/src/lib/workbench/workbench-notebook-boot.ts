/**
 * K6 workbench-notebook boot: native replacement for super-pinkie
 * `ui/injections/laolao-workbench-notebook.js` (+ `.css`) — the .ipynb view the
 * workbench opens for notebooks.
 *
 * Wires the typed `NotebookWorkbench` to the real document / window and publishes
 * the injection's shape `{ open, render, call, ENDPOINT }` on
 * `window.__pinkieNotebook` (mirrored on `window.Pinkie.workbenchNotebook`):
 * - the gateway is read lazily from `window.__pinkieWorkbench.rpc` on every call
 *   (never written), so a workbench that boots later still works and a missing
 *   one reports「工作台还没准备好」like the injection;
 * - one shared view controller, like the injection's module-level state.
 *
 * Styles live in `styles/workbench-notebook.css` (imported from styles.css).
 *
 * Inert when a legacy injection already owns `window.__pinkieNotebook`. When this
 * boot runs first the slot is a non-configurable accessor whose setter ignores
 * writes, so the injection's late `window.__pinkieNotebook = …` is a no-op.
 */
import {
  NotebookWorkbench,
  type NbLoadPayload,
  type NotebookGateway,
  type NotebookView,
} from "./notebook.ts";

export type NotebookRpcResult = Record<string, unknown>;

export interface PinkieNotebookApi {
  readonly open: (host: HTMLElement, path: string) => Promise<NotebookView>;
  readonly render: (host: HTMLElement, payload: NbLoadPayload) => NotebookView;
  readonly call: (action: string, body: unknown, timeoutMs?: number) => Promise<NotebookRpcResult>;
  readonly ENDPOINT: () => string;
}

type NotebookTarget = Record<string, unknown> & {
  document?: Document;
};

const NOTEBOOK_KEY = "__pinkieNotebook";
const WORKBENCH_KEY = "__pinkieWorkbench";
const PINKIE_SLOT = "workbenchNotebook";
const NOT_READY = "工作台还没准备好";
const DEFAULT_TIMEOUT_MS = 300_000;

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return value;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Installs the notebook view. Returns its API, or null (no document / legacy owns it). */
export function installWorkbenchNotebook(
  target: NotebookTarget = globalThis as unknown as NotebookTarget,
): PinkieNotebookApi | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  if (Object.hasOwn(target, NOTEBOOK_KEY)) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  if (pinkieIn && Object.hasOwn(pinkieIn, PINKIE_SLOT)) {
    return null;
  }

  const gateway: NotebookGateway = {
    rpc(method, body, timeoutMs) {
      const workbench = asObject(target[WORKBENCH_KEY]);
      const rpc = workbench?.rpc;
      return typeof rpc === "function"
        ? Promise.resolve(
            rpc.call(workbench, method, body, timeoutMs) as Promise<NotebookRpcResult | undefined>,
          )
        : Promise.reject(new Error(NOT_READY));
    },
  };

  // Each view owns its path, editable cells and in-flight cell indices.
  const createNotebook = () =>
    new NotebookWorkbench({
      gateway,
      dom: { createElement: (tag) => doc.createElement(tag) },
    });

  // Same envelope rules as the view's own calls: no payload or `ok: false` rejects.
  const call = async (
    action: string,
    body: unknown,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<NotebookRpcResult> => {
    const payload = await gateway.rpc(`pinkie.nb.${action}`, body, timeoutMs);
    if (!payload) {
      throw new Error("内核没有返回结果");
    }
    if (payload.ok === false) {
      throw new Error(
        typeof payload.error === "string" && payload.error ? payload.error : "内核执行失败",
      );
    }
    return payload;
  };

  const api: PinkieNotebookApi = Object.freeze({
    open: (host: HTMLElement, path: string) => createNotebook().open(host, path),
    render: (host: HTMLElement, payload: NbLoadPayload) => createNotebook().render(host, payload),
    call,
    ENDPOINT: () => "gateway-rpc",
  });

  Object.defineProperty(target, NOTEBOOK_KEY, {
    get: () => api,
    set: () => undefined,
    enumerable: true,
    configurable: false,
  });
  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie[PINKIE_SLOT] = api;
  return api;
}
