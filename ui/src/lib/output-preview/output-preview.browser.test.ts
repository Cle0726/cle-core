import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { install } from "../../boot/714-output-preview.ts";
import { installArtifacts } from "../../pages/chat/artifacts-boot.ts";
import type { OutputPreviewApi } from "./output-preview.ts";
import css from "../../styles/boot/714-output-preview.css?raw";

const target = window as Window & { Pinkie?: { outputPreview?: OutputPreviewApi } };
const fixtures: Element[] = [];
const prior = target.Pinkie;
afterEach(() => {
  for (const node of fixtures.splice(0)) {
    node.remove();
  }
  if (prior) {
    target.Pinkie = prior;
  } else {
    delete target.Pinkie;
  }
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-pinkie-night");
});

describe("native output-preview boot and stylesheet in Chromium", () => {
  it.each([
    [390, "light"],
    [820, "dark"],
  ] as const)("read-only cards and CSV keyboard paging at %dpx %s", async (width, theme) => {
    await page.viewport(width, 640);
    document.documentElement.setAttribute("data-theme", theme);
    if (theme === "dark") {
      document.documentElement.setAttribute("data-pinkie-night", "");
    }
    const style = document.createElement("style");
    style.textContent =
      css +
      "\n:root{--card:#fff;--text:#232223} html[data-theme=dark]{--card:#242424;--text:#f0f0f0} .output-preview-test{display:flex;flex-direction:column;gap:12px;margin:8px;max-width:calc(100vw - 16px)} .pinkie-file-card{display:flex;flex-direction:column;min-width:0;max-width:100%}";
    document.head.append(style);
    fixtures.push(style);
    const fixture = document.createElement("section");
    fixture.className = "output-preview-test";
    document.body.append(fixture);
    fixtures.push(fixture);
    delete target.Pinkie;
    install();
    const api = target.Pinkie!.outputPreview!;
    const card = document.createElement("div");
    card.className = "pinkie-file-card";
    fixture.append(card);
    const meta = document.createElement("span");
    meta.className = "pinkie-file-card__meta";
    card.append(meta);
    const actions = document.createElement("button");
    actions.textContent = "保留操作";
    card.append(actions);
    const open = vi.fn();
    const read = vi.fn(async () => ({
      ok: true,
      v: 1,
      encoding: "utf8",
      mime: "text/plain",
      data: "# 原生预览\n![remote](https://example.invalid/track)",
    }));
    api.mountCard(
      card,
      { path: "synthetic/report.md", id: "fake-report", title: "报告", kind: "document" },
      { v: 1, size: 45 },
      open,
      read,
    );
    await vi.waitFor(() =>
      expect(card.querySelector(".pinkie-cover b")?.textContent).toBe("原生预览"),
    );
    const cover = page.getByRole("button", { name: "预览文件：报告" });
    await cover.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(card.querySelectorAll(".pinkie-cover")).toHaveLength(1);
    expect(card.querySelector(".pinkie-cover img")).toBeNull();
    expect(actions.isConnected).toBe(true);
    const doc = document.createElement("div");
    doc.style.height = "250px";
    fixture.append(doc);
    await api.render(
      doc,
      "csv",
      { encoding: "utf8", data: Array.from({ length: 51 }, (_, n) => `row${n},${n}`).join("\n") },
      "表格",
    );
    const next = page.getByRole("button", { name: "下一页" });
    await next.click();
    expect(doc.textContent).toContain("51–51 / 51 行");
    const previous = page.getByRole("button", { name: "上一页" });
    await previous.click();
    expect(doc.textContent).toContain("1–50 / 51 行");
    const preview = doc.querySelector(".pinkie-doc-preview")!;
    const bounds = preview.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.right).toBeLessThanOrEqual(width);
    expect(cover.element().getBoundingClientRect().right).toBeLessThanOrEqual(width);
    api.mountCard(
      card,
      { path: "synthetic/report.md", id: "fake-report", title: "报告", kind: "document" },
      { v: 2, size: 0 },
      open,
      read,
    );
    expect(card.querySelector(".pinkie-cover")).toBeNull();
  });
  it("paints actual deflated XLSX cover in a reused delivery card and removes obsolete metadata", async () => {
    // Synthetic workbook from Product common-deliveries: first ordered sheet
    // is sheet2.xml, shared rich text 门 + 店, and a cached formula value 3.
    const data =
      "UEsDBBQAAAAIAAAAAADQPTYOVQAAAHoAAAAPAAAAeGwvd29ya2Jvb2sueG1ssynPL8pOys/PVqjIzckrtiqyVSot" +
      "yrMqSs1RsrMpzkhNLSmG0gp5ibmptkrP5qx5OnGFkkKRVWaKrVJ+XqqSPqqCJzu6kBSUlOeDFOjDjNKH2WcHAFBL" +
      "AwQUAAAACAAAAAAA3RCxNU0AAACRAAAAGgAAAHhsL19yZWxzL3dvcmtib29rLnhtbC5yZWxzswlKzUksyczPK87I" +
      "LCi2s0HmKnim2CqVlOcrKYQkFqWnltgqlecXZRdnpKaWFOuDKUO9itwcJX0s2vLzUhHa9Cty9NG1GsG06qO6AABQ" +
      "SwMEFAAAAAgAAAAAANt+OQwoAAAANgAAABQAAAB4bC9zaGFyZWRTdHJpbmdzLnhtbLMpLi6xsynOtLMpsrMpsXs5" +
      "fYWNfomdjX4RVODprulwAX2QMn2QBgBQSwMEFAAAAAgAAAAAACthCpZbAAAAgAAAABgAAAB4bC93b3Jrc2hlZXRz" +
      "L3NoZWV0Mi54bWyzKc8vyi7OSE0tsbMBUy6JJYl2NkX55QpFtkrGSnY2ySCGo7GSQomtUrGSnU2ZnYGNfpmdjX4y" +
      "VM4ZpCrNLjjUV8NQx0jTRj8NpMgYrki/KL/czkYfyXR9hKUAUEsDBBQAAAAIAAAAAAC4FIfYVAAAAGoAAAAYAAAA" +
      "eGwvd29ya3NoZWV0cy9zaGVldDEueG1ssynPL8ouzkhNLbGzAVMuiSWJdjZF+eV2NskKJbZKmXk5mXmpwSVFSnY2" +
      "mcV2NiV2z9esebKr5+meBS8WrrDRL7Gz0QeJ6yfb2eiDtekjmaOPMB4AUEsBAgAAFAAAAAgAAAAAANA9Ng5VAAAA" +
      "egAAAA8AAAAAAAAAAAAAAAAAAAAAAHhsL3dvcmtib29rLnhtbFBLAQIAABQAAAAIAAAAAADdELE1TQAAAJEAAAAa" +
      "AAAAAAAAAAAAAAAAAIIAAAB4bC9fcmVscy93b3JrYm9vay54bWwucmVsc1BLAQIAABQAAAAIAAAAAADbfjkMKAAA" +
      "ADYAAAAUAAAAAAAAAAAAAAAAAAcBAAB4bC9zaGFyZWRTdHJpbmdzLnhtbFBLAQIAABQAAAAIAAAAAAArYQqWWwAA" +
      "AIAAAAAYAAAAAAAAAAAAAAAAAGEBAAB4bC93b3Jrc2hlZXRzL3NoZWV0Mi54bWxQSwECAAAUAAAACAAAAAAAuBSH" +
      "2FQAAABqAAAAGAAAAAAAAAAAAAAAAADyAQAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1sUEsFBgAAAAAFAAUAUwEA" +
      "AHwCAAAAAA==";
    const fixture = document.createElement("section");
    document.body.append(fixture);
    fixtures.push(fixture);
    delete target.Pinkie;
    install();
    const api = target.Pinkie!.outputPreview!;
    const card = document.createElement("div");
    card.className = "laolao-delivery-card";
    card.dataset.laolaoMaterialPath = "synthetic/report.xlsx";
    card.innerHTML = '<span class="laolao-delivery-card__meta"></span><button>打开文件</button>';
    fixture.append(card);
    const item = { path: "synthetic/report.xlsx", title: "报告.xlsx", id: "fake-xlsx" };
    const opened = vi.fn();
    const staleRead: { finish?: () => void; signal?: AbortSignal } = {};
    const read = vi.fn(async (_id: string, v: string | number, signal?: AbortSignal) => {
      if (v === 4 && !staleRead.finish) {
        staleRead.signal = signal;
        await new Promise<void>((resolve) => {
          staleRead.finish = resolve;
        });
      }
      return { v, data, encoding: "base64" };
    });
    const mount = (v: number, size = atob(data).length) => {
      const entries = new Map([[item.id, { item, version: { v, size } }]]);
      api.mountExisting(fixture, entries, opened, read);
      expect(entries.size).toBe(0);
    };
    mount(1);
    mount(1);
    await vi.waitFor(() =>
      expect(card.querySelector(".pinkie-cover")?.textContent).toContain("门店"),
    );
    expect(card.querySelector(".pinkie-cover")?.textContent).not.toContain("第二张表");
    expect(card.querySelector(".laolao-delivery-card__meta")?.textContent).toContain("2 张工作表");
    expect(read).toHaveBeenCalledTimes(1);
    mount(2, 0);
    expect(card.querySelector(".pinkie-cover")).toBeNull();
    expect(card.querySelector(".laolao-delivery-card__meta")?.textContent).toBe("");
    mount(3);
    await vi.waitFor(() =>
      expect(card.querySelector(".pinkie-cover")?.textContent).toContain("门店"),
    );
    await page.getByRole("button", { name: "预览文件：报告.xlsx" }).click();
    expect(opened).toHaveBeenCalledExactlyOnceWith(item.id, { v: 3 });
    expect(read).toHaveBeenCalledTimes(2);
    expect(page.getByRole("button", { name: "打开文件" }).element()).toBeTruthy();

    // A corrected size can arrive for the same version. Only remove metadata
    // injected by the cover owner, never the card's original text/actions.
    const baseMeta = card.querySelector(".laolao-delivery-card__meta")!;
    baseMeta.prepend(document.createTextNode("表格 · 请在碧琪中打开"));
    mount(3, 0);
    expect(card.querySelector(".pinkie-cover")).toBeNull();
    expect(baseMeta.textContent).toBe("表格 · 请在碧琪中打开");
    mount(4);
    await vi.waitFor(() => expect(staleRead.finish).toBeDefined());
    mount(4, 0);
    expect(staleRead.signal?.aborted).toBe(true);
    staleRead.finish?.();
    await Promise.resolve();
    expect(card.querySelector(".pinkie-cover")).toBeNull();
    expect(baseMeta.textContent).toBe("表格 · 请在碧琪中打开");
    mount(4);
    await vi.waitFor(() =>
      expect(card.querySelector(".pinkie-cover")?.textContent).toContain("门店"),
    );
    expect(baseMeta.textContent).toBe("表格 · 请在碧琪中打开 · 2 张工作表");
    expect(card.querySelectorAll(".pinkie-cover")).toHaveLength(1);
    expect(read.mock.calls.map(([, version]) => version)).toEqual([1, 3, 4, 4]);
    expect(page.getByRole("button", { name: "打开文件" }).element()).toBeTruthy();
  });

  it("rebuilds a chat file card when the same historic version is corrected to zero bytes", async () => {
    const priorUrl = window.location.href;
    const url = new URL(priorUrl);
    const sessionKey = "agent:main:synthetic";
    url.searchParams.set("session", sessionKey);
    history.replaceState(history.state, "", url);
    const pane = document.createElement("openclaw-chat-pane");
    pane.setAttribute("active", "");
    Object.assign(pane, { state: { sessionKey, chatMessages: [] } });
    pane.innerHTML =
      '<div class="chat-thread-inner"><div class="chat-group user"><time datetime="2026-01-01T00:00:00Z"></time></div><div class="chat-group assistant"><span>测试</span></div></div>';
    document.body.append(pane);
    fixtures.push(pane);
    delete target.Pinkie;
    install();
    let size = 128;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.artifacts.list") {
        return {
          items: [
            {
              id: "historic",
              title: "旧报告",
              path: "synthetic/old.md",
              kind: "document",
              exists: true,
              total: 2,
              sessionKey,
              version: 2,
              versions: [
                { v: 1, size, ts: Date.parse("2026-01-01T00:00:01Z"), sessionKey, snapshot: true },
              ],
            },
          ],
        };
      }
      if (method === "pinkie.artifacts.read") {
        return { ok: true, v: 1, encoding: "utf8", data: "# 旧报告", size: 128 };
      }
      throw new Error("unexpected fixture request");
    });
    const boot = installArtifacts({ request, pollIntervalMs: 60_000 });
    try {
      await vi.waitFor(() =>
        expect(pane.querySelector(".pinkie-cover b")?.textContent).toBe("旧报告"),
      );
      expect(pane.querySelector(".pinkie-file-card__meta")?.textContent).toContain("128");
      size = 0;
      boot!.publicApi.refreshCards();
      await vi.waitFor(() =>
        expect(pane.querySelector(".pinkie-file-card__meta")?.textContent).toContain("0 B"),
      );
      expect(pane.querySelector(".pinkie-cover")).toBeNull();
      expect(pane.querySelector(".pinkie-file-card__meta")?.textContent).not.toContain("内容预览");
      expect(pane.querySelectorAll(".pinkie-file-card__btn")).toHaveLength(2);
      expect(
        request.mock.calls.filter(([method]) => method === "pinkie.artifacts.read"),
      ).toHaveLength(1);
    } finally {
      boot?.dispose();
      history.replaceState(history.state, "", priorUrl);
    }
  });

  it("renders local native generic media bytes with safe controls, not autoplay", async () => {
    const fixture = document.createElement("section");
    document.body.append(fixture);
    fixtures.push(fixture);
    delete target.Pinkie;
    install();
    const api = target.Pinkie!.outputPreview!;
    for (const [ext, tag, mime] of [
      ["mp3", "audio", "audio/mpeg"],
      ["mp4", "video", "video/mp4"],
    ]) {
      await api.fromNative(
        fixture,
        { path: "synthetic/demo." + ext, name: "测试媒体" },
        "data:application/octet-stream;base64,bWVkaWE=",
      );
      const media = fixture.querySelector<HTMLMediaElement>(tag)!;
      expect(media.controls).toBe(true);
      expect(media.autoplay).toBe(false);
      expect(media.src).toBe("data:" + mime + ";base64,bWVkaWE=");
    }
    await expect(
      api.fromNative(
        fixture,
        { path: "synthetic/demo.mp4", name: "异常媒体" },
        "data:text/html;base64,PGh0bWw+",
      ),
    ).rejects.toThrow();
  });

  it("sanitizes delivered SVG to inert image but decodes actual 700px vector at native load", async () => {
    const fixture = document.createElement("section");
    document.body.append(fixture);
    fixtures.push(fixture);
    delete target.Pinkie;
    install();
    const api = target.Pinkie!.outputPreview!;
    const card = document.createElement("div");
    fixture.append(card);
    api.mountCard(
      card,
      { id: "fake-svg", path: "synthetic/image.svg", title: "图像", kind: "image" },
      { v: 1, size: 100 },
      () => {},
      async () => ({
        ok: true,
        v: 1,
        mime: "image/svg+xml",
        encoding: "utf8",
        data: '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="240"><image href="https://example.invalid/track"/><script>alert(1)</script><rect width="700" height="240" fill="red"/></svg>',
      }),
    );
    await vi.waitFor(() => expect(card.querySelector("img")?.naturalWidth).toBe(700));
    const source = decodeURIComponent(card.querySelector("img")?.src || "");
    expect(source).not.toMatch(/example.invalid|script/);
    expect(source).toContain("rect");
    expect(
      performance
        .getEntriesByType("resource")
        .some((entry) => entry.name.includes("example.invalid/track")),
    ).toBe(false);
  });
});
