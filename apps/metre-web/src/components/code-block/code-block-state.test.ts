import { describe, expect, it, vi } from "vitest";
import {
  buildCodeClipboardHtml,
  CopyButtonController,
  DEFAULT_CODE_BLOCK_VIEW_STATE,
  escapeCodeForHtml,
  foldCodeLines,
  normalizeLanguageLabel,
  splitCodeLines,
  toggleLineNumbers,
  toggleWrapLines,
} from "./code-block-state.js";

describe("normalizeLanguageLabel", () => {
  it("maps known tokens to their display label, case- and whitespace-insensitively", () => {
    expect(normalizeLanguageLabel("ts")).toBe("TypeScript");
    expect(normalizeLanguageLabel("TS")).toBe("TypeScript");
    expect(normalizeLanguageLabel("  tsx ")).toBe("TypeScript (TSX)");
    expect(normalizeLanguageLabel("python")).toBe("Python");
  });

  it("passes an unknown token through trimmed but otherwise unchanged", () => {
    expect(normalizeLanguageLabel("zig")).toBe("zig");
    expect(normalizeLanguageLabel("  Zig  ")).toBe("Zig");
  });

  it.each([
    ["  Constructor  ", "Constructor"],
    ["__proto__", "__proto__"],
  ])("keeps unknown label %j even if it names an inherited entry", (raw, expected) => {
    expect(normalizeLanguageLabel(raw)).toBe(expected);
  });

  it("falls back to 纯文本 for null, undefined, or empty/whitespace-only input", () => {
    expect(normalizeLanguageLabel(null)).toBe("纯文本");
    expect(normalizeLanguageLabel(undefined)).toBe("纯文本");
    expect(normalizeLanguageLabel("")).toBe("纯文本");
    expect(normalizeLanguageLabel("   ")).toBe("纯文本");
  });
});

describe("toggleLineNumbers / toggleWrapLines", () => {
  it("flips only the targeted flag, leaving the other and the input untouched", () => {
    const base = DEFAULT_CODE_BLOCK_VIEW_STATE;
    const afterLineNumbers = toggleLineNumbers(base);
    expect(afterLineNumbers).toEqual({ showLineNumbers: false, wrapLines: false });
    expect(base).toEqual(DEFAULT_CODE_BLOCK_VIEW_STATE);

    const afterWrap = toggleWrapLines(base);
    expect(afterWrap).toEqual({ showLineNumbers: true, wrapLines: true });
  });

  it("round-trips back to the original state after two toggles", () => {
    const base = DEFAULT_CODE_BLOCK_VIEW_STATE;
    expect(toggleLineNumbers(toggleLineNumbers(base))).toEqual(base);
    expect(toggleWrapLines(toggleWrapLines(base))).toEqual(base);
  });
});

describe("splitCodeLines", () => {
  it("splits on LF", () => {
    expect(splitCodeLines("a\nb\nc")).toEqual(["a", "b", "c"]);
  });

  it("normalizes CRLF to LF before splitting", () => {
    expect(splitCodeLines("a\r\nb\r\nc")).toEqual(["a", "b", "c"]);
  });

  it("returns a single-element array for code with no newline", () => {
    expect(splitCodeLines("just one line")).toEqual(["just one line"]);
  });

  it("returns one empty string for empty input", () => {
    expect(splitCodeLines("")).toEqual([""]);
  });
});

describe("foldCodeLines", () => {
  function linesOf(count: number): readonly string[] {
    return Array.from({ length: count }, (_, i) => `line ${i}`);
  }

  it("returns the block whole, unfolded, when at or under the default threshold (40)", () => {
    const lines = linesOf(40);
    const result = foldCodeLines(lines);
    expect(result.isFolded).toBe(false);
    expect(result.hiddenLineCount).toBe(0);
    expect(result.visibleLines).toBe(lines);
  });

  it("folds down to the default 20 visible lines once over the threshold", () => {
    const lines = linesOf(41);
    const result = foldCodeLines(lines);
    expect(result.isFolded).toBe(true);
    expect(result.hiddenLineCount).toBe(21);
    expect(result.visibleLines).toHaveLength(20);
    expect(result.visibleLines[0]).toBe("line 0");
    expect(result.visibleLines[19]).toBe("line 19");
  });

  it("honors a custom threshold and visibleWhenFolded", () => {
    const lines = linesOf(10);
    const result = foldCodeLines(lines, { threshold: 5, visibleWhenFolded: 3 });
    expect(result.isFolded).toBe(true);
    expect(result.hiddenLineCount).toBe(7);
    expect(result.visibleLines).toEqual(["line 0", "line 1", "line 2"]);
  });

  it("returns the block whole when expanded is explicitly true, regardless of length", () => {
    const lines = linesOf(100);
    const result = foldCodeLines(lines, { expanded: true });
    expect(result.isFolded).toBe(false);
    expect(result.hiddenLineCount).toBe(0);
    expect(result.visibleLines).toBe(lines);
  });
});

describe("escapeCodeForHtml", () => {
  it("escapes &, <, >, double and single quotes", () => {
    expect(escapeCodeForHtml(`<script>alert("x & 'y'")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x &amp; &#39;y&#39;&quot;)&lt;/script&gt;",
    );
  });

  it("leaves text with no HTML-significant characters unchanged", () => {
    expect(escapeCodeForHtml("const x = 1;")).toBe("const x = 1;");
  });
});

describe("buildCodeClipboardHtml", () => {
  it("wraps escaped code and language label in a pre/code element with a data-language attribute", () => {
    const html = buildCodeClipboardHtml('<x>&"\'', "TypeScript");
    expect(html).toBe(
      '<pre><code data-language="TypeScript">&lt;x&gt;&amp;&quot;&#39;</code></pre>',
    );
  });

  it("escapes a language label that itself contains HTML-significant characters", () => {
    const html = buildCodeClipboardHtml("x", 'weird"label');
    expect(html).toBe('<pre><code data-language="weird&quot;label">x</code></pre>');
  });
});

describe("CopyButtonController", () => {
  it("starts idle", () => {
    const controller = new CopyButtonController();
    expect(controller.currentState).toBe("idle");
  });

  it("markCopied transitions to copied and notifies onStateChange", () => {
    const onStateChange = vi.fn();
    const controller = new CopyButtonController({ onStateChange });
    controller.markCopied();
    expect(controller.currentState).toBe("copied");
    expect(onStateChange).toHaveBeenCalledWith("copied");
  });

  it("markError transitions to error and notifies onStateChange", () => {
    const onStateChange = vi.fn();
    const controller = new CopyButtonController({ onStateChange });
    controller.markError();
    expect(controller.currentState).toBe("error");
    expect(onStateChange).toHaveBeenCalledWith("error");
  });

  it("reverts to idle after the configured delay, using the caller-supplied timer", () => {
    let scheduled = null as { callback: () => void; ms: number } | null;
    let nextHandle = 1;
    const timers = {
      setTimeout: (callback: () => void, ms: number) => {
        scheduled = { callback, ms };
        return nextHandle++;
      },
      clearTimeout: vi.fn(),
    };
    const onStateChange = vi.fn();
    const controller = new CopyButtonController({ timers, onStateChange, revertDelayMs: 1234 });

    controller.markCopied();
    expect(scheduled?.ms).toBe(1234);
    expect(controller.currentState).toBe("copied");

    scheduled?.callback();
    expect(controller.currentState).toBe("idle");
    expect(onStateChange).toHaveBeenLastCalledWith("idle");
  });

  it("re-triggering before the revert fires clears the previous timer and starts a fresh one", () => {
    let handle = 0;
    const clearTimeout = vi.fn();
    const timers = {
      setTimeout: () => ++handle,
      clearTimeout,
    };
    const controller = new CopyButtonController({ timers });

    controller.markCopied();
    const firstHandle = handle;
    controller.markCopied();

    expect(clearTimeout).toHaveBeenCalledWith(firstHandle);
    expect(controller.currentState).toBe("copied");
  });

  it("dispose cancels a pending revert timer without changing the current state", () => {
    const clearTimeout = vi.fn();
    let handle = 0;
    const timers = {
      setTimeout: () => ++handle,
      clearTimeout,
    };
    const controller = new CopyButtonController({ timers });

    controller.markCopied();
    controller.dispose();

    expect(clearTimeout).toHaveBeenCalledWith(1);
    expect(controller.currentState).toBe("copied");
  });

  it("dispose is a no-op when there is no pending timer", () => {
    const clearTimeout = vi.fn();
    const controller = new CopyButtonController({ timers: { setTimeout: () => 1, clearTimeout } });
    controller.dispose();
    expect(clearTimeout).not.toHaveBeenCalled();
  });

  it("defaults to the real timers and reverts after the default 2000ms delay", () => {
    vi.useFakeTimers();
    try {
      const onStateChange = vi.fn();
      const controller = new CopyButtonController({ onStateChange });
      controller.markCopied();
      expect(controller.currentState).toBe("copied");
      vi.advanceTimersByTime(1999);
      expect(controller.currentState).toBe("copied");
      vi.advanceTimersByTime(1);
      expect(controller.currentState).toBe("idle");
      expect(onStateChange).toHaveBeenLastCalledWith("idle");
    } finally {
      vi.useRealTimers();
    }
  });
});

it("counts CR-only source lines toward folding without double-counting CRLF", () => {
  const lines = Array.from({ length: 41 }, (_, i) => String(i));
  const folded = foldCodeLines(splitCodeLines(lines.join("\r")));
  expect(folded.visibleLines).toEqual(lines.slice(0, 20));
  expect(folded.hiddenLineCount).toBe(21);
  expect(splitCodeLines("a\r\nb\r\rc\n")).toEqual(["a", "b", "", "c", ""]);
});
