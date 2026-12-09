// Control UI tests cover tool display, canvas iframe URL and embed sandbox helpers.
import { describe, expect, it } from "vitest";
import {
  formatToolDetail,
  resolveCanvasIframeUrl,
  resolveEmbedSandbox,
  resolveToolDisplay,
} from "./tool-display.ts";

describe("resolveEmbedSandbox", () => {
  it("maps modes to sandbox tokens", () => {
    expect(resolveEmbedSandbox("strict")).toBe("");
    expect(resolveEmbedSandbox("trusted")).toBe("allow-scripts allow-same-origin");
    expect(resolveEmbedSandbox("scripts")).toBe("allow-scripts");
    expect(resolveEmbedSandbox(null)).toBe("allow-scripts");
    expect(resolveEmbedSandbox(undefined)).toBe("allow-scripts");
  });
});

describe("resolveCanvasIframeUrl", () => {
  it("rejects empty and non-canvas urls", () => {
    expect(resolveCanvasIframeUrl(undefined)).toBeUndefined();
    expect(resolveCanvasIframeUrl("   ")).toBeUndefined();
    expect(resolveCanvasIframeUrl("/other/path")).toBeUndefined();
  });

  it("keeps canvas and a2ui relative paths with search and hash", () => {
    expect(resolveCanvasIframeUrl("/__openclaw__/canvas/x.html?a=1#h")).toBe(
      "/__openclaw__/canvas/x.html?a=1#h",
    );
    expect(resolveCanvasIframeUrl("/__openclaw__/a2ui")).toBe("/__openclaw__/a2ui");
  });

  it("blocks external urls unless allowed, and only http(s)", () => {
    expect(resolveCanvasIframeUrl("https://example.com/p")).toBeUndefined();
    expect(resolveCanvasIframeUrl("https://example.com/p", null, true)).toBe(
      "https://example.com/p",
    );
    expect(resolveCanvasIframeUrl("javascript:alert(1)", null, true)).toBeUndefined();
    expect(resolveCanvasIframeUrl("ftp://example.com/p", null, true)).toBeUndefined();
  });

  it("scopes canvas paths under a capability host url", () => {
    const scoped = "https://host.example:8443/__openclaw__/cap/abc/";
    expect(resolveCanvasIframeUrl("/__openclaw__/canvas/x.html", scoped)).toBe(
      "https://host.example:8443/__openclaw__/cap/abc/__openclaw__/canvas/x.html",
    );
  });

  it("ignores a surface url that is not a capability path or is invalid", () => {
    expect(resolveCanvasIframeUrl("/__openclaw__/canvas/x", "https://h.example/other")).toBe(
      "/__openclaw__/canvas/x",
    );
    expect(resolveCanvasIframeUrl("/__openclaw__/canvas/x", "not a url")).toBe(
      "/__openclaw__/canvas/x",
    );
  });
});

describe("resolveToolDisplay", () => {
  it("returns a title, label and icon for an unknown tool", () => {
    const display = resolveToolDisplay({ name: "My_Custom_Tool" });
    expect(display.name).toBeTruthy();
    expect(display.icon).toBe("puzzle");
    expect(display.title).toBeTruthy();
    expect(display.label).toBe(display.title);
  });

  it("derives a detail from the path argument", () => {
    const display = resolveToolDisplay({
      name: "read",
      args: { path: "/home/alice/project/file.ts" },
    });
    expect(display.detail).toContain("project/file.ts");
  });
});

describe("formatToolDetail", () => {
  it("returns undefined without detail", () => {
    const display = resolveToolDisplay({ name: "x" });
    expect(formatToolDetail({ ...display, detail: undefined })).toBeUndefined();
  });
});
