// Canvas-render tests cover [embed] shortcode extraction and text stripping.
import { describe, expect, it, vi } from "vitest";
import { extractCanvasFromText, extractCanvasShortcodes } from "./canvas-render.ts";

describe("extractCanvasShortcodes", () => {
  it("does not let a self-closing embed start a greedy block match", () => {
    // Regression: the block regex used to greedily swallow the span from a
    // self-closing "[embed ... /]" open tag up to a later stray "[/embed]",
    // deleting the visible text in between (" keep me ") from channel delivery.
    const input = '[embed url="https://a.com" /] keep me [/embed]';
    const { text, previews } = extractCanvasShortcodes(input);

    expect(previews).toHaveLength(1);
    expect(previews[0]?.url).toBe("https://a.com");
    // The visible text between the self-closing embed and the stray close
    // marker must be preserved, not silently stripped.
    expect(text).toContain("keep me");
    expect(text).toBe("keep me [/embed]");
  });

  it("still extracts a normal block embed and strips only the shortcode span", () => {
    const input = 'before [embed ref="doc1"] hi [/embed] after';
    const { text, previews } = extractCanvasShortcodes(input);

    expect(previews).toHaveLength(1);
    expect(previews[0]?.viewId).toBe("doc1");
    expect(text).toBe("before  after");
  });

  it("still extracts a plain self-closing embed and keeps surrounding text", () => {
    const input = 'see [embed url="https://b.com" /] end';
    const { text, previews } = extractCanvasShortcodes(input);

    expect(previews).toHaveLength(1);
    expect(previews[0]?.url).toBe("https://b.com");
    expect(text).toBe("see  end");
  });
});

describe("extractCanvasShortcodes edge cases", () => {
  it("returns input untouched when no embed marker is present", () => {
    expect(extractCanvasShortcodes("plain text")).toEqual({ text: "plain text", previews: [] });
    expect(extractCanvasShortcodes(undefined)).toEqual({ text: "", previews: [] });
    expect(extractCanvasShortcodes("   ")).toEqual({ text: "   ", previews: [] });
  });

  it("keeps embed examples inside code fences as visible text", () => {
    const input = 'intro\n```\n[embed url="https://a.com" /]\n```\nout';
    const { text, previews } = extractCanvasShortcodes(input);
    expect(previews).toHaveLength(0);
    expect(text).toBe(input);
  });

  it("matches the embed tag case-insensitively", () => {
    const { previews } = extractCanvasShortcodes('[EMBED url="https://a.com" /]');
    expect(previews).toHaveLength(1);
    expect(previews[0]?.url).toBe("https://a.com");
  });

  it("builds a default entry url from ref and encodes it", () => {
    const { previews } = extractCanvasShortcodes('[embed ref="my doc" /]');
    expect(previews[0]?.url).toBe("/__openclaw__/canvas/documents/my%20doc/index.html");
    expect(previews[0]?.viewId).toBe("my doc");
  });

  it("keeps the shortcode text when it has neither url nor ref", () => {
    const input = 'a [embed title="x" /] b';
    const { text, previews } = extractCanvasShortcodes(input);
    expect(previews).toHaveLength(0);
    expect(text).toBe(input);
  });

  it("keeps the shortcode text for an unsupported target", () => {
    const input = '[embed url="https://a.com" target="sidebar" /]';
    const { text, previews } = extractCanvasShortcodes(input);
    expect(previews).toHaveLength(0);
    expect(text).toBe(input);
  });

  it("clamps height to 1200 and drops heights below 160", () => {
    const tall = extractCanvasShortcodes('[embed url="https://a.com" height="5000" /]');
    expect(tall.previews[0]?.preferredHeight).toBe(1200);
    const short = extractCanvasShortcodes('[embed url="https://a.com" height="100" /]');
    expect(short.previews[0]?.preferredHeight).toBeUndefined();
  });

  it("extracts multiple embeds in order", () => {
    const { text, previews } = extractCanvasShortcodes(
      '[embed url="https://a.com" /] mid [embed url="https://b.com" /]',
    );
    expect(previews.map((p) => p.url)).toEqual(["https://a.com", "https://b.com"]);
    expect(text).toBe("mid");
  });

  it("collapses runs of blank lines left by stripped embeds", () => {
    const { text } = extractCanvasShortcodes('a\n\n[embed url="https://a.com" /]\n\nb');
    expect(text).toBe("a\n\nb");
  });
});

describe("extractCanvasFromText", () => {
  it("skips JSON parsing for command logs but accepts indented objects", () => {
    const parse = vi.spyOn(JSON, "parse");
    try {
      extractCanvasFromText("  step 1\n".repeat(500), "exec");
      expect(parse).not.toHaveBeenCalled();
      const json = '\n {"kind":"canvas","source":{"type":"url","url":"https://s.test"}}';
      expect(extractCanvasFromText(json, "exec")).toBeDefined();
    } finally {
      parse.mockRestore();
    }
  });

  it("returns undefined for empty or non-JSON input", () => {
    expect(extractCanvasFromText(undefined)).toBeUndefined();
    expect(extractCanvasFromText("")).toBeUndefined();
    expect(extractCanvasFromText("not json")).toBeUndefined();
  });

  it("returns undefined when kind is not canvas", () => {
    expect(extractCanvasFromText(JSON.stringify({ kind: "other" }))).toBeUndefined();
  });

  it("reads a view url with presentation metadata", () => {
    const out = extractCanvasFromText(
      JSON.stringify({
        kind: "Canvas",
        view: { url: "https://v.test/x", id: "v1" },
        presentation: { title: "T", preferredHeight: 400, class_name: "c", style: "s" },
      }),
    );
    expect(out).toEqual({
      kind: "canvas",
      surface: "assistant_message",
      render: "url",
      url: "https://v.test/x",
      viewId: "v1",
      title: "T",
      preferredHeight: 400,
      className: "c",
      style: "s",
    });
  });

  it("reads a url source and rejects a url source without url", () => {
    const ok = extractCanvasFromText(
      JSON.stringify({ kind: "canvas", source: { type: "url", url: "https://s.test" } }),
    );
    expect(ok?.url).toBe("https://s.test");
    const bad = extractCanvasFromText(JSON.stringify({ kind: "canvas", source: { type: "url" } }));
    expect(bad).toBeUndefined();
  });

  it("rejects an unsupported presentation target", () => {
    const out = extractCanvasFromText(
      JSON.stringify({
        kind: "canvas",
        view: { url: "https://v.test" },
        presentation: { target: "sidebar" },
      }),
    );
    expect(out).toBeUndefined();
  });
});
