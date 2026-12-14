/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { createDeferred } from "../../../../src/test-utils/deferred.js";
import { installCodeEditorLoader } from "./code-editor-boot.ts";
import { createCodeEditorFeature, type MonacoApi, type WorkbenchHost } from "./code-editor.ts";

const START = "__pinkieStartWorkbenchCode";
const READY = "__pinkieWorkbenchCode";
const WB = "__pinkieWorkbench";
type Target = NonNullable<Parameters<typeof installCodeEditorLoader>[0]>;
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanups.splice(0)) {
    dispose();
  }
  vi.useRealTimers();
});

function fixture() {
  const dispose = vi.fn();
  const register = vi.fn(() => ({ dispose }));
  const languages = new Proxy(
    { CompletionItemKind: {} },
    { get: (o, k) => Reflect.get(o, k) ?? register },
  );
  const monaco = {
    languages,
    MarkerSeverity: {},
    KeyCode: {},
    KeyMod: {},
    editor: { registerEditorOpener: register },
  } as unknown as MonacoApi;
  const rpc = vi.fn(
    async (method: string): Promise<unknown> =>
      method === "pinkie.lsp.start" ? { available: false } : { formatters: {} },
  );
  const addAction = vi.fn((_action: { id: string }) => ({ dispose }));
  const wb = {
    rpc,
    extraStatus: new Map(),
    tabActions: new Map(),
    state: { root: "/demo", tabs: [] },
    absolute: (s: string) => "/demo/" + s,
    renderTabs: vi.fn(),
    shellQuote: String,
    basename: String,
    dirname: String,
    renderStatus: vi.fn(),
    toast: vi.fn(),
    refreshPage: vi.fn(),
    editor: { addAction, updateOptions: vi.fn() },
  } as unknown as WorkbenchHost;
  const target: Target = { monaco, [WB]: wb };
  return { target, monaco, wb, dispose, register, rpc, addAction };
}
it("does not load Monaco support during boot or claim an existing owner", async () => {
  const target: Target = {};
  const load = vi.fn();
  expect(installCodeEditorLoader(target, load)).toBe(true);
  expect(installCodeEditorLoader(target, load)).toBe(false);
  expect(await target[START]!()).toBe(false);
  expect(load).not.toHaveBeenCalled();
  expect(installCodeEditorLoader({ [READY]: true }, load)).toBe(false);
});
it("shares one pending import and registers one set of actions on an existing editor", async () => {
  const { target, wb, addAction, rpc } = fixture();
  const load = vi.fn(async () => {
    const mod = await import("./code-editor.ts");
    return {
      ...mod,
      createCodeEditorFeature: (deps: Parameters<typeof createCodeEditorFeature>[0]) => {
        const feature = createCodeEditorFeature(deps);
        cleanups.push(feature.dispose);
        return feature;
      },
    };
  });
  installCodeEditorLoader(target, load);
  const start = target[START]!;
  expect(load).not.toHaveBeenCalled();
  const first = start();
  expect(start()).toBe(first);
  expect(await first).toBe(true);
  expect(await start()).toBe(true);
  expect(load).toHaveBeenCalledOnce();
  expect(target[READY]).toBe(true);
  expect(addAction.mock.calls.map(([action]) => action.id)).toEqual([
    "pinkie.inlineEdit",
    "pinkie.run",
    "pinkie.aiTrigger",
  ]);
  expect([...wb.extraStatus.keys()]).toEqual(["lsp", "ai"]);
  expect(wb.tabActions.has("run")).toBe(true);
  expect(rpc.mock.calls.map(([m]) => m)).toEqual(["pinkie.ext.formatters"]);
});
it("leaves another workbench alone when the host changes during import", async () => {
  const { target, wb } = fixture();
  installCodeEditorLoader(target);
  const loading = target[START]!();
  target[WB] = fixture().wb;
  expect(await loading).toBe(false);
  expect(wb.extraStatus.size).toBe(0);
  expect(target[READY]).toBeUndefined();
});
it("cleans partially registered providers and allows fallback after mount failure", async () => {
  const { target, wb, dispose } = fixture();
  vi.mocked(wb.renderTabs).mockImplementation(() => {
    throw new Error("unsupported editor");
  });
  installCodeEditorLoader(target);
  expect(await target[START]!()).toBe(false);
  expect(target[READY]).toBeUndefined();
  expect(dispose).toHaveBeenCalled();
  expect(wb.tabActions.size).toBe(0);
  expect(wb.extraStatus.size).toBe(0);
  expect(wb.beforeSave).toBeUndefined();
});
it("replays a restored Python model after the listener is ready and wires a late editor", async () => {
  vi.useFakeTimers();
  const { wb, monaco, rpc, addAction } = fixture();
  const editor = wb.editor;
  wb.editor = undefined;
  wb.state.tabs.push({
    path: "main.py",
    model: {
      uri: "pinkie:/main.py",
      getLanguageId: () => "python",
      isDisposed: () => false,
    } as unknown as NonNullable<(typeof wb.state.tabs)[number]["model"]>,
  });
  const feature = createCodeEditorFeature({ monaco, workbench: wb });
  cleanups.push(feature.dispose);
  feature.mount();
  feature.mount();
  expect(rpc.mock.calls.filter(([method]) => method === "pinkie.lsp.start")).toHaveLength(1);
  expect(addAction).not.toHaveBeenCalled();
  wb.editor = editor;
  await vi.advanceTimersByTimeAsync(1100);
  expect(addAction).toHaveBeenCalledTimes(3);
  rpc.mockRejectedValueOnce(new Error("offline"));
  window.dispatchEvent(
    new CustomEvent("pinkie:gateway-event", {
      detail: { event: "plugin.pinkie.ai.scan", payload: { finished: true, total: 2, ok: 1 } },
    }),
  );
  await vi.advanceTimersByTimeAsync(1);
  expect(wb.toast).toHaveBeenCalledOnce();
  expect(wb.refreshPage).not.toHaveBeenCalled();
});
it("drops stale formatter responses on reload and disposal", async () => {
  const { wb, monaco, rpc, register } = fixture();
  const first = createDeferred<unknown>();
  rpc.mockReturnValueOnce(first.promise);
  const feature = createCodeEditorFeature({ monaco, workbench: wb });
  cleanups.push(feature.dispose);
  feature.mount();
  rpc.mockResolvedValueOnce({ formatters: { go: "gofmt" } });
  window.dispatchEvent(new Event("pinkie:wb-ext-changed"));
  await Promise.resolve();
  first.resolve({ formatters: { python: "old" } });
  await first.promise;
  await Promise.resolve();
  expect(wb.formatters).toEqual({ go: "gofmt" });
  const count = register.mock.calls.length;
  const pending = createDeferred<unknown>();
  rpc.mockReturnValueOnce(pending.promise);
  window.dispatchEvent(new Event("pinkie:wb-ext-changed"));
  feature.dispose();
  pending.resolve({ formatters: { python: "late" } });
  await pending.promise;
  await Promise.resolve();
  expect(register).toHaveBeenCalledTimes(count);
});

it("closes a restored document once and cancels its queued change", async () => {
  vi.useFakeTimers();
  const { wb, monaco } = fixture();
  const messages: string[] = [];
  Object.assign(monaco, { Uri: { file: (path: string) => new URL("file://" + path) } });
  const changes = vi.fn(),
    disposal = vi.fn();
  let edit = () => {};
  const model = {
    uri: "pinkie:/main.py",
    getLanguageId: () => "python",
    isDisposed: () => false,
    getValue: () => "print(1)",
    onDidChangeContent: (fn: () => void) => {
      edit = fn;
      return { dispose: changes };
    },
    onWillDispose: () => ({ dispose: disposal }),
  };
  wb.state.tabs.push({
    path: "main.py",
    model: model as unknown as NonNullable<(typeof wb.state.tabs)[number]["model"]>,
  });
  Object.assign(wb, {
    rpc: async (method: string, params: { message: { method: string; id: number } }) => {
      if (method === "pinkie.lsp.start") {
        return { available: true, id: "python-test" };
      }
      if (method === "pinkie.lsp.send") {
        messages.push(params.message.method);
        if (params.message.method === "initialize") {
          window.dispatchEvent(
            new CustomEvent("pinkie:gateway-event", {
              detail: {
                event: "plugin.pinkie.lsp.message",
                payload: {
                  id: "python-test",
                  message: { id: params.message.id, result: { capabilities: {} } },
                },
              },
            }),
          );
        }
      }
      return {};
    },
  });
  const feature = createCodeEditorFeature({ monaco, workbench: wb });
  cleanups.push(feature.dispose);
  feature.mount();
  await vi.advanceTimersByTimeAsync(1);
  const signal = (type: string) =>
    window.dispatchEvent(
      new CustomEvent("pinkie:wb-model", { detail: { type, model, absolute: "/demo/main.py" } }),
    );
  signal("open");
  await vi.advanceTimersByTimeAsync(1);
  edit();
  signal("close");
  signal("close");
  await vi.advanceTimersByTimeAsync(300);
  expect(messages).toEqual([
    "initialize",
    "initialized",
    "textDocument/didOpen",
    "textDocument/didClose",
  ]);
  expect(changes).toHaveBeenCalledTimes(1);
  expect(disposal).toHaveBeenCalledTimes(1);
});
