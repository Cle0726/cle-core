/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { createDeferred } from "../../../../src/test-utils/deferred.js";
import { disposeWorkbenchCode, installCodeEditorLoader } from "./code-editor-boot.ts";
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
it("keeps real LSP, AI and Run controls on a live editor when the feature fetch returns 503", async () => {
  const { target, wb, addAction, rpc } = fixture();
  const load = vi.fn().mockRejectedValue(new TypeError("503: editor chunk unavailable"));
  installCodeEditorLoader(target, load);
  try {
    expect(await target[START]!()).toBe(true);
    expect(target[READY]).toBe(true);
    expect([...wb.extraStatus.keys()]).toEqual(["lsp", "ai"]);
    expect(wb.tabActions.has("run")).toBe(true);
    expect(typeof wb.runActive).toBe("function");
    expect(addAction.mock.calls.map(([action]) => action.id)).toEqual([
      "pinkie.inlineEdit",
      "pinkie.run",
      "pinkie.aiTrigger",
    ]);
    expect(rpc).toHaveBeenCalledWith("pinkie.ext.formatters", {}, 10000);
    expect(await target[START]!()).toBe(true);
    expect(load).toHaveBeenCalledOnce();
  } finally {
    disposeWorkbenchCode(wb, target);
  }
});

it("loads the replacement host while a retired owner's import is still pending", async () => {
  const { target, wb } = fixture();
  const first = createDeferred<typeof import("./code-editor.ts")>();
  const load = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockImplementation(() => import("./code-editor.ts"));
  installCodeEditorLoader(target, load);
  const stale = target[START]!();
  disposeWorkbenchCode(wb, target);
  const replacement = fixture();
  target[WB] = replacement.wb;
  target.monaco = replacement.monaco;
  const current = target[START]!();
  expect(current).not.toBe(stale);
  expect(await current).toBe(true);
  first.resolve(await import("./code-editor.ts"));
  expect(await stale).toBe(false);
  expect(wb.extraStatus.size).toBe(0);
  expect(replacement.wb.extraStatus.size).toBe(2);
  disposeWorkbenchCode(replacement.wb, target);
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
it("disposes native registrations and does not remount a retired host", async () => {
  const { target, wb, dispose } = fixture();
  installCodeEditorLoader(target);
  expect(await target[START]!()).toBe(true);
  disposeWorkbenchCode(wb, target);
  expect(target[READY]).toBeUndefined();
  expect(dispose).toHaveBeenCalled();
  expect(wb.extraStatus.size).toBe(0);
  expect(await target[START]!()).toBe(false);
});
it("does not finish a feature import after its host is disposed", async () => {
  const { target, wb } = fixture();
  installCodeEditorLoader(target);
  const loading = target[START]!();
  disposeWorkbenchCode(wb, target);
  expect(await loading).toBe(false);
  expect(target[READY]).toBeUndefined();
  expect(wb.extraStatus.size).toBe(0);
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

function restoredFixture() {
  vi.useFakeTimers();
  const { wb, monaco } = fixture();
  const messages: string[] = [];
  let version = 1;
  let format!: () => Promise<unknown[]>;
  Object.assign(monaco, { Range: vi.fn() });
  Object.assign(wb.editor!, { getModel: () => null });
  Object.assign(monaco.languages, {
    registerDocumentFormattingEditProvider: (
      lang: string,
      provider: {
        provideDocumentFormattingEdits: (model: unknown, options: object) => Promise<unknown[]>;
      },
    ) => {
      if (lang === "python") {
        format = () =>
          provider.provideDocumentFormattingEdits(model, { tabSize: 2, insertSpaces: true });
      }
      return { dispose: vi.fn() };
    },
  });
  Object.assign(monaco, { Uri: { file: (path: string) => new URL("file://" + path) } });
  const changes = vi.fn(),
    disposal = vi.fn();
  let destroy = () => {};
  Object.assign(monaco.editor, { setModelMarkers: vi.fn() });
  let edit = () => {};
  const model = {
    uri: "pinkie:/main.py",
    getLanguageId: () => "python",
    getVersionId: () => version,
    isDisposed: () => false,
    getValue: () => "print(1)",
    onDidChangeContent: (fn: () => void) => {
      edit = fn;
      return { dispose: changes };
    },
    onWillDispose: (fn: () => void) => {
      destroy = fn;
      return { dispose: disposal };
    },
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
        if (["initialize", "textDocument/formatting"].includes(params.message.method)) {
          const result =
            params.message.method === "initialize"
              ? { capabilities: { documentFormattingProvider: true } }
              : [
                  {
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
                    newText: "updated",
                  },
                ];
          window.dispatchEvent(
            new CustomEvent("pinkie:gateway-event", {
              detail: {
                event: "plugin.pinkie.lsp.message",
                payload: {
                  id: "python-test",
                  message: { id: params.message.id, result },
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
  const signal = (type: string) =>
    window.dispatchEvent(
      new CustomEvent("pinkie:wb-model", { detail: { type, model, absolute: "/demo/main.py" } }),
    );
  return {
    messages,
    changes,
    disposal,
    signal,
    format,
    edit: () => {
      version++;
      edit();
    },
    destroy: () => destroy(),
  };
}
it("discards LSP formatting edits for a previous model revision", async () => {
  const f = restoredFixture();
  await vi.advanceTimersByTimeAsync(1);
  const edits = f.format();
  f.edit();
  expect(await edits).toEqual([]);
  expect(await f.format()).toMatchObject([{ text: "updated" }]);
});
it("flushes a debounced change before save exactly once", async () => {
  const { edit, signal, messages } = restoredFixture();
  await vi.advanceTimersByTimeAsync(1);
  edit();
  edit();
  signal("save");
  await vi.advanceTimersByTimeAsync(300);
  expect(messages.slice(3)).toEqual(["textDocument/didChange", "textDocument/didSave"]);
});
it("closes an implicitly disposed model even without an explicit close event", async () => {
  const { edit, destroy, signal, messages } = restoredFixture();
  await vi.advanceTimersByTimeAsync(1);
  edit();
  destroy();
  expect(messages.slice(3)).toEqual(["textDocument/didClose"]);
  signal("close");
  await vi.advanceTimersByTimeAsync(300);
  expect(messages.slice(3)).toEqual(["textDocument/didClose"]);
});
it("cancels an open closed during language server initialization", async () => {
  const { signal, messages } = restoredFixture();
  signal("close");
  await vi.advanceTimersByTimeAsync(300);
  expect(messages).toEqual(["initialize", "initialized"]);
});
it("closes a restored document once and cancels its queued change", async () => {
  const { edit, signal, messages, changes, disposal } = restoredFixture();
  await vi.advanceTimersByTimeAsync(1);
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

function inlineFixture(path = "demo.js") {
  vi.useFakeTimers();
  const { wb, monaco, rpc } = fixture();
  const pending = createDeferred<unknown>();
  let version = 1;
  const model = {
    uri: { path: path.startsWith("/") ? path : "/" + path },
    getLanguageId: () => "javascript",
    getValueInRange: () => "old",
    getLineCount: () => 1,
    getVersionId: () => version,
    isDisposed: () => false,
  };
  const change = () => ++version;
  const clear = vi.fn();
  const trigger = vi.fn();
  const executeEdits = vi.fn(() => {
    change();
    return true;
  });
  let widget!: HTMLElement;
  let undo: (() => void) | undefined;
  wb.toast = (_message, action) => {
    undo = action?.run;
  };
  Object.assign(monaco, { Range: vi.fn() });
  const editor = Object.assign(wb.editor!, {
    getRawOptions: () => ({ readOnly: false }),
    onDidChangeModel: () => ({ dispose: vi.fn() }),
    getModel: () => model,
    getSelection: () => ({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 4 }),
    addContentWidget: (item: { getDomNode: () => HTMLElement }) => {
      widget = item.getDomNode();
    },
    removeContentWidget: vi.fn(),
    createDecorationsCollection: () => ({ clear }),
    pushUndoStop: vi.fn(),
    focus: vi.fn(),
    executeEdits,
    trigger,
  });
  const feature = createCodeEditorFeature({ monaco, workbench: wb });
  cleanups.push(feature.dispose);
  feature.mount();
  wb.state.active = path;
  const tab = { path: wb.state.active, model: editor.getModel()!, readOnly: false };
  wb.state.tabs.push(tab);
  rpc.mockReturnValueOnce(pending.promise);
  wb.inlineEdit!();
  const input = widget.querySelector("input")!;
  input.value = "rewrite";
  widget.querySelector("button")!.click();
  expect(rpc).toHaveBeenCalledWith(
    "pinkie.ai.edit",
    expect.objectContaining({ code: "old", path }),
    70000,
  );
  const finish = async () => {
    pending.resolve({ text: "new" });
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    wb,
    editor,
    tab,
    change,
    clear,
    executeEdits,
    trigger,
    finish,
    dispose: feature.dispose,
    undo: () => undo?.(),
    input,
  };
}
it.each(["tab", "version", "root", "readonly", "replacement", "dispose", "escape"])(
  "drops a stale inline edit after %s",
  async (reason) => {
    const f = inlineFixture();
    switch (reason) {
      case "tab":
        Object.assign(f.editor, { getModel: () => null });
        break;
      case "version":
        f.change();
        break;
      case "root":
        f.wb.state.root = "/other";
        break;
      case "readonly":
        f.tab.readOnly = true;
        break;
      case "replacement":
        f.wb.inlineEdit!();
        break;
      case "dispose":
        f.dispose();
        break;
      case "escape":
        f.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        break;
    }
    await f.finish();
    expect(f.executeEdits).not.toHaveBeenCalled();
    expect(f.clear).toHaveBeenCalledOnce();
    expect(f.editor.removeContentWidget).toHaveBeenCalledOnce();
  },
);
it("applies one inline edit and allows immediate undo", async () => {
  const f = inlineFixture();
  await f.finish();
  expect(f.executeEdits).toHaveBeenCalledOnce();
  f.undo();
  expect(f.trigger).toHaveBeenCalledWith("pinkie", "undo", {});
});
it("does not undo a subsequent user edit", async () => {
  const f = inlineFixture();
  await f.finish();
  f.change();
  f.undo();
  expect(f.trigger).not.toHaveBeenCalled();
});
it("does not offer undo when Monaco rejects the edit", async () => {
  const f = inlineFixture();
  f.executeEdits.mockReturnValue(false);
  await f.finish();
  f.undo();
  expect(f.trigger).not.toHaveBeenCalled();
});

async function formatterFixture() {
  const { monaco, wb, rpc } = fixture();
  type Provider = { provideDocumentFormattingEdits: (model: unknown) => Promise<unknown[]> };
  let provider!: Provider;
  Object.assign(monaco.languages, {
    registerDocumentFormattingEditProvider: (_lang: string, p: Provider) => {
      provider = p;
      return { dispose: vi.fn() };
    },
  });
  rpc.mockResolvedValueOnce({ formatters: { javascript: "formatter" } });
  localStorage.removeItem("pinkie.wb.formatOnSave");
  const feature = createCodeEditorFeature({ monaco, workbench: wb });
  cleanups.push(() => {
    feature.dispose();
    localStorage.removeItem("pinkie.wb.formatOnSave");
  });
  feature.mount();
  await Promise.resolve();
  wb.toggleFormatOnSave!();
  let version = 1;
  const apply = vi.fn();
  const model = {
    uri: { path: "/file.js" },
    getLanguageId: () => "javascript",
    getVersionId: () => version,
    isDisposed: () => false,
    getValue: () => "original",
    getFullModelRange: () => ({}),
    pushEditOperations: apply,
  };
  const tab = {
    path: "file.js",
    readOnly: false,
    model: model as unknown as NonNullable<(typeof wb.state.tabs)[number]["model"]>,
  };
  wb.state.tabs.push(tab);
  Object.assign(wb.editor!, {
    getModel: () => model,
    saveViewState: () => null,
    getRawOptions: () => ({ readOnly: false }),
  });
  const response = createDeferred<unknown>();
  rpc.mockReturnValueOnce(response.promise);
  return {
    wb,
    tab,
    apply,
    rpc,
    get provider() {
      return provider;
    },
    response,
    dispose: feature.dispose,
    edit: () => ++version,
  };
}

it.each(["edit", "replace", "close", "readonly", "root", "dispose", "disabled", "invalid"])(
  "does not apply stale formatting on save after %s",
  async (reason) => {
    const f = await formatterFixture();
    const saved = f.wb.beforeSave!(f.tab);
    switch (reason) {
      case "edit":
        f.edit();
        break;
      case "replace":
        f.tab.model = { ...f.tab.model };
        break;
      case "close":
        f.wb.state.tabs.length = 0;
        break;
      case "readonly":
        f.tab.readOnly = true;
        break;
      case "root":
        f.wb.state.root = "/other";
        break;
      case "dispose":
        f.dispose();
        break;
      case "disabled":
        f.wb.toggleFormatOnSave!();
        break;
    }
    f.response.resolve(reason === "invalid" ? {} : { text: "stale" });
    await saved;
    expect(f.apply).not.toHaveBeenCalled();
  },
);
it("formats a still-current document on save", async () => {
  const f = await formatterFixture();
  const saved = f.wb.beforeSave!(f.tab);
  f.response.resolve({ text: "new" });
  await saved;
  expect(f.apply).toHaveBeenCalledWith([], [{ range: {}, text: "new" }], expect.any(Function));
});
it("drops stale manual formatting after a concurrent edit", async () => {
  const f = await formatterFixture();
  const edits = f.provider.provideDocumentFormattingEdits(f.tab.model);
  f.edit();
  f.response.resolve({ text: "stale" });
  expect(await edits).toEqual([]);
});
it("re-registers the formatter when an extension replaces it for the same language", async () => {
  const f = await formatterFixture();
  const original = f.provider;
  const edits = original.provideDocumentFormattingEdits(f.tab.model);
  f.rpc.mockResolvedValueOnce({ formatters: { javascript: "replacement" } });
  window.dispatchEvent(new Event("pinkie:wb-ext-changed"));
  await Promise.resolve();
  expect(f.provider).not.toBe(original);
  f.response.resolve({ text: "stale" });
  expect(await edits).toEqual([]);
  f.rpc.mockResolvedValueOnce({ text: "updated" });
  expect(await f.provider.provideDocumentFormattingEdits(f.tab.model)).toEqual([
    { range: {}, text: "updated" },
  ]);
});

function serverFixture(
  languages: string[] = ["python"],
  setup?: (monaco: MonacoApi, wb: WorkbenchHost) => void,
) {
  vi.useFakeTimers();
  const { monaco, wb, rpc } = fixture();
  Object.assign(monaco, { Uri: { file: (s: string) => new URL("file://" + s) } });
  const start = createDeferred<unknown>(),
    stop = createDeferred<unknown>();
  const sent: Array<{
    id?: number;
    method: string;
    params: { textDocument?: { languageId: string } };
  }> = [];
  const event = (payload: object) =>
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { event: "plugin.pinkie.lsp.message", payload: { id: "srv", ...payload } },
      }),
    );
  const starts: string[] = [],
    stops: string[] = [];
  Object.assign(wb, {
    rpc: async (
      method: string,
      p: { language: string; id: string; message: (typeof sent)[number] },
    ) => {
      if (method === "pinkie.lsp.start") {
        starts.push(p.language);
        return start.promise;
      }
      if (method === "pinkie.lsp.stop") {
        stops.push(p.id);
        return stop.promise;
      }
      if (method === "pinkie.lsp.send") {
        sent.push(p.message);
        if (p.message.method === "initialize") {
          event({ message: { id: p.message.id, result: { capabilities: {} } } });
        }
      }
      return rpc(method);
    },
  });
  for (const lang of languages) {
    const path = "file." + lang;
    wb.state.tabs.push({
      path,
      model: {
        uri: "pinkie:/" + path,
        getLanguageId: () => lang,
        isDisposed: () => false,
        getValue: () => "",
        onDidChangeContent: () => ({ dispose: vi.fn() }),
        onWillDispose: () => ({ dispose: vi.fn() }),
      } as unknown as NonNullable<(typeof wb.state.tabs)[number]["model"]>,
    });
  }
  setup?.(monaco, wb);
  const feature = createCodeEditorFeature({ monaco, workbench: wb });
  cleanups.push(feature.dispose);
  feature.mount();
  const ready = async () => {
    start.resolve({ available: true, id: "srv" });
    await vi.advanceTimersByTimeAsync(1);
  };
  const button = () => wb.extraStatus.get("lsp")!(wb.state.tabs[0])!;
  return { wb, starts, stops, sent, event, stop, ready, button, dispose: feature.dispose };
}
it("retires a late server without initializing after disposal", async () => {
  const f = serverFixture();
  f.dispose();
  await f.ready();
  expect(f.sent).toEqual([]);
  expect(f.stops).toEqual(["srv"]);
});
it("settles pending requests immediately when a server exits", async () => {
  const f = serverFixture();
  await f.ready();
  const client = [...f.wb.lspClients!.values()][0];
  const rejected = vi.fn();
  void client.request("textDocument/hover", {}).catch(rejected);
  f.event({ exited: true });
  await vi.advanceTimersByTimeAsync(1);
  expect(rejected).toHaveBeenCalledOnce();
  expect(f.wb.lspClients!.size).toBe(0);
});
it("does not restart in another workspace after stop resolves", async () => {
  const f = serverFixture();
  await f.ready();
  f.button().click();
  f.wb.state.root = "/another";
  f.stop.resolve({});
  await vi.advanceTimersByTimeAsync(1);
  expect(f.starts).toEqual(["python"]);
});
it("coalesces repeated restart clicks and ignores a retired button", async () => {
  const f = serverFixture();
  await f.ready();
  const button = f.button();
  button.click();
  button.click();
  f.stop.resolve({});
  await vi.advanceTimersByTimeAsync(1);
  button.click();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.stops).toEqual(["srv"]);
  expect(f.starts).toHaveLength(2);
});
it("shares one clangd initialization without losing document language ids", async () => {
  const f = serverFixture(["c", "cpp", "objective-c"]);
  await f.ready();
  expect(f.starts).toHaveLength(1);
  expect(f.sent.filter((m) => m.method === "initialize")).toHaveLength(1);
  expect(
    f.sent
      .filter((m) => m.method === "textDocument/didOpen")
      .map((m) => m.params.textDocument?.languageId),
  ).toEqual(["c", "cpp", "objective-c"]);
});
it("uses the gateway shell key and the protocol shellscript document id", async () => {
  const f = serverFixture(["shell"]);
  await f.ready();
  expect(f.starts).toEqual(["shell"]);
  expect(
    f.sent.find((m) => m.method === "textDocument/didOpen")?.params.textDocument?.languageId,
  ).toBe("shellscript");
});

const editRange = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
const change = { range: editRange, newText: "z" };
const firstUri = "file:///demo/file.c",
  secondUri = "file:///demo/file.cpp";
async function workspaceFixture() {
  const writes = [vi.fn(), vi.fn()];
  let rename!: () => Promise<unknown>, actions!: () => Promise<unknown>;
  const versions = [7, 8];
  const f = serverFixture(["c", "cpp"], (monaco, wb) => {
    Object.assign(monaco.Uri, {
      parse: (uri: string) => ({ fsPath: new URL(uri).pathname }),
      from: ({ path }: { path: string }) => "pinkie:" + path,
    });
    Object.assign(monaco, { Range: vi.fn() });
    Object.assign(monaco.editor, {
      getModel: (uri: string) => wb.state.tabs.find((t) => t.model?.uri.toString() === uri)?.model,
    });
    Object.assign(wb.editor!, { getModel: () => null });
    wb.state.tabs.forEach((tab, i) =>
      Object.assign(tab.model!, {
        pushEditOperations: writes[i],
        getVersionId: () => versions[i],
        getLineCount: () => 1,
        getLineMaxColumn: () => 4,
      }),
    );
    Object.assign(monaco.languages, {
      registerRenameProvider: (
        lang: string,
        p: { provideRenameEdits: (...args: unknown[]) => Promise<unknown> },
      ) => {
        if (lang === "c") {
          rename = () =>
            p.provideRenameEdits(wb.state.tabs[0].model, { lineNumber: 1, column: 1 }, "z");
        }
        return { dispose: vi.fn() };
      },
      registerCodeActionProvider: (
        lang: string,
        p: { provideCodeActions: (...args: unknown[]) => Promise<unknown> },
      ) => {
        if (lang === "c") {
          actions = () =>
            p.provideCodeActions(
              wb.state.tabs[0].model,
              { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2 },
              { markers: [] },
            );
        }
        return { dispose: vi.fn() };
      },
    });
  });
  await f.ready();
  const client = [...f.wb.lspClients!.values()][0];
  client.caps.codeActionProvider = true;
  const apply = (edit: unknown) => {
    f.event({ message: { method: "workspace/applyEdit", id: 98, params: { edit } } });
    return f.sent.at(-1);
  };
  return {
    ...f,
    writes,
    apply,
    versions,
    rename,
    actions,
    respond: (result: unknown) => f.event({ message: { id: f.sent.at(-1)?.id, result } }),
  };
}
it.each(["missing", "readOnly", "version", "resource", "root", "range"])(
  "rejects the whole workspace edit for %s",
  async (reason) => {
    const f = await workspaceFixture();
    if (reason === "readOnly") {
      f.wb.state.tabs[1].readOnly = true;
    }
    if (reason === "root") {
      f.wb.state.root = "/elsewhere";
    }
    const other =
      reason === "resource"
        ? { kind: "delete", uri: secondUri }
        : {
            textDocument: {
              uri: reason === "missing" ? "file:///demo/closed.c" : secondUri,
              version: reason === "version" ? 9 : 1,
            },
            edits:
              reason === "range"
                ? [{ ...change, range: { start: editRange.start, end: { line: 9, character: 0 } } }]
                : [change],
          };
    const reply = f.apply({
      documentChanges: [{ textDocument: { uri: firstUri, version: 1 }, edits: [change] }, other],
    });
    expect(f.writes[0]).not.toHaveBeenCalled();
    expect(f.writes[1]).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ id: 98, result: { applied: false } });
  },
);
it("applies a valid cross-file edit and acknowledges it", async () => {
  const f = await workspaceFixture();
  expect(f.apply({ changes: { [firstUri]: [change], [secondUri]: [change] } })).toMatchObject({
    id: 98,
    result: { applied: true },
  });
  for (const write of f.writes) {
    expect(write).toHaveBeenCalledOnce();
  }
});
it("rejects rename after another target was edited", async () => {
  const f = await workspaceFixture();
  const pending = f.rename();
  f.versions[1]++;
  f.respond({ changes: { [firstUri]: [change], [secondUri]: [change] } });
  expect(await pending).toBeNull();
});
it("pins rename to Monaco model versions rather than LSP versions", async () => {
  const f = await workspaceFixture();
  const pending = f.rename();
  f.respond({
    documentChanges: [{ textDocument: { uri: secondUri, version: 1 }, edits: [change] }],
  });
  expect(await pending).toMatchObject({ edits: [{ versionId: 8 }] });
});
it("keeps only complete writable code actions", async () => {
  const f = await workspaceFixture();
  const pending = f.actions();
  f.respond([
    {
      title: "bad",
      edit: { changes: { [firstUri]: [change], "file:///demo/closed.c": [change] } },
    },
    { title: "ok", edit: { changes: { [firstUri]: [change] } } },
  ]);
  expect(await pending).toMatchObject({
    actions: [{ title: "ok", edit: { edits: [{ versionId: 7 }] } }],
  });
});
it("rejects overlapping edits before writing any target", async () => {
  const f = await workspaceFixture();
  expect(
    f.apply({ changes: { [firstUri]: [change], [secondUri]: [change, change] } }),
  ).toMatchObject({ result: { applied: false } });
  for (const write of f.writes) {
    expect(write).not.toHaveBeenCalled();
  }
});
it("does not repeat a delivered change when save follows the debounce", async () => {
  const f = restoredFixture();
  await vi.advanceTimersByTimeAsync(1);
  f.edit();
  await vi.advanceTimersByTimeAsync(200);
  f.signal("save");
  expect(f.messages.slice(3)).toEqual(["textDocument/didChange", "textDocument/didSave"]);
});

async function locationFixture() {
  const markers = vi.fn(),
    openFile = vi.fn();
  let definition!: () => Promise<unknown>, open!: (path: string) => boolean;
  const path = "/demo/100% done.c";
  const f = serverFixture(["c"], (monaco, wb) => {
    const tab = wb.state.tabs[0];
    tab.path = path;
    Object.assign(wb, { absolute: (p: string) => p, openFile });
    Object.assign(tab.model!, {
      uri: { scheme: "pinkie", path, toString: () => "pinkie:" + path },
      getVersionId: () => 1,
    });
    Object.assign(monaco.Uri, {
      file: (value: string) => new URL("file://" + value.replaceAll("%", "%25")),
      parse: (uri: string) => ({ fsPath: decodeURIComponent(new URL(uri).pathname) }),
      from: (resource: { path: string }) => "pinkie:" + resource.path,
    });
    Object.assign(monaco, { Range: vi.fn() });
    Object.assign(monaco.editor, {
      setModelMarkers: markers,
      getModel: (uri: string) => (uri === tab.model!.uri.toString() ? tab.model : null),
      registerEditorOpener: (p: {
        openCodeEditor: (source: unknown, resource: unknown) => boolean;
      }) => {
        open = (value) => p.openCodeEditor(null, { scheme: "pinkie", path: value });
        return { dispose: vi.fn() };
      },
    });
    Object.assign(monaco.languages, {
      registerDefinitionProvider: (
        lang: string,
        p: { provideDefinition: (...args: unknown[]) => Promise<unknown> },
      ) => {
        if (lang === "c") {
          definition = () => p.provideDefinition(tab.model, { lineNumber: 1, column: 1 });
        }
        return { dispose: vi.fn() };
      },
    });
  });
  await f.ready();
  const uri = "file:///demo/100%25%20done.c";
  const diagnose = (version: number) =>
    f.event({
      message: {
        method: "textDocument/publishDiagnostics",
        params: { uri, version, diagnostics: [{ range: editRange, message: "unknown name" }] },
      },
    });
  return { ...f, markers, open, openFile, path, uri, definition, diagnose };
}
it("routes current diagnostics to an absolute tab and ignores stale versions", async () => {
  const f = await locationFixture();
  f.diagnose(1);
  expect(f.markers).toHaveBeenCalledWith(f.wb.state.tabs[0].model, "lsp", [
    expect.objectContaining({ message: "unknown name" }),
  ]);
  f.diagnose(0);
  expect(f.markers).toHaveBeenCalledOnce();
});
it("uses the existing absolute model for a definition", async () => {
  const f = await locationFixture();
  const pending = f.definition();
  f.event({ message: { id: f.sent.at(-1)?.id, result: { uri: f.uri, range: editRange } } });
  expect(await pending).toMatchObject([{ uri: f.wb.state.tabs[0].model!.uri }]);
});
it("opens literal percent characters without decoding Monaco paths again", async () => {
  const f = await locationFixture();
  expect(f.open(f.path)).toBe(true);
  expect(f.openFile).toHaveBeenCalledWith(f.path, expect.objectContaining({ pinned: true }));
});

it("preserves literal percent escapes in the inline edit file name", async () => {
  const f = inlineFixture("/demo/notes%20draft.js");
  await f.finish();
  expect(f.executeEdits).toHaveBeenCalledOnce();
});
it("preserves percent characters when requesting format on save", async () => {
  const f = await formatterFixture();
  f.tab.path = "/demo/100% done.js";
  Object.assign(f.tab.model.uri, { path: f.tab.path });
  const saved = f.wb.beforeSave!(f.tab);
  f.response.resolve({ text: "clean" });
  await saved;
  expect(f.rpc).toHaveBeenCalledWith(
    "pinkie.fs.format",
    expect.objectContaining({ path: f.tab.path }),
    25000,
  );
});

function completionFixture() {
  vi.useFakeTimers();
  const { monaco, wb, rpc } = fixture();
  let version = 1;
  let active = true;
  let changed = () => {};
  const model = {
    uri: { scheme: "pinkie", path: "/demo.js" },
    getVersionId: () => version,
    getLanguageId: () => "javascript",
    isDisposed: () => false,
    getLineContent: () => "abc",
    getFullModelRange: () => ({ endLineNumber: 1 }),
    getValueInRange: () => "abc",
  };
  Object.assign(monaco, { Range: vi.fn() });
  Object.assign(wb.editor!, {
    getModel: () => (active ? model : null),
    onDidChangeModel: (fn: () => void) => {
      changed = fn;
      return { dispose: vi.fn() };
    },
    getRawOptions: () => ({ readOnly: false }),
  });
  let complete!: (kind: number) => Promise<unknown>;
  let toggle!: () => void;
  const token = { isCancellationRequested: false };
  Object.assign(monaco.languages, {
    registerInlineCompletionsProvider: (
      _lang: string,
      p: { provideInlineCompletions: (...args: unknown[]) => Promise<unknown> },
    ) => {
      complete = (kind) =>
        p.provideInlineCompletions(
          model,
          { lineNumber: 1, column: 4 },
          { triggerKind: kind },
          token,
        );
      return { dispose: vi.fn() };
    },
  });
  Object.assign(wb, {
    showMenu: (items: { run: () => void }[]) => {
      toggle = items[0].run;
    },
  });
  const feature = createCodeEditorFeature({ monaco, workbench: wb });
  cleanups.push(() => {
    feature.dispose();
    localStorage.removeItem("pinkie.wb.aiComplete");
  });
  feature.mount();
  wb.state.active = "demo.js";
  const tab = {
    path: "demo.js",
    model: model as unknown as NonNullable<(typeof wb.state.tabs)[number]["model"]>,
    readOnly: false,
  };
  wb.state.tabs.push(tab);
  const status = () => wb.extraStatus.get("ai")!()!;
  status().click();
  const pending = createDeferred<unknown>();
  rpc.mockReturnValueOnce(pending.promise);
  return {
    wb,
    tab,
    rpc,
    token,
    status,
    complete,
    toggle,
    pending,
    dispose: feature.dispose,
    edit: () => ++version,
    revisit: () => {
      active = false;
      changed();
      active = true;
      changed();
    },
    leave: () => {
      active = false;
    },
    requests: () => rpc.mock.calls.filter(([m]) => m === "pinkie.ai.complete"),
  };
}
it.each(["disable", "cancel", "switch", "readonly", "dispose", "edit"])(
  "does not send buffered code after %s during debounce",
  async (reason) => {
    const f = completionFixture();
    const result = f.complete(0);
    switch (reason) {
      case "disable":
        f.toggle();
        break;
      case "cancel":
        f.token.isCancellationRequested = true;
        break;
      case "switch":
        f.wb.state.key = "other";
        break;
      case "readonly":
        f.tab.readOnly = true;
        break;
      case "dispose":
        f.dispose();
        break;
      case "edit":
        f.edit();
        break;
    }
    await vi.advanceTimersByTimeAsync(750);
    f.pending.resolve({ text: "old" });
    expect(await result).toEqual({ items: [] });
    expect(f.requests()).toHaveLength(0);
  },
);
it.each(["switch", "edit", "disable", "dispose", "cancel"])(
  "drops late inline completions after %s",
  async (reason) => {
    const f = completionFixture();
    const result = f.complete(1);
    expect(f.requests()).toHaveLength(1);
    switch (reason) {
      case "switch":
        f.leave();
        break;
      case "edit":
        f.edit();
        break;
      case "disable":
        f.toggle();
        f.toggle();
        break;
      case "dispose":
        f.dispose();
        break;
      case "cancel":
        f.token.isCancellationRequested = true;
        break;
    }
    f.pending.resolve({ text: "stale", model: "old" });
    expect(await result).toEqual({ items: [] });
    if (reason !== "dispose") {
      expect(f.status().title).not.toContain("old");
    }
  },
);
it("keeps only the newest suggestion and status even if an older request finishes last", async () => {
  const f = completionFixture();
  const first = f.complete(1);
  f.rpc.mockResolvedValueOnce({ text: "fresh", model: "current" });
  const second = f.complete(0);
  await vi.advanceTimersByTimeAsync(750);
  f.pending.resolve({ text: "stale", model: "old" });
  expect(await first).toEqual({ items: [] });
  expect(await second).toMatchObject({ items: [{ insertText: "fresh" }] });
  expect(f.status().title).toContain("current");
});
it("invalidates suggestions even after returning to the original tab", async () => {
  const f = completionFixture();
  const pending = f.complete(1);
  f.revisit();
  f.pending.resolve({ text: "stale" });
  expect(await pending).toEqual({ items: [] });
});
it("does not queue a request when the file starts read-only", async () => {
  const f = completionFixture();
  f.tab.readOnly = true;
  const pending = f.complete(0);
  f.tab.readOnly = false;
  await vi.advanceTimersByTimeAsync(750);
  f.pending.resolve({ text: "stale" });
  expect(await pending).toEqual({ items: [] });
  expect(f.requests()).toHaveLength(0);
});
