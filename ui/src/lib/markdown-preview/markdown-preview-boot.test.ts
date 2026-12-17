// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMarkdownPreview,
  startMarkdownPreview,
  type MarkdownPreviewTarget,
} from "./markdown-preview-boot.ts";

describe("K6 markdown-preview boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("stays inert when __pinkieMarkdownPreview is already owned by a legacy injection", () => {
    const legacy = { render: () => "<p>legacy</p>" };
    const fakeTarget: MarkdownPreviewTarget = { document };
    Reflect.set(fakeTarget, "__pinkieMarkdownPreview", legacy);

    expect(startMarkdownPreview(fakeTarget)).toBeNull();
    expect(Reflect.get(fakeTarget, "__pinkieMarkdownPreview")).toBe(legacy);
  });

  it("defers on interactive readyState, publishes __pinkieMarkdownPreview, and renders standalone preview DOM", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const source = document.createElement("script");
    source.id = "pinkie-markdown-source";
    source.type = "text/plain";
    source.textContent =
      "# Hello\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n[link](https://example.com)";
    const container = document.createElement("div");
    container.id = "pinkie-markdown-document";
    document.body.append(source, container);

    const fakeTarget = Object.create(window) as MarkdownPreviewTarget;
    Reflect.set(fakeTarget, "document", document);
    Reflect.set(fakeTarget, "addEventListener", () => {});

    installMarkdownPreview(fakeTarget);
    expect(Reflect.get(fakeTarget, "__pinkieMarkdownPreview")).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const published = Reflect.get(fakeTarget, "__pinkieMarkdownPreview") as
      | { render: (text: string) => string }
      | undefined;
    expect(typeof published?.render).toBe("function");
    expect(container.dataset.rendered).toBe("markdown");
    expect(container.querySelector(".markdown-table table")).not.toBeNull();
    expect(container.querySelector("a")?.rel).toBe("noopener noreferrer");

    // Second start is a no-op
    expect(startMarkdownPreview(fakeTarget)).toBeNull();
  });
});
