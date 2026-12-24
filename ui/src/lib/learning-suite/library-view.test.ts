// Learning bookshelf / reader: key behaviour (legacy parity was verified against
// laolao-learning-library.js in jsdom when this was ported).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLearningLibrary, type LearningLibraryDeps } from "./library-view.ts";

type Call = { method: string; params: any; timeout?: number };

const BOOKS: Record<string, any> = {
  art: { id: "art", title: "网页文章", type: "article", author: "张三", bytes: 0, locations: 2 },
  pdf1: { id: "pdf1", title: "力学教材", type: "pdf", bytes: 3, locations: 4 },
};

function setup(overrides: Partial<LearningLibraryDeps> = {}, fail: Record<string, string> = {}) {
  const calls: Call[] = [];
  const ticks: Array<() => void> = [];
  let stopped = 0;
  const request = async (method: string, params: any, timeout?: number) => {
    calls.push({ method, params, timeout });
    if (fail[method]) {
      throw new Error(fail[method]);
    }
    const m = method.replace("pinkie.learning.library.", "");
    const book = BOOKS[params?.id];
    switch (m) {
      case "list":
        return { books: Object.values(BOOKS) };
      case "search":
        return {
          results: [
            { id: "art", title: "网页文章", location: 2, label: "第2节", excerpt: "…Hello…" },
          ],
        };
      case "book":
        return {
          book: structuredClone(book),
          locations: Array.from({ length: book.locations }, (_, i) => ({
            location: i + 1,
            label: `第${i + 1}节`,
          })),
        };
      case "range":
        return { pages: [{ html: `<p>第${params.start}节 Hello World 你好</p>` }] };
      case "progress":
        return { book: structuredClone(book) };
      case "file":
        return { data: btoa(String.fromCharCode(1, 2, 3)) };
      case "import.begin":
        return { token: "t1", partBytes: 2 };
      case "import.finish":
        return { book: { id: "art" } };
      case "excerpt":
        return { note: { id: "n1" } };
      default:
        return {};
    }
  };
  let n = 0;
  const deps: LearningLibraryDeps = {
    document,
    window,
    request: () => request,
    studyDesk: () => undefined,
    asset: (path) => path,
    importModule: async () => ({}),
    uid: () => `u${++n}`,
    sha1: async () => new Uint8Array(20),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    interval: (fn) => {
      ticks.push(fn);
      return { stop: () => void stopped++ };
    },
    ...overrides,
  };
  const api = createLearningLibrary(deps);
  return { api, calls, ticks, stoppedCount: () => stopped };
}

const buttons = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
    (b) => b.textContent?.trim() === text,
  );
const settle = () => vi.advanceTimersByTimeAsync(600);
const methods = (calls: Call[]) =>
  calls.map((c) => c.method.replace("pinkie.learning.library.", ""));

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value() {} });
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => ({}),
  });
});
beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.dataset.laolaoMode = "learning";
  document.body.innerHTML =
    '<div class="chat-split-container"><div class="chat-thread"><p>聊天</p></div></div>' +
    '<div class="agent-chat__composer-actions"><button type="button">发送</button></div>';
});
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.laolaoMode;
  document.body.innerHTML = "";
});

describe("learning library", () => {
  it("adds the 资料 entry in learning mode and removes it outside", () => {
    const { api, ticks } = setup();
    api.start();
    expect(
      document.querySelector(".agent-chat__composer-actions")?.firstElementChild?.textContent,
    ).toBe("资料");
    document.documentElement.dataset.laolaoMode = "metre";
    ticks[0]();
    expect(document.querySelector(".pinkie-library-entry")).toBeNull();
    api.stop();
  });

  it("opens the shelf with books, search results and the delete confirmation", async () => {
    const { api, calls } = setup();
    api.start();
    buttons("资料")[0].click();
    await settle();
    expect(document.querySelector(".pinkie-library__status")?.textContent).toBe(
      "2 份资料 · 阅读进度自动保存",
    );
    expect(
      [...document.querySelectorAll(".pinkie-library__card .pinkie-library__title")].map(
        (e) => e.textContent,
      ),
    ).toEqual(["网页文章", "力学教材"]);
    const search = document.querySelector<HTMLInputElement>(
      ".pinkie-library__search",
    ) as HTMLInputElement;
    search.value = "Hello";
    search.dispatchEvent(new Event("input"));
    await settle();
    expect(calls.findLast((c) => c.method.endsWith(".search"))?.params).toMatchObject({
      query: "Hello",
      limit: 20,
    });
    expect(document.querySelector(".pinkie-library__status")?.textContent).toBe(
      "2 份标题 · 1 处原文",
    );
    document.querySelector<HTMLButtonElement>('[aria-label="删除 网页文章"]')?.click();
    expect(document.querySelector(".pinkie-library__confirm p")?.textContent).toBe(
      "删除《网页文章》？资料和阅读进度会移出书架，学习笔记仍保留。",
    );
    expect(document.activeElement?.textContent).toBe("保留");
    const escape = (repeat: boolean) =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, repeat, cancelable: true }),
      );
    escape(false);
    expect(document.querySelector(".pinkie-library__confirm")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("删除 网页文章");
    escape(true);
    expect(document.querySelector<HTMLElement>(".pinkie-library")?.hidden).toBe(false);
    escape(false);
    expect(document.querySelector<HTMLElement>(".pinkie-library")?.hidden).toBe(true);
    api.stop();
    expect(document.querySelector(".pinkie-library")).toBeNull();
  });

  it("opens an article in the split reader, highlights a quote and saves progress", async () => {
    const { api, calls } = setup();
    const events: string[] = [];
    const onEvent = (event: Event) => events.push(event.type);
    window.addEventListener("pinkie:library-location", onEvent);
    api.start();
    await api.open("art", { location: 2, quote: "hello world" });
    const reader = document.querySelector(".chat-split-container > .pinkie-reader");
    expect(reader?.querySelector(".pinkie-reader__title")?.textContent).toBe("网页文章");
    expect(reader?.querySelector(".pinkie-reader__position")?.textContent).toBe("阅读版 · 2 节");
    expect(reader?.querySelector("mark")?.textContent).toBe("Hello World");
    expect(methods(calls)).toEqual(["book", "range", "progress"]);
    expect(calls[2].params).toMatchObject({ id: "art", location: 2, zoom: 1 });
    expect(events).toEqual(["pinkie:library-location"]);
    window.removeEventListener("pinkie:library-location", onEvent);
    api.closeReader();
    expect(document.querySelector(".pinkie-reader")).toBeNull();
    expect(
      document.querySelector(".chat-split-container")?.classList.contains("pinkie-library-layout"),
    ).toBe(false);
    api.stop();
  });

  it("keeps the visible article mounted until zoom completes and saves the latest scroll", async () => {
    const { api, calls } = setup();
    api.start();
    await api.open("art", { location: 1 });
    const body = document.querySelector<HTMLElement>(".pinkie-reader__body")!;
    const previous = body.querySelector(".pinkie-reader__content")!;
    Object.defineProperties(body, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => (previous.isConnected ? 1200 : 2200) },
    });
    body.scrollTop = 420;
    document.querySelector<HTMLButtonElement>('[aria-label="放大原文"]')?.click();
    expect(previous.isConnected).toBe(true);
    expect(previous.textContent).toContain("Hello World");
    body.scrollTop = 630;
    await settle();
    expect(previous.isConnected).toBe(false);
    expect(body.scrollTop).toBe(1260);
    expect(calls.at(-1)?.params).toMatchObject({ location: 1, zoom: 1.1, scroll: 0.63 });
    await api.go(2);
    expect(body.scrollTop).toBe(0);
    api.stop();
  });

  it("rebuilds the reader and drops previous-book matches and in-flight search replies", async () => {
    const docs = ["a", "b"].map((id) => ({ id, title: id, type: "article", locations: 3 }));
    let resolveLate!: (value: unknown) => void;
    const late = new Promise((resolve) => {
      resolveLate = resolve;
    });
    const request = vi.fn(async (method: string, raw?: unknown) => {
      const params = (raw ?? {}) as Record<string, unknown>;
      const book = docs.find(({ id }) => id === params.id);
      if (method.endsWith(".book")) {
        return {
          book,
          locations: [1, 2, 3].map((location) => ({ location, label: String(location) })),
        };
      }
      if (method.endsWith(".range")) {
        return { pages: [{ html: `<p>${params.id} page ${params.start}</p>` }] };
      }
      if (method.endsWith(".progress")) {
        return { book };
      }
      if (method.endsWith(".search")) {
        return params.query === "late" ? late : { results: [{ id: params.id, location: 2 }] };
      }
      return { books: docs };
    });
    const { api } = setup({ request: () => request });
    api.start();
    try {
      await api.open("a");
      const old = document.querySelector<HTMLFormElement>(".pinkie-reader__find")!;
      const input = old.querySelector("input")!;
      input.value = "first";
      input.dispatchEvent(new Event("input"));
      old.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await settle();
      expect(buttons("下一处")[0].disabled).toBe(false);
      await api.open("b");
      expect(old.isConnected).toBe(false);
      expect(buttons("下一处")[0].disabled).toBe(true);
      expect(document.querySelector<HTMLInputElement>(".pinkie-reader__find input")?.value).toBe(
        "",
      );
      expect(api.state.location).toBe(1);
      await api.open("a");
      const pendingForm = document.querySelector<HTMLFormElement>(".pinkie-reader__find")!;
      pendingForm.querySelector("input")!.value = "late";
      pendingForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await settle();
      await api.open("b");
      await api.open("a");
      resolveLate({ results: [{ id: "a", location: 3 }] });
      await settle();
      expect(pendingForm.isConnected).toBe(false);
      expect(api.state.location).toBe(1);
      expect(buttons("下一处")[0].disabled).toBe(true);
    } finally {
      api.stop();
    }
  });

  it("renders a PDF page with the vendored pdf.js: canvas plus text layer", async () => {
    const loaded: string[] = [];
    const docs: any[] = [];
    const pdf = {
      GlobalWorkerOptions: { workerSrc: "" },
      getDocument: (options: any) => {
        docs.push(options);
        return {
          promise: Promise.resolve({
            getPage: async () => ({
              getViewport: ({ scale }: { scale: number }) => ({
                width: 600 * scale,
                height: 800 * scale,
                scale,
              }),
              render: () => ({ promise: Promise.resolve(), cancel() {} }),
              getTextContent: async () => ({}),
            }),
          }),
          destroy: async () => {},
        };
      },
      TextLayer: class {
        constructor(public options: any) {}
        async render() {
          this.options.container.append(document.createElement("span"));
        }
      },
    };
    const { api, calls } = setup({
      asset: (path) => `/base${path}`,
      importModule: async (url) => {
        loaded.push(url);
        return url.endsWith("pdf.mjs") ? pdf : {};
      },
    });
    api.start();
    await api.open("pdf1");
    expect(loaded).toEqual(["/base/laolao-vendor-pdf-compat.js", "/base/laolao-vendor-pdf.mjs"]);
    expect(pdf.GlobalWorkerOptions.workerSrc).toBe("/base/laolao-vendor-pdf-worker.mjs");
    expect([...docs[0].data]).toEqual([1, 2, 3]);
    expect(docs[0]).toMatchObject({
      isEvalSupported: false,
      cMapUrl: "/laolao-vendor-pdf-cmaps/",
      cMapPacked: true,
    });
    expect(document.querySelector(".pinkie-reader__pdf canvas")).not.toBeNull();
    expect(document.querySelector(".pinkie-reader__pdf .textLayer span")).not.toBeNull();
    expect(document.querySelector(".pinkie-reader__position")?.textContent).toBe("第 1 / 4 页");
    const body = document.querySelector<HTMLElement>(".pinkie-reader__body")!;
    const previous = body.querySelector(".pinkie-reader__content")!;
    Object.defineProperties(body, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => (previous.isConnected ? 1200 : 2200) },
    });
    body.scrollTop = 420;
    window.dispatchEvent(new Event("resize"));
    expect(previous.isConnected).toBe(true);
    body.scrollTop = 630;
    await settle();
    expect(previous.isConnected).toBe(false);
    expect(body.scrollTop).toBe(1260);
    expect(calls.at(-1)?.params).toMatchObject({ id: "pdf1", location: 1, scroll: 0.63 });
    api.stop();
  });

  it("imports a file in parts and aborts the upload when a part fails", async () => {
    const file = (bytes: number[]) =>
      ({
        name: "书.pdf",
        size: bytes.length,
        slice: (a: number, b: number) => ({
          arrayBuffer: async () => new Uint8Array(bytes.slice(a, b)).buffer,
        }),
      }) as unknown as File;
    const ok = setup();
    await ok.api.importFile(file([1, 2, 3]));
    expect(methods(ok.calls).slice(0, 4)).toEqual([
      "import.begin",
      "import.part",
      "import.part",
      "import.finish",
    ]);
    expect(ok.calls[1].params).toMatchObject({
      token: "t1",
      offset: 0,
      data: btoa(String.fromCharCode(1, 2)),
    });
    expect(ok.calls[3].timeout).toBe(180000);

    const bad = setup({}, { "pinkie.learning.library.import.part": "磁盘满了" });
    await expect(bad.api.importFile(file([1, 2, 3]))).rejects.toThrow("磁盘满了");
    expect(methods(bad.calls)).toEqual(["import.begin", "import.part", "import.abort"]);
  });

  it("saves and asks about a selection from the reader only", async () => {
    const { api, calls } = setup();
    const notes: unknown[] = [];
    const onNote = (event: Event) => notes.push((event as CustomEvent).detail);
    window.addEventListener("pinkie:library-note-saved", onNote);
    api.start();
    await api.open("art");
    const anchor = document.querySelector(".pinkie-reader__content p");
    expect(
      api.selectionSource({ anchor: document.querySelector(".chat-thread p"), text: "x" }),
    ).toBeNull();
    await api.saveSelection({ anchor, text: "Hello" });
    expect(calls.findLast((c) => c.method.endsWith(".excerpt"))?.params).toMatchObject({
      id: "art",
      title: "网页文章",
      location: 1,
      label: "第1节",
      quote: "Hello",
    });
    expect(notes).toEqual([{ id: "n1" }]);
    await api.askSelection({ anchor, text: "Hello World" });
    const sent = calls.findLast((c) => c.method === "chat.send");
    expect(sent?.timeout).toBe(30000);
    expect(sent?.params.message).toContain(
      "出处链接：#learning-book=art&location=1&quote=Hello%20World",
    );
    window.removeEventListener("pinkie:library-note-saved", onNote);
    api.stop();
  });

  it("opens #learning-book= links from the chat and leaves other links alone", async () => {
    const { api, calls } = setup();
    api.start();
    const thread = document.querySelector(".chat-thread") as HTMLElement;
    const other = document.createElement("a");
    other.href = "#elsewhere";
    thread.append(other);
    other.click();
    expect(calls).toHaveLength(0);
    const link = document.createElement("a");
    link.href = "#learning-book=art&location=2&quote=Hello";
    thread.append(link);
    link.click();
    await settle();
    expect(calls[0]).toMatchObject({
      method: "pinkie.learning.library.book",
      params: { id: "art" },
    });
    expect(document.querySelector(".pinkie-reader__position")).not.toBeNull();
    api.stop();
  });

  it("stops the tick and removes its listeners on stop", () => {
    const { api, calls, stoppedCount } = setup();
    api.start();
    api.stop();
    expect(stoppedCount()).toBe(1);
    expect(document.querySelector(".pinkie-library-entry")).toBeNull();
    const link = document.createElement("a");
    link.href = "#learning-book=art";
    document.body.append(link);
    link.click();
    expect(calls).toHaveLength(0);
  });
});
