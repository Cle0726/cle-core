import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { install } from "../../boot/714-output-preview.ts";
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
