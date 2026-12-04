/* @vitest-environment jsdom */

// K6-15 link-viewer: TDD contract for the pure decision layer migrated from
// ui/injections/laolao-link-viewer.js (super-pinkie main, 378 lines).
import { describe, expect, it } from "vitest";
import {
  classifyLinkHref,
  isModifierClick,
  nextEmbedView,
  resolveLinkOpenMode,
} from "./link-viewer.ts";

const CONTENT =
  ".chat-bubble, .sidebar-markdown, .markdown-reader, .markdown, .chat-tool-card__block-content, .chat-assistant-attachment-card";

describe("isModifierClick", () => {
  it("skips non-primary and modified clicks", () => {
    expect(isModifierClick({ button: 0 })).toBe(false);
    expect(isModifierClick({ button: 1 })).toBe(true);
    expect(isModifierClick({ button: 0, metaKey: true })).toBe(true);
    expect(isModifierClick({ button: 0, ctrlKey: true })).toBe(true);
    expect(isModifierClick({ button: 0, shiftKey: true })).toBe(true);
    expect(isModifierClick({ button: 0, altKey: true })).toBe(true);
  });
});

describe("classifyLinkHref", () => {
  it("ignores anchors, mailto, tel, javascript and data protocols", () => {
    for (const href of [
      "#section",
      "mailto:a@b.c",
      "tel:+123",
      "javascript:alert(1)",
      "data:text/plain,x",
    ]) {
      expect(classifyLinkHref(href, true, false)).toEqual({ kind: "ignore", url: "" });
    }
  });

  it("ignores links outside chat/markdown content", () => {
    expect(classifyLinkHref("https://example.com", false, false)).toEqual({
      kind: "ignore",
      url: "",
    });
  });

  it("opens plain http(s) and file links inside content", () => {
    expect(classifyLinkHref("https://example.com/a", true, false)).toEqual({
      kind: "open",
      url: "https://example.com/a",
    });
    expect(classifyLinkHref("file:///tmp/a.html", true, false)).toEqual({
      kind: "open",
      url: "file:///tmp/a.html",
    });
  });

  it("ignores relative links outside assistant attachment cards", () => {
    expect(classifyLinkHref("notes/file.txt", true, false)).toEqual({ kind: "ignore", url: "" });
  });

  it("resolves relative links inside assistant attachment cards against the page", () => {
    expect(classifyLinkHref("media/clip.mp4", true, true, "https://app.example.com/chat")).toEqual({
      kind: "open",
      url: "https://app.example.com/media/clip.mp4",
    });
  });

  it("ignores a relative attachment link whose resolved protocol is not allowed", () => {
    expect(
      classifyLinkHref("data:text/plain,x", true, true, "https://app.example.com/chat"),
    ).toEqual({
      kind: "ignore",
      url: "",
    });
  });
});

describe("resolveLinkOpenMode", () => {
  it("prefers the native browser workspace bridge when it is available", () => {
    expect(
      resolveLinkOpenMode({
        hasBridge: true,
        platform: "windows",
        hasExternalOpener: true,
        url: "https://example.com",
      }),
    ).toBe("bridge");
    expect(
      resolveLinkOpenMode({
        hasBridge: true,
        platform: "mac",
        hasExternalOpener: true,
        url: "file:///tmp/a",
      }),
    ).toBe("bridge");
  });

  it("sends http(s) links to the system browser on Windows when there is no bridge", () => {
    expect(
      resolveLinkOpenMode({
        hasBridge: false,
        platform: "windows",
        hasExternalOpener: true,
        url: "https://example.com",
      }),
    ).toBe("external");
  });

  it("keeps file links in the in-app iframe preview on Windows", () => {
    expect(
      resolveLinkOpenMode({
        hasBridge: false,
        platform: "windows",
        hasExternalOpener: true,
        url: "file:///tmp/a",
      }),
    ).toBe("preview");
  });

  it("falls back to iframe preview on unsupported platforms", () => {
    expect(
      resolveLinkOpenMode({
        hasBridge: false,
        platform: "web",
        hasExternalOpener: false,
        url: "https://example.com",
      }),
    ).toBe("preview");
  });
});

describe("nextEmbedView", () => {
  it("starts in loading state", () => {
    expect(nextEmbedView("idle", "open")).toEqual({ state: "loading", timedOut: false });
  });

  it("switching to fallback hides the iframe and marks the timeout", () => {
    expect(nextEmbedView("loading", "embed-timeout")).toEqual({
      state: "fallback",
      timedOut: true,
    });
  });

  it("load event before timeout shows the iframe", () => {
    expect(nextEmbedView("loading", "iframe-load")).toEqual({ state: "loaded", timedOut: false });
  });

  it("a late load event does not revive a timed-out preview", () => {
    expect(nextEmbedView("fallback", "iframe-load")).toEqual({ state: "fallback", timedOut: true });
  });

  it("close always returns to idle", () => {
    expect(nextEmbedView("loaded", "close")).toEqual({ state: "idle", timedOut: false });
    expect(nextEmbedView("fallback", "close")).toEqual({ state: "idle", timedOut: false });
  });
});

describe("injection parity anchors", () => {
  it("exports the injection's exact content selector and timeout budget", async () => {
    const mod = await import("./link-viewer.ts");
    expect(mod.LINK_CONTENT_SELECTOR).toBe(CONTENT);
    expect(mod.EMBED_TIMEOUT_MS).toBe(5000);
  });
});
