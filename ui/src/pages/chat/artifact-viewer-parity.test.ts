// Synthetic transport only: exercise the existing preview contracts, never the
// real file system, default app, gateway or renderer's external dependencies.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutputPreview } from "../../lib/output-preview/output-preview.ts";
import { createArtifactHostContext } from "./artifact-dialogs.ts";
import { createArtifactPreviewReader, type ArtifactPreview } from "./artifact-output-preview.ts";
import { createArtifactPreviewHelpers } from "./artifact-viewer.ts";
import { installArtifacts } from "./artifacts-boot.ts";

const scope = window as unknown as Window & Record<string, unknown>;
const cleanup = new Set<() => void>();

// The test exercises actual scheduled paint callbacks. Other UI suites share
// this jsdom isolate and can replace requestAnimationFrame with an inert
// shortcut stub. Use an owned deterministic frame queue for these two fixtures
// and restore both functions (including the previous descriptor) afterwards.
function installFrameQueue() {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  const frameDescriptor = Object.getOwnPropertyDescriptor(window, "requestAnimationFrame");
  const cancelDescriptor = Object.getOwnPropertyDescriptor(window, "cancelAnimationFrame");
  Object.defineProperty(window, "requestAnimationFrame", {
    configurable: true,
    writable: true,
    value: (callback: FrameRequestCallback) => {
      const id = ++nextFrame;
      frames.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(window, "cancelAnimationFrame", {
    configurable: true,
    writable: true,
    value: (id: number) => frames.delete(id),
  });
  cleanup.add(() => {
    frames.clear();
    if (frameDescriptor) {
      Object.defineProperty(window, "requestAnimationFrame", frameDescriptor);
    } else {
      Reflect.deleteProperty(window, "requestAnimationFrame");
    }
    if (cancelDescriptor) {
      Object.defineProperty(window, "cancelAnimationFrame", cancelDescriptor);
    } else {
      Reflect.deleteProperty(window, "cancelAnimationFrame");
    }
  });
  return () => {
    const pending = [...frames.values()];
    expect(pending.length).toBeGreaterThan(0);
    frames.clear();
    for (const callback of pending) {
      callback(0);
    }
  };
}
const defer = <T>() => {
  let done!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    done = resolve;
  });
  return { promise, done };
};
const item = (ext = "pdf", id = "a") => ({
  id,
  title: `合成文件 ${id}`,
  kind: "doc",
  path: `synthetic.${ext}`,
  exists: true,
  versions: [
    { v: 1, snapshot: true },
    { v: 2, snapshot: true },
  ],
});
const result = (data: string): ArtifactPreview => ({ ok: true, data, encoding: "base64" });

function setup(
  request: (method: string, params?: Record<string, unknown>) => Promise<unknown>,
  bridge: Record<string, unknown>,
) {
  scope.Pinkie = { outputPreview: bridge };
  const ctx = createArtifactHostContext({ win: scope, doc: document, request });
  const view = createArtifactPreviewHelpers(ctx);
  cleanup.add(view.dispose);
  return { ctx, view };
}

afterEach(() => {
  for (const fn of [...cleanup].toReversed()) {
    fn();
  }
  cleanup.clear();
  delete scope.Pinkie;
  delete scope.pinkieNative;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("native artifact consumer of output-preview", () => {
  it.each(["pdf", "docx", "xlsx", "pptx", "csv", "tsv", "markdown"])(
    "hands the recorded %s version to the document renderer and uses its bounded reader",
    async (ext) => {
      const render = vi.fn(async (host: HTMLElement) => {
        host.textContent = "合成预览";
      });
      const readPreview = vi.fn(
        async (
          read: (params: { v: number; offset?: number }) => Promise<ArtifactPreview>,
          id: string,
          v: number,
        ) => {
          expect(id).toBe("a");
          expect(v).toBe(1);
          const first = await read({ v });
          const second = await read({ v, offset: 3 });
          return { ...first, data: first.data + (second.data ?? "") };
        },
      );
      const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
        if (method === "pinkie.artifacts.get") {
          return { ok: true, item: item(ext) };
        }
        return result(params?.offset ? "part2" : "part1");
      });
      const { view } = setup(request, { readPreview, render });
      await view.openViewer("a", { v: 1 });
      await vi.waitFor(() => expect(render).toHaveBeenCalledOnce());
      expect(request.mock.calls.filter(([method]) => method === "pinkie.artifacts.read")).toEqual([
        ["pinkie.artifacts.read", { id: "a", v: 1 }, 30_000],
        ["pinkie.artifacts.read", { id: "a", v: 1, offset: 3 }, 30_000],
      ]);
      expect(render.mock.calls[0][0].textContent).toBe("合成预览");
      expect(render).toHaveBeenCalledWith(
        expect.any(HTMLElement),
        ext,
        expect.objectContaining({ data: "part1part2" }),
        "合成文件 a",
        expect.any(AbortSignal),
      );
    },
  );

  it("shares held reads across rapid version reselection and renders only the current choice", async () => {
    const pending = new Map<number, ReturnType<typeof defer<unknown>>>();
    const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === "pinkie.artifacts.get") {
        return { item: item("txt") };
      }
      expect(method).toBe("pinkie.artifacts.read");
      const v = Number(params?.v);
      const read = defer<unknown>();
      pending.set(v, read);
      return read.promise;
    });
    const { view } = setup(request, createOutputPreview() as unknown as Record<string, unknown>);
    await view.openViewer("a", { v: 1 });
    await vi.waitFor(() => expect(pending.has(1)).toBe(true));
    const next = document.querySelector<HTMLButtonElement>('[aria-label="下一个版本"]')!;
    const previous = document.querySelector<HTMLButtonElement>('[aria-label="上一个版本"]')!;
    const body = document.querySelector(".pinkie-art-view__body")!;
    next.click();
    await vi.waitFor(() => expect(pending.has(2)).toBe(true));
    previous.click();
    await Promise.resolve();
    expect(
      request.mock.calls.filter(([method]) => method === "pinkie.artifacts.read"),
    ).toHaveLength(2);
    pending.get(1)?.done({ ok: true, encoding: "utf8", data: "正文 v1", v: 1 });
    await vi.waitFor(() => expect(body.textContent).toBe("正文 v1"));
    pending.get(2)?.done({ ok: true, encoding: "utf8", data: "正文 v2", v: 2 });
    await Promise.resolve();
    expect(body.textContent).toBe("正文 v1");
    next.click();
    await vi.waitFor(() => expect(body.textContent).toBe("正文 v2"));
    expect(
      request.mock.calls.filter(([method]) => method === "pinkie.artifacts.read"),
    ).toHaveLength(2);
  });

  it("keeps cached versions scoped to artifact and host, refreshes latest and invalidates on reconnect", async () => {
    const request = vi.fn(async (_method: string, params?: Record<string, unknown>) => ({
      ok: true,
      data: String(params?.id),
      v: params?.v ?? 9,
    }));
    const bridge = createOutputPreview();
    const { ctx } = setup(request, bridge as unknown as Record<string, unknown>);
    const read = createArtifactPreviewReader(ctx);
    expect((await read("a", 1)).data).toBe("a");
    expect((await read("b", 1)).data).toBe("b");
    expect((await read("a", 1)).data).toBe("a");
    expect(request).toHaveBeenCalledTimes(2);
    const other = createArtifactPreviewReader(ctx);
    expect((await other("a", 1)).data).toBe("a");
    expect(request).toHaveBeenCalledTimes(3);
    await read("a");
    await read("a");
    expect(request).toHaveBeenCalledTimes(5);
    window.dispatchEvent(new Event("pinkie:gateway-reconnected"));
    expect((await read("a", 1)).data).toBe("a");
    expect(request).toHaveBeenCalledTimes(6);
  });

  it("aborts a previous render when the user changes versions and closes", async () => {
    const signals: AbortSignal[] = [];
    const render = vi.fn(
      async (
        _host: HTMLElement,
        _ext: string,
        _preview: unknown,
        _title: string,
        signal: AbortSignal,
      ) => {
        signals.push(signal);
      },
    );
    const { view } = setup(
      async (method) => (method === "pinkie.artifacts.get" ? { item: item() } : result("preview")),
      { render },
    );
    await view.openViewer("a", { v: 1 });
    await vi.waitFor(() => expect(signals.length).toBe(1));
    document.querySelector<HTMLButtonElement>('[aria-label="下一个版本"]')?.click();
    await vi.waitFor(() => expect(signals.length).toBe(2));
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    document.querySelector<HTMLButtonElement>('[aria-label="关闭预览"]')?.click();
    expect(signals[1].aborted).toBe(true);
  });

  it("an older get cannot replace the later viewer", async () => {
    const pending = defer<unknown>();
    const { view } = setup(async (method, params) => {
      if (method === "pinkie.artifacts.get") {
        return params?.id === "a" ? pending.promise : { item: item("pdf", "b") };
      }
      return result("preview");
    }, {});
    const first = view.openViewer("a");
    await view.openViewer("b");
    pending.done({ item: item() });
    await first;
    expect(document.querySelector(".pinkie-art-view")?.getAttribute("aria-label")).toBe(
      "合成文件 b 预览",
    );
  });

  it("a late get from a closed library does not reopen the preview", async () => {
    const page = document.createElement("div");
    document.body.append(page);
    const pending = defer<unknown>();
    const { view } = setup(async () => pending.promise, {});
    const first = view.openViewer("a", { libraryPage: page });
    page.remove();
    pending.done({ item: item() });
    await first;
    expect(document.querySelector(".pinkie-art-viewer")).toBeNull();
  });

  it("never offers native execution of a generated script even on preview failure", async () => {
    const { ctx, view } = setup(
      async (method) =>
        method === "pinkie.artifacts.get"
          ? { item: item("sh") }
          : { ok: false, error: "synthetic failure" },
      {},
    );
    const bridge = vi.fn(async () => ({ ok: true }));
    scope.pinkieNative = bridge;
    await view.openViewer("a");
    await vi.waitFor(() => expect(document.querySelector(".pinkie-art-fallback")).toBeTruthy());
    expect(document.querySelector(".pinkie-art-view__actions")?.textContent).not.toContain("打开");
    expect(document.querySelector(".pinkie-art-fallback")?.textContent).not.toContain(
      "用默认应用打开",
    );
    expect(bridge).not.toHaveBeenCalled();
    // Only a harmless reveal request reaches the inert synthetic shell bridge.
    await ctx.openFile("generated.sh");
    expect(bridge).toHaveBeenCalledWith(
      { type: "revealFile", path: "generated.sh" },
      expect.any(Number),
    );
  });

  it("library renders a recorded thumbnail version and protects the opener on close", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const readPreview = vi.fn(async () => result("synthetic"));
    scope.Pinkie = { outputPreview: { readPreview } };
    const handle = installArtifacts({
      request: async (method) =>
        method === "pinkie.artifacts.list"
          ? { items: [{ ...item("png"), kind: "image", version: 2, size: 120 }] }
          : { sessions: [] },
    });
    expect(handle).not.toBeNull();
    if (!handle) {
      return;
    }
    cleanup.add(handle.dispose);
    const page = handle.publicApi.open();
    await vi.waitFor(() =>
      expect(readPreview).toHaveBeenCalledWith(expect.any(Function), "a", 2, undefined),
    );
    page.querySelector<HTMLInputElement>("input")?.focus();
    handle.publicApi.close();
    expect(document.activeElement).toBe(opener);
  });
  it("uses exact latest path fallback to mount a recorded cover on an existing delivery, without duplication", async () => {
    const paintFrame = installFrameQueue();
    const previousUrl = location.href;
    const key = "agent:main:artifact-fixture";
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    cleanup.add(() => history.replaceState({}, "", previousUrl));
    const pane = document.createElement("openclaw-chat-pane");
    pane.setAttribute("active", "");
    Object.defineProperty(pane, "state", { value: { sessionKey: key, chatMessages: [] } });
    pane.innerHTML =
      '<div class="chat-thread-inner"><div class="chat-group assistant"><div class="laolao-delivery-card" data-laolao-material-path="synthetic.pdf"></div></div></div>';
    document.body.append(pane);
    const reply = pane.querySelector(".chat-group")!;
    const mountExisting = vi.fn((_reply: Element, entries: Map<string, unknown>) => {
      const cover = document.createElement("button");
      cover.className = "pinkie-cover";
      _reply.querySelector(".laolao-delivery-card")?.append(cover);
      entries.delete("a");
    });
    const findTurn = vi.fn(() => ({ reply }));
    const mountCard = vi.fn();
    scope.Pinkie = { outputPreview: { findTurn, mountExisting, mountCard } };
    const handle = installArtifacts({
      request: async (method) =>
        method === "pinkie.artifacts.list"
          ? {
              items: [
                {
                  ...item(),
                  sessionKey: key,
                  version: 2,
                  versions: [{ v: 2, ts: 100, sessionKey: key, snapshot: true }],
                },
              ],
            }
          : {},
    });
    expect(handle).not.toBeNull();
    if (!handle) {
      return;
    }
    cleanup.add(handle.dispose);
    paintFrame();
    await vi.waitFor(() => expect(mountExisting).toHaveBeenCalled());
    expect(findTurn).toHaveBeenCalled();
    expect(pane.querySelector(".pinkie-cover")).not.toBeNull();
    expect(document.querySelector(".pinkie-file-cards")).toBeNull();
    expect(mountCard).not.toHaveBeenCalled();
  });

  it("gives generated document cards a versioned in-app preview, even after original deletion", async () => {
    const paintFrame = installFrameQueue();
    const previousUrl = location.href;
    const key = "agent:main:artifact-card-fixture";
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    cleanup.add(() => history.replaceState({}, "", previousUrl));
    const pane = document.createElement("openclaw-chat-pane");
    pane.setAttribute("active", "");
    Object.defineProperty(pane, "state", { value: { sessionKey: key, chatMessages: [] } });
    pane.innerHTML =
      '<div class="chat-thread-inner"><div class="chat-group assistant"><code>synthetic.pdf</code></div></div>';
    document.body.append(pane);
    const reply = pane.querySelector(".chat-group")!;
    const mountCard = vi.fn();
    scope.Pinkie = {
      outputPreview: { isDocument: () => true, findTurn: () => ({ reply }), mountCard },
    };
    const request = vi.fn(async (method) =>
      method === "pinkie.artifacts.list"
        ? {
            items: [
              {
                ...item(),
                exists: false,
                sessionKey: key,
                version: 2,
                versions: [{ v: 2, ts: 100, sessionKey: key, snapshot: true }],
              },
            ],
          }
        : method === "pinkie.artifacts.get"
          ? { item: { ...item(), exists: false } }
          : result("preview"),
    );
    const handle = installArtifacts({ request });
    expect(handle).not.toBeNull();
    if (!handle) {
      return;
    }
    cleanup.add(handle.dispose);
    paintFrame();
    await vi.waitFor(() => expect(mountCard).toHaveBeenCalled());
    const previewButton = pane.querySelector<HTMLButtonElement>('[aria-label="预览 合成文件 a"]')!;
    expect(previewButton.disabled).toBe(false);
    previewButton.click();
    await vi.waitFor(() =>
      expect(document.querySelector(".pinkie-art-versions__label")?.getAttribute("data-v")).toBe(
        "2",
      ),
    );
    expect(request).toHaveBeenCalledWith("pinkie.artifacts.read", { id: "a", v: 2 }, 30_000);
  });
});
