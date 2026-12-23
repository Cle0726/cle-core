/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MonacoApi } from "./code-editor.ts";
import { loadWorkbenchMonaco } from "./monaco-loader.ts";

type Target = NonNullable<Parameters<typeof loadWorkbenchMonaco>[0]>;
const monaco = { editor: {}, languages: {} } as MonacoApi;

afterEach(() => {
  document.head
    .querySelectorAll('script[src*="laolao-vendor-monaco"]')
    .forEach((node) => node.remove());
  vi.restoreAllMocks();
});

function fixture() {
  const Worker = vi.fn(function () {}) as unknown as typeof window.Worker;
  const target: Target = { document, Worker };
  const config = vi.fn();
  const amd = Object.assign(
    vi.fn((_modules: string[], done: () => void) => {
      target.monaco = monaco;
      done();
    }),
    { config },
  );
  const urls: string[] = [];
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
    append(...nodes);
    for (const node of nodes) {
      if (!(node instanceof HTMLScriptElement)) {
        continue;
      }
      urls.push(node.src);
      if (node.src.endsWith("vs/loader.js")) {
        target.require = amd;
        target.define = { amd: {} };
      }
      queueMicrotask(() => node.dispatchEvent(new Event("load")));
    }
  });
  return { target, Worker, amd, config, urls };
}

describe("local Monaco AMD loader", () => {
  it("loads once on demand, scopes AMD, and uses local workers for every supported language", async () => {
    const { target, Worker, amd, config, urls } = fixture();
    expect(urls).toEqual([]);
    const first = loadWorkbenchMonaco(target);
    expect(loadWorkbenchMonaco(target)).toBe(first);
    expect(await first).toBe(monaco);
    const base = new URL("./laolao-vendor-monaco/", document.baseURI);
    expect(urls).toEqual([
      new URL("vs/nls/lang/zh-cn.js", base).href,
      new URL("vs/loader.js", base).href,
    ]);
    expect(config).toHaveBeenCalledWith({ paths: { vs: new URL("vs", base).href } });
    expect(amd).toHaveBeenCalledOnce();
    expect(amd.mock.calls[0]?.[0]).toEqual(["vs/editor/editor.main"]);
    expect(target.define?.amd).toBeUndefined();
    const script = document.createElement("script");
    script.src = new URL("vs/editor/editor.main.js", base).href;
    Object.defineProperty(document, "currentScript", { configurable: true, get: () => script });
    try {
      expect(target.define?.amd).toEqual({});
      script.src = new URL("unrelated-vendor.js", document.baseURI).href;
      expect(target.define?.amd).toBeUndefined();
    } finally {
      Reflect.deleteProperty(document, "currentScript");
    }
    for (const label of ["json", "scss", "razor", "javascript", "other"]) {
      target.MonacoEnvironment?.getWorker("", label);
    }
    expect(
      vi.mocked(Worker).mock.calls.map(([url]) => new URL(String(url)).searchParams.get("w")),
    ).toEqual([
      "json.worker-Csf_TLih.js",
      "css.worker-BpD9FCKP.js",
      "html.worker-CLuInTTy.js",
      "ts.worker-g3pjEjl4.js",
      "editor.worker-_vAIFJDs.js",
    ]);
    expect(await loadWorkbenchMonaco(target)).toBe(monaco);
    expect(urls).toHaveLength(2);
  });

  it.each(["before load", "during editor.main"])(
    "replaces a broken worker factory installed %s when loading its own editor",
    async (timing) => {
      const { target, Worker, amd } = fixture();
      const broken = { getWorker: vi.fn() };
      if (timing === "before load") {
        target.MonacoEnvironment = broken;
      } else {
        amd.mockImplementationOnce((_modules, done) => {
          target.MonacoEnvironment = broken;
          target.monaco = monaco;
          done();
        });
      }
      expect(await loadWorkbenchMonaco(target)).toBe(monaco);
      expect(target.MonacoEnvironment).not.toBe(broken);
      target.MonacoEnvironment?.getWorker("", "json");
      target.MonacoEnvironment?.getWorker("", "editor");
      const base = new URL("./laolao-vendor-monaco/", document.baseURI);
      expect(vi.mocked(Worker).mock.calls.map(([url]) => String(url))).toEqual([
        new URL("worker-boot.js?w=json.worker-Csf_TLih.js", base).href,
        new URL("worker-boot.js?w=editor.worker-_vAIFJDs.js", base).href,
      ]);
      expect(broken.getWorker).not.toHaveBeenCalled();
    },
  );

  it("reuses a legacy owner without reconfiguring AMD or workers", async () => {
    const { target, urls, config } = fixture();
    const env = { getWorker: vi.fn() };
    const existing = { ...target, monaco, MonacoEnvironment: env };
    expect(await loadWorkbenchMonaco(existing)).toBe(monaco);
    expect(existing.MonacoEnvironment).toBe(env);
    expect(urls).toEqual([]);
    expect(config).not.toHaveBeenCalled();
  });

  it("honors a same-origin asset resolver and rejects external paths before loading", async () => {
    const { target, urls } = fixture();
    target["__pinkieAsset"] = (path) => "/packed/" + path.replace(/^\.\//, "");
    expect(await loadWorkbenchMonaco(target)).toBe(monaco);
    expect(urls[0]).toBe(
      new URL("/packed/laolao-vendor-monaco/vs/nls/lang/zh-cn.js", document.baseURI).href,
    );
    const external = {
      ...target,
      monaco: undefined,
      __pinkieAsset: () => "https://external.invalid/monaco/",
    };
    await expect(loadWorkbenchMonaco(external)).rejects.toThrow("本地");
    expect(urls).toHaveLength(2);
  });

  it("allows a retry when the local AMD script fails, without requiring the language pack", async () => {
    const { target, amd } = fixture();
    let attempts = 0;
    vi.mocked(document.head.append).mockImplementation((...nodes) => {
      for (const node of nodes) {
        if (!(node instanceof HTMLScriptElement)) {
          continue;
        }
        if (node.src.endsWith("zh-cn.js") || attempts++ === 0) {
          queueMicrotask(() => node.dispatchEvent(new Event("error")));
        } else {
          target.require = amd;
          queueMicrotask(() => node.dispatchEvent(new Event("load")));
        }
      }
      // Nodes are deliberately not connected while simulating a missing file.
    });
    await expect(loadWorkbenchMonaco(target)).rejects.toThrow("加载失败");
    expect(target.monaco).toBeUndefined();
    expect(await loadWorkbenchMonaco(target)).toBe(monaco);
  });
});
