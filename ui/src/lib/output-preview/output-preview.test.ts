// @vitest-environment jsdom
import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { install } from "../../boot/714-output-preview.ts";
import {
  createOutputPreview,
  installOutputPreview,
  type OutputPreviewApi,
  type PreviewResult,
  type PreviewVersion,
} from "./output-preview.ts";

const hostWindow = window as Window & { Pinkie?: { outputPreview?: OutputPreviewApi } };
function box() {
  const element = document.createElement("div");
  document.body.append(element);
  return element;
}
function storedZip(entries: Record<string, string>) {
  const local: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const [name, source] of Object.entries(entries)) {
    const filename = Buffer.from(name),
      bytes = Buffer.from(source);
    // Only stored ZIP parts are needed to exercise the native bounded parser.
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(filename.length, 26);
    local.push(header, filename, bytes);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt32LE(bytes.length, 20);
    directory.writeUInt32LE(bytes.length, 24);
    directory.writeUInt16LE(filename.length, 28);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, filename);
    offset += header.length + filename.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(
    central.reduce((sum, chunk) => sum + chunk.length, 0),
    12,
  );
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]).toString("base64");
}
const text = (data: string, v: PreviewVersion = 1): PreviewResult => ({
  ok: true,
  encoding: "utf8",
  mime: "text/plain",
  data,
  v,
  size: data.length,
});
const item = { id: "fake-id", path: "synthetic/report.md", title: "报告", kind: "document" };
const rect = () => ({
  width: 300,
  height: 160,
  top: 30,
  bottom: 190,
  x: 0,
  y: 30,
  left: 0,
  right: 300,
  toJSON: () => ({}),
});

// jsdom's shared isolate:false window may have an RAF mock installed by a
// different test file. Drive the injected window port explicitly, so these
// controller tests assert scheduling without relying on global frame timers.
// The accompanying browser tests still exercise real Chromium RAF.
function frameFixture() {
  const frames: FrameRequestCallback[] = [];
  const win = Object.assign(new EventTarget(), {
    document,
    innerHeight: 768,
    requestAnimationFrame(callback: FrameRequestCallback) {
      frames.push(callback);
      return frames.length;
    },
  }) as unknown as NonNullable<Parameters<typeof createOutputPreview>[0]>;
  const api = createOutputPreview(win);
  return {
    api,
    flushFrame() {
      expect(frames.length).toBeGreaterThan(0);
      for (const callback of frames.splice(0)) {
        callback(0);
      }
    },
  };
}

beforeEach(() => {
  delete hostWindow.Pinkie;
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  delete hostWindow.Pinkie;
});

describe("native output preview contract", () => {
  it("installs all ten existing API methods from the actual boot slot, yields to a legacy owner", () => {
    install();
    const api = hostWindow.Pinkie?.outputPreview;
    expect(Object.keys(api || {}).toSorted()).toEqual([
      "bindTitle",
      "canOpen",
      "findTurn",
      "fromNative",
      "isDocument",
      "mountCard",
      "mountExisting",
      "offerDefault",
      "readPreview",
      "render",
    ]);
    expect(installOutputPreview()).toBeNull();
    expect(hostWindow.Pinkie?.outputPreview).toBe(api);
  });
  it("recognizes read-only documents but never offers executable scripts or external titles to the shell", () => {
    const api = createOutputPreview();
    expect(api.isDocument("report.XLSX")).toBe(true);
    expect(api.isDocument("file.sh")).toBe(true);
    expect(api.canOpen("file.sh")).toBe(false);
    expect(api.canOpen("report.pdf")).toBe(true);
    const element = box(),
      open = vi.fn();
    api.offerDefault(element, { path: "file.sh", name: "file.sh" }, open);
    expect(element.children).toHaveLength(0);
    api.offerDefault(element, { path: "report.pdf", name: "report.pdf" }, open);
    element.querySelector("button")?.click();
    expect(open).toHaveBeenCalledTimes(1);
    const title = box();
    api.bindTitle(title, { kind: "external", path: "page.html", name: "link" }, open);
    expect(title.hasAttribute("tabindex")).toBe(false);
    api.bindTitle(title, { path: "report.pdf", name: "报告" }, open);
    title.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    expect(open).toHaveBeenCalledTimes(2);
  });
  it("renders text without altering large IDs or evaluating code; fromNative only accepts data bytes", async () => {
    const api = createOutputPreview(),
      host = box();
    const source = '{"id":999999999999999999999,"id":2}\n<script>throw 1</script>';
    await api.render(host, "json", text(source), "json");
    expect(host.querySelector("pre")?.textContent).toBe(source);
    expect(host.querySelector("script")).toBeNull();
    await api.fromNative(
      host,
      { path: "file.txt", name: "文件" },
      "data:text/plain;base64," + Buffer.from("字节").toString("base64"),
    );
    expect(host.querySelector("pre")?.textContent).toBe("字节");
    expect(() =>
      api.fromNative(host, { path: "file.txt", name: "文件" }, "https://remote.invalid/a"),
    ).toThrow("预览数据不完整");
  });
  it("renders Markdown but leaves external trackers, unsafe SVG and script content inert", async () => {
    const host = box(),
      api = createOutputPreview();
    await api.render(
      host,
      "md",
      text(
        "# 标题\n\n![remote](https://example.invalid/track)\n![svg](data:image/svg+xml;base64,PHN2Zz4=)\n![png](data:image/png;base64,AA==)\n<script>alert(1)</script>\n[read](https://example.invalid/visit)",
      ),
      "报告",
    );
    expect(host.querySelector("h1")?.textContent).toBe("标题");
    expect([...host.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "data:image/png;base64,AA==",
    ]);
    expect(host.textContent).toContain("remote");
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");
  });
  it("handles quoted CSV cells and keyboard-native next/previous page controls", async () => {
    const host = box(),
      api = createOutputPreview();
    await api.render(
      host,
      "csv",
      text('"x,y","a""b"\n' + Array.from({ length: 59 }, (_, i) => `${i},=${i}`).join("\n")),
      "表格",
    );
    expect([...host.querySelectorAll("tr:nth-child(2) td")].map((el) => el.textContent)).toEqual([
      "x,y",
      'a"b',
    ]);
    expect(host.textContent).toContain("1–50 / 60 行");
    const buttons = host.querySelectorAll("button");
    buttons[1].click();
    expect(host.textContent).toContain("51–60 / 60 行");
    buttons[0].click();
    expect(host.textContent).toContain("1–50 / 60 行");
  });
  it("renders DOCX heading/table and rejects XML entity declarations or malformed ZIP", async () => {
    const host = box(),
      api = createOutputPreview();
    const word =
      '<w:document xmlns:w="urn:word"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>';
    await api.render(
      host,
      "docx",
      { encoding: "base64", data: storedZip({ "word/document.xml": word }) },
      "Word",
    );
    expect(host.querySelector("h1")?.textContent).toBe("标题");
    expect(host.querySelector("td")?.textContent).toBe("表格");
    await expect(
      api.render(
        host,
        "docx",
        {
          encoding: "base64",
          data: storedZip({
            "word/document.xml":
              '<!DOCTYPE doc [<!ENTITY ext SYSTEM "https://example.invalid/secret">]>' + word,
          }),
        },
        "Word",
      ),
    ).rejects.toThrow();
    await expect(
      api.render(host, "docx", { encoding: "base64", data: "AA==" }, "Word"),
    ).rejects.toThrow();
  });
  it("uses XLSX declared visible sheet order and reads formula text without evaluating it", async () => {
    const api = createOutputPreview(),
      host = box();
    const zip = storedZip({
      "xl/workbook.xml":
        '<workbook xmlns:r="urn:r"><sheets><sheet name="可见表" r:id="b"/><sheet name="隐藏表" r:id="a" state="hidden"/><sheet name="其次" r:id="c"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels":
        '<Relationships><Relationship Id="a" Target="worksheets/a.xml"/><Relationship Id="b" Target="worksheets/b.xml"/><Relationship Id="c" Target="worksheets/c.xml"/></Relationships>',
      "xl/worksheets/a.xml": "<worksheet/>",
      "xl/worksheets/b.xml":
        '<worksheet><row r="9"><c r="A9" t="inlineStr"><is><t>文字</t></is></c><c r="B9"><f>1+2</f></c></row></worksheet>',
      "xl/worksheets/c.xml": '<worksheet><row r="1"><c r="A1"><v>5</v></c></row></worksheet>',
    });
    await api.render(host, "xlsx", { encoding: "base64", data: zip }, "表");
    expect([...host.querySelectorAll("option")].map((e) => e.textContent)).toEqual([
      "可见表",
      "其次",
    ]);
    expect(host.querySelector("td")?.textContent).toBe("文字");
    expect(host.textContent).toContain("=1+2");
    const select = host.querySelector("select")!;
    select.selectedIndex = 1;
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(host.querySelector("td")?.textContent).toBe("5"));
  });
  it("renders PPTX pages by declared relationship order and keeps slide text readable", async () => {
    const api = createOutputPreview(),
      host = box();
    const zip = storedZip({
      "ppt/presentation.xml":
        '<presentation xmlns:r="urn:r"><sldIdLst><sldId r:id="second"/><sldId r:id="first"/></sldIdLst></presentation>',
      "ppt/_rels/presentation.xml.rels":
        '<Relationships><Relationship Id="first" Target="slides/slide1.xml"/><Relationship Id="second" Target="slides/slide2.xml"/></Relationships>',
      "ppt/slides/slide1.xml": "<slide><p><t>一页</t></p></slide>",
      "ppt/slides/slide2.xml": "<slide><p><t>二页</t></p></slide>",
    });
    await api.render(host, "pptx", { encoding: "base64", data: zip }, "演示");
    expect(host.querySelector("h2")?.textContent).toBe("二页");
    host.querySelectorAll("button")[1].click();
    await vi.waitFor(() => expect(host.querySelector("h2")?.textContent).toBe("一页"));
  });
  it("uses only shipped PDF modules, bounds canvas render, supports pages and disposes on abort", async () => {
    const host = box(),
      pages = vi.fn(async () => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 100 * scale,
          height: 200 * scale,
        }),
        render: () => ({ promise: Promise.resolve() }),
        cleanup: vi.fn(),
      }));
    const destroy = vi.fn(async () => {}),
      settings = { workerSrc: "" },
      getDocument = vi.fn(() => ({
        promise: Promise.resolve({ numPages: 2, getPage: pages }),
        destroy,
      }));
    const importer = vi.fn(async (asset: string) =>
      asset.endsWith(".mjs") ? { GlobalWorkerOptions: settings, getDocument } : {},
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      {} as CanvasRenderingContext2D,
    );
    const controller = new AbortController(),
      api = createOutputPreview(window, importer);
    await api.render(host, "pdf", { encoding: "base64", data: "AA==" }, "PDF", controller.signal);
    expect(importer.mock.calls.map(([asset]) => asset)).toEqual([
      "/laolao-vendor-pdf-compat.js",
      "/laolao-vendor-pdf.mjs",
    ]);
    expect(settings.workerSrc).toBe("/laolao-vendor-pdf-worker.mjs");
    expect(getDocument).toHaveBeenCalledWith(
      expect.objectContaining({ isEvalSupported: false, maxImageSize: 24000000 }),
    );
    expect(host.querySelector("canvas")?.getAttribute("aria-label")).toBe("PDF 第 1 页");
    host.querySelectorAll("button")[1].click();
    await vi.waitFor(() =>
      expect(host.querySelector("canvas")?.getAttribute("aria-label")).toBe("PDF 第 2 页"),
    );
    controller.abort();
    expect(destroy).toHaveBeenCalledTimes(1);
  });
  it("assembles bounded versioned chunks, rejects stale/repeated offsets and never reads when already aborted", async () => {
    const api = createOutputPreview();
    const read = vi.fn(async (params: { v?: PreviewVersion; offset?: number }) =>
      params.offset
        ? { ok: true, v: 7, size: 6, data: "YmJi", encoding: "base64" }
        : { ok: true, v: 7, size: 6, data: "YWFh", next: 3, encoding: "base64" },
    );
    expect(await api.readPreview(read, "id", 7)).toMatchObject({ data: "YWFhYmJi", v: 7 });
    expect(read.mock.calls).toEqual([[{ v: 7 }], [{ v: 7, offset: 3 }]]);
    const stale = vi.fn(async (p: { offset?: number }) =>
      p.offset
        ? { ok: true, v: 8, size: 6, data: "YmJi" }
        : { ok: true, v: 7, size: 6, data: "YWFh", next: 3 },
    );
    expect(await api.readPreview(stale, "id", 7)).toMatchObject({ ok: false });
    const repeated = vi.fn(async () => ({ ok: true, v: 7, size: 6, data: "YWFh", next: 3 }));
    expect(await api.readPreview(repeated, "id", 7)).toMatchObject({ ok: false });
    const oversized = vi.fn(async () => ({
      ok: true,
      v: 7,
      size: 65 * 1024 * 1024,
      data: "YWFh",
      next: 3,
    }));
    expect(await api.readPreview(oversized, "id", 7)).toMatchObject({ ok: false });
    expect(oversized).toHaveBeenCalledTimes(1);
    const ctrl = new AbortController();
    ctrl.abort();
    const never = vi.fn(async () => text("should not run"));
    expect(await api.readPreview(never, "id", 7, ctrl.signal)).toMatchObject({ ok: false });
    expect(never).not.toHaveBeenCalled();
    let finish!: (value: PreviewResult) => void;
    const midway = new AbortController();
    const delayed = vi.fn(async (params: { offset?: number }) =>
      params.offset
        ? new Promise<PreviewResult>((resolve) => {
            finish = resolve;
          })
        : { ok: true, v: 7, size: 9, data: "YWFh", next: 3 },
    );
    const request = api.readPreview(delayed, "abort", 7, midway.signal);
    await vi.waitFor(() => expect(delayed).toHaveBeenCalledTimes(2));
    midway.abort();
    finish({ ok: true, v: 7, size: 9, data: "YmJi", next: 6 });
    expect(await request).toMatchObject({ ok: false });
    expect(delayed).toHaveBeenCalledTimes(2);
  });
  it("shares same-reader version cache, isolates another reader and invalidates pending reads on reconnect", async () => {
    const api = createOutputPreview(),
      a = vi.fn(async () => text("first")),
      b = vi.fn(async () => text("second"));
    expect((await api.readPreview(a, "same", 1)).data).toBe("first");
    expect((await api.readPreview(a, "same", 1)).data).toBe("first");
    expect(a).toHaveBeenCalledTimes(1);
    expect((await api.readPreview(b, "same", 1)).data).toBe("second");
    let release!: (value: PreviewResult) => void;
    const pending = api.readPreview(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      "same",
      1,
    );
    await Promise.resolve();
    window.dispatchEvent(new Event("pinkie:gateway-reconnected"));
    release(text("stale"));
    expect(await pending).toMatchObject({ ok: false });
    expect((await api.readPreview(a, "same", 1)).data).toBe("first");
    expect(a).toHaveBeenCalledTimes(2);
  });
  it("marks the reply's own copy of a file that gets a preview card, in this turn only", () => {
    const { api } = frameFixture();
    const thread = box();
    thread.innerHTML =
      '<div class="chat-group assistant"><a data-pk-attachment-path="D:\\work\\report.pdf">上一轮</a></div>' +
      '<div class="chat-group user"></div>' +
      '<div class="chat-group assistant"><a data-pk-attachment-path="file:///D:/Work/report.pdf">附件</a>' +
      '<img data-pk-attachment-path="D:\\work\\other.png"></div>';
    const reply = thread.lastElementChild!;
    const report = { id: "a", path: "D:\\work\\report.pdf", title: "report.pdf" };
    api.mountExisting(
      reply,
      new Map([["a", { item: report, version: { v: 1, size: 20 } }]]),
      () => {},
      vi.fn(async () => text("")),
    );
    expect(
      [...thread.querySelectorAll("[data-pk-attachment-path]")].map((node) =>
        node.hasAttribute("data-pk-carded"),
      ),
    ).toEqual([false, true, false]);
  });
  it("mounts into a shadow root, which has no class list", () => {
    const { api } = frameFixture();
    const root = box().attachShadow({ mode: "open" });
    const report = { id: "a", path: "D:\\work\\report.pdf", title: "report.pdf" };
    const entries = new Map([["a", { item: report, version: { v: 1, size: 20 } }]]);
    expect(() =>
      api.mountExisting(
        root as unknown as Element,
        entries,
        () => {},
        vi.fn(async () => text("")),
      ),
    ).not.toThrow();
  });
  it("gives an image delivery its thumbnail inside the card", () => {
    const { api } = frameFixture();
    const reply = box(),
      card = box();
    reply.append(card);
    card.className = "laolao-delivery-card";
    card.setAttribute("data-laolao-material-path", "chart.png");
    const image = { id: "chart", path: "chart.png", title: "chart.png", kind: "image" };
    api.mountExisting(
      reply,
      new Map([["chart", { item: image, version: { v: 1, size: 20 } }]]),
      () => {},
      vi.fn(async () => text("")),
    );
    expect(card.querySelector(".pinkie-output-stage img")).not.toBeNull();
  });
  it("never paints source code as a cover in the thread, documents still get one", () => {
    const { api } = frameFixture();
    const read = vi.fn(async () => text("print('hi')"));
    for (const [path, covered] of [
      ["gen.py", false],
      ["page.js", false],
      ["build.log", false],
      ["notes.md", true],
      ["data.csv", true],
    ] as const) {
      const card = box();
      api.mountCard(card, { id: path, path, title: path }, { v: 1, size: 20 }, () => {}, read);
      expect(card.querySelector(".pinkie-cover") !== null, path).toBe(covered);
      expect(api.isDocument(path), path).toBe(true);
    }
  });
  it("paints no cover on a card shown as a link", () => {
    const { api } = frameFixture();
    const read = vi.fn(async () => text("# 内容"));
    const card = box();
    card.className = "pinkie-file-card pinkie-link-file";
    api.mountCard(card, { id: "a", path: "notes.md", title: "notes.md" }, { v: 1, size: 20 }, () => {}, read);
    expect(card.querySelector(".pinkie-cover")).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
  it("mounts exactly the matching recorded delivery, preserves file actions, removes stale version covers", async () => {
    const { api, flushFrame } = frameFixture();
    const reply = box(),
      card = box(),
      other = box();
    reply.append(card, other);
    card.className = other.className = "laolao-delivery-card";
    card.setAttribute("data-laolao-material-path", item.path);
    other.setAttribute("data-laolao-material-path", item.path + "-other");
    const meta = document.createElement("span");
    meta.className = "laolao-delivery-card__meta";
    card.append(meta);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(rect);
    const entries = new Map([[item.id, { item, version: { v: 1, size: 20 } }]]),
      open = vi.fn(),
      read = vi.fn(async () => text("# 已记录"));
    api.mountExisting(reply, entries, open, read);
    expect(entries.size).toBe(0);
    expect(other.querySelector(".pinkie-cover")).toBeNull();
    expect(read).not.toHaveBeenCalled();
    flushFrame();
    await vi.waitFor(() =>
      expect(card.querySelector(".pinkie-cover b")?.textContent).toBe("已记录"),
    );
    card.querySelector<HTMLButtonElement>(".pinkie-cover")?.click();
    expect(open).toHaveBeenCalledWith(item.id, { v: 1 });
    api.mountCard(card, item, { v: 2, size: 0 }, () => {}, read);
    expect(card.querySelector(".pinkie-cover")).toBeNull();
  });
  it("mounts one image per version, removes remote/active SVG content and discards stale image reads", async () => {
    const { api, flushFrame } = frameFixture();
    const card = box(),
      image = { ...item, kind: "image", path: "synthetic/image.svg" };
    let release!: (result: PreviewResult) => void;
    const read = vi.fn(async (_id: string, v: PreviewVersion) =>
      v === 1
        ? new Promise<PreviewResult>((resolve) => {
            release = resolve;
          })
        : {
            ok: true,
            v: 2,
            mime: "image/svg+xml",
            encoding: "utf8",
            data: '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="240" onload="alert(1)"><script>alert(1)</script><image href="https://example.invalid/x"/><rect width="10" height="10" fill="red"/></svg>',
          },
    );
    api.mountCard(card, image, { v: 1, size: 20 }, () => {}, read);
    expect(read).not.toHaveBeenCalled();
    flushFrame();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    api.mountCard(card, image, { v: 2, size: 20 }, () => {}, read);
    api.mountCard(card, image, { v: 2, size: 20 }, () => {}, read);
    flushFrame();
    await vi.waitFor(() =>
      expect(card.querySelector("img")?.getAttribute("src")).toContain("data:image/svg+xml"),
    );
    expect(read).toHaveBeenCalledTimes(2);
    release({ ok: true, v: 1, mime: "image/png", encoding: "base64", data: "AA==" });
    await Promise.resolve();
    expect(card.querySelectorAll(".pinkie-output-stage")).toHaveLength(1);
    const source = decodeURIComponent(card.querySelector("img")?.getAttribute("src") || "");
    expect(source).toContain("rect");
    expect(source).not.toMatch(/example.invalid|onload|script/);
  });
  it("finds only exact visible recorded path in completed assistant replies", () => {
    const api = createOutputPreview(),
      old = box(),
      exact = box(),
      bad = box(),
      streaming = box();
    for (const group of [old, exact, bad, streaming]) {
      group.className = "assistant";
    }
    for (const [group, path] of [
      [old, "elsewhere/report.md"],
      [exact, "synthetic/report.md"],
      [bad, "synthetic/report.md.evil"],
    ] as const) {
      const code = document.createElement("code");
      code.textContent = path;
      group.append(code);
    }
    const live = document.createElement("code");
    live.className = "streaming";
    live.textContent = item.path;
    streaming.append(live);
    expect(api.findTurn([old, exact, bad, streaming], item)?.reply).toBe(exact);
    expect(api.findTurn([old, bad, streaming], item)).toBeNull();
  });
});
