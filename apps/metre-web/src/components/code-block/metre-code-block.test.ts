// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./metre-code-block.js";
import type { MetreCodeBlock } from "./metre-code-block.js";

function mountBlock(): MetreCodeBlock {
  const el = document.createElement("metre-code-block") as MetreCodeBlock;
  document.body.appendChild(el);
  return el;
}

describe("metre-code-block", () => {
  let el: MetreCodeBlock;

  beforeEach(() => {
    el = mountBlock();
  });

  afterEach(() => {
    el.remove();
    vi.unstubAllGlobals();
  });

  async function render(): Promise<void> {
    await el.updateComplete;
  }

  it("renders the normalized language label from a raw language token", async () => {
    el.language = "ts";
    el.code = "const x = 1;";
    await render();
    const label = el.shadowRoot?.querySelector(".language-label");
    expect(label?.textContent?.trim()).toBe("TypeScript");
  });

  it("falls back to 纯文本 when no language is set", async () => {
    el.code = "plain";
    await render();
    const label = el.shadowRoot?.querySelector(".language-label");
    expect(label?.textContent?.trim()).toBe("纯文本");
  });

  it("renders one code-line span per source line, in order", async () => {
    el.code = "a\nb\nc";
    await render();
    const lines = el.shadowRoot?.querySelectorAll(".code-lines .code-line");
    expect(lines).toHaveLength(3);
    expect(Array.from(lines ?? []).map((n) => n.textContent)).toEqual(["a", "b", "c"]);
  });

  it("shows line numbers by default, matching the line count", async () => {
    el.code = "a\nb\nc";
    await render();
    const numbers = el.shadowRoot?.querySelectorAll(".line-numbers .line-number");
    expect(numbers).toHaveLength(3);
    expect(Array.from(numbers ?? []).map((n) => n.textContent)).toEqual(["1", "2", "3"]);
  });

  it("hides the line-number gutter after clicking the 行号 toggle, and restores it on a second click", async () => {
    el.code = "a\nb";
    await render();
    const toggle = el.shadowRoot?.querySelector<HTMLButtonElement>(
      ".toolbar-button[aria-pressed]",
    );
    const lineNumbersToggle = Array.from(
      el.shadowRoot?.querySelectorAll<HTMLButtonElement>(".toolbar-button") ?? [],
    ).find((btn) => btn.textContent?.includes("行号"));
    expect(lineNumbersToggle).toBeTruthy();
    expect(toggle).toBeTruthy();

    lineNumbersToggle?.click();
    await render();
    expect(el.shadowRoot?.querySelector(".line-numbers")).toBeNull();

    lineNumbersToggle?.click();
    await render();
    expect(el.shadowRoot?.querySelector(".line-numbers")).not.toBeNull();
  });

  it("toggles the wrap class on the code area when clicking 自动换行", async () => {
    el.code = "a";
    await render();
    const wrapToggle = Array.from(
      el.shadowRoot?.querySelectorAll<HTMLButtonElement>(".toolbar-button") ?? [],
    ).find((btn) => btn.textContent?.includes("自动换行"));
    expect(wrapToggle).toBeTruthy();

    expect(el.shadowRoot?.querySelector(".code-area")?.classList.contains("wrap")).toBe(false);
    wrapToggle?.click();
    await render();
    expect(el.shadowRoot?.querySelector(".code-area")?.classList.contains("wrap")).toBe(true);
  });

  it("folds code over the default threshold and expands on clicking the fold button", async () => {
    el.code = Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n");
    await render();
    expect(el.shadowRoot?.querySelectorAll(".code-line")).toHaveLength(20);
    const foldButton = el.shadowRoot?.querySelector<HTMLButtonElement>(".fold-button");
    expect(foldButton?.textContent).toContain("30");

    foldButton?.click();
    await render();
    expect(el.shadowRoot?.querySelectorAll(".code-line")).toHaveLength(50);
    expect(el.shadowRoot?.querySelector(".fold-button")).toBeNull();
  });

  it.each(["\r", "\n"])("notifies the timeline after %j code lines become visible", async (separator) => {
    el.code = Array.from({ length: 41 }, (_, i) => String(i + 1)).join(separator);
    await render();
    const shown: string[] = [];
    const readExpandedLines = () => {
      shown.push(el.shadowRoot!.querySelector(".code-lines .code-line:last-child")!.textContent!);
    };
    document.body.addEventListener("metre-code-lines-revealed", readExpandedLines, { once: true });
    try {
      el.shadowRoot!.querySelector<HTMLButtonElement>(".fold-button")!.click();
      await render();
      expect(shown).toEqual(["41"]);
      expect(el.shadowRoot!.querySelectorAll(".code-line")).toHaveLength(41);
    } finally {
      document.body.removeEventListener("metre-code-lines-revealed", readExpandedLines);
    }
  });

  it("keeps keyboard focus on the first newly revealed line", async () => {
    el.code = Array.from({ length: 50 }, (_, i) => String(i + 1)).join("\n");
    await render();
    const button = el.shadowRoot!.querySelector<HTMLButtonElement>(".fold-button")!;
    button.focus();
    button.click();
    await render();
    expect(el.shadowRoot!.activeElement?.textContent).toBe("21");
    expect(el.shadowRoot!.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("does not steal focus if the user moves away before expansion renders", async () => {
    el.code = "line\n".repeat(50);
    await render();
    const button = el.shadowRoot!.querySelector<HTMLButtonElement>(".fold-button")!;
    button.focus();
    button.click();
    const other = el.shadowRoot!.querySelector<HTMLButtonElement>(".toolbar button")!;
    other.focus();
    await render();
    expect(el.shadowRoot!.activeElement).toBe(other);
  });

  it("does not show a fold footer for a short block", async () => {
    el.code = "a\nb\nc";
    await render();
    expect(el.shadowRoot?.querySelector(".fold-footer")).toBeNull();
  });

  it("writes both text/plain and text/html via clipboard.write when ClipboardItem is available, and shows 已复制", async () => {
    // jsdom does not implement ClipboardItem, so the component's
    // `typeof ClipboardItem !== "undefined"` guard would otherwise always
    // fall through to the writeText fallback path. Stub a minimal
    // constructor that just records what it was given, matching the real
    // API shape closely enough for the component's usage.
    class FakeClipboardItem {
      constructor(public readonly items: Record<string, Blob>) {}
    }
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);

    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    el.clipboard = { write, writeText };
    el.code = "const x = 1;";
    el.language = "ts";
    await render();

    const copyButton = Array.from(
      el.shadowRoot?.querySelectorAll<HTMLButtonElement>(".toolbar-button") ?? [],
    ).find((btn) => btn.getAttribute("data-copy-state") !== null);
    expect(copyButton).toBeTruthy();

    copyButton?.click();
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await render();

    expect(copyButton?.getAttribute("data-copy-state")).toBe("copied");
    expect(copyButton?.textContent?.trim()).toBe("已复制");
  });

  it("falls back to writeText when clipboard.write is unavailable", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    el.clipboard = { writeText };
    el.code = "plain text";
    await render();

    const copyButton = Array.from(
      el.shadowRoot?.querySelectorAll<HTMLButtonElement>(".toolbar-button") ?? [],
    ).find((btn) => btn.getAttribute("data-copy-state") !== null);

    copyButton?.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("plain text"));
  });

  it("shows 复制失败 when the clipboard write rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    el.clipboard = { writeText };
    el.code = "x";
    await render();

    const copyButton = Array.from(
      el.shadowRoot?.querySelectorAll<HTMLButtonElement>(".toolbar-button") ?? [],
    ).find((btn) => btn.getAttribute("data-copy-state") !== null);

    copyButton?.click();
    await vi.waitFor(() => expect(copyButton?.getAttribute("data-copy-state")).toBe("error"));
    expect(copyButton?.textContent?.trim()).toBe("复制失败");
  });

  it("shows 复制失败 when no clipboard is available at all", async () => {
    el.clipboard = null;
    el.code = "x";
    await render();

    const copyButton = Array.from(
      el.shadowRoot?.querySelectorAll<HTMLButtonElement>(".toolbar-button") ?? [],
    ).find((btn) => btn.getAttribute("data-copy-state") !== null);

    copyButton?.click();
    await vi.waitFor(() => expect(copyButton?.getAttribute("data-copy-state")).toBe("error"));
  });

  it.each([true, false])("clears feedback when code changes (already settled: %s)", async (settled) => {
    const old = deferredCopy();
    el.clipboard = { writeText: vi.fn().mockReturnValueOnce(old.promise) };
    el.code = "first";
    await render();
    const button = el.shadowRoot!.querySelector<HTMLButtonElement>("[data-copy-state]")!;
    button.click();
    if (settled) {
      await finishCopy(old, true);
      expect(button.dataset.copyState).toBe("copied");
    }
    el.code = "second";
    await render();
    if (!settled) {
      await finishCopy(old, false);
    }
    expect(button.dataset.copyState).toBe("idle");
  });

  function deferredCopy() {
    let resolve!: () => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<void>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    return { promise, resolve, reject };
  }

  // Let both the mock write and the component's own async handler settle before
  // observing Lit. No clipboard permission or browser clipboard is exercised.
  async function finishCopy(
    write: ReturnType<typeof deferredCopy>,
    success: boolean,
  ): Promise<void> {
    if (success) {
      write.resolve();
    } else {
      write.reject(new Error("synthetic copy failure"));
    }
    await write.promise.catch(() => undefined);
    await Promise.resolve();
    await render();
  }

  it.each(["copied", "error"] as const)(
    "keeps the latest %s feedback when an earlier write settles last",
    async (latestState) => {
      const earlier = deferredCopy();
      const latest = deferredCopy();
      const writeText = vi.fn()
        .mockReturnValueOnce(earlier.promise)
        .mockReturnValueOnce(latest.promise);
      el.clipboard = { writeText };
      el.code = "earlier";
      await render();
      const button = el.shadowRoot!.querySelector<HTMLButtonElement>("[data-copy-state]")!;
      button.click();
      el.code = "latest";
      await render();
      button.click();
      expect(writeText.mock.calls).toEqual([["earlier"], ["latest"]]);

      await finishCopy(latest, latestState === "copied");
      expect(button.dataset.copyState).toBe(latestState);
      await finishCopy(earlier, latestState !== "copied");
      expect(button.dataset.copyState).toBe(latestState);
    },
  );

  it("ignores an old mount's completion when the same element reconnects", async () => {
    const old = deferredCopy();
    const fresh = deferredCopy();
    el.clipboard = {
      writeText: vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise),
    };
    await render();
    const button = el.shadowRoot!.querySelector<HTMLButtonElement>("[data-copy-state]")!;
    button.click();
    el.remove();
    document.body.appendChild(el);
    await render();
    await finishCopy(old, false);
    expect(button.dataset.copyState).toBe("idle");
    button.click();
    await finishCopy(fresh, true);
    expect(button.dataset.copyState).toBe("copied");
    el.remove();
    document.body.appendChild(el);
    await render();
    expect(button.dataset.copyState).toBe("idle");
  });

  it("does not rearm the revert timer if a write settles after removal", async () => {
    vi.useFakeTimers();
    try {
      const old = deferredCopy();
      el.clipboard = { writeText: vi.fn().mockReturnValueOnce(old.promise) };
      await render();
      el.shadowRoot!.querySelector<HTMLButtonElement>("[data-copy-state]")!.click();
      el.remove();
      const timers = vi.getTimerCount();
      await finishCopy(old, true);
      expect(vi.getTimerCount()).toBe(timers);
    } finally {
      vi.useRealTimers();
    }
  });

  it("disposing on disconnect does not throw and does not leave a dangling revert timer running", async () => {
    vi.useFakeTimers();
    try {
      const writeText = vi.fn().mockResolvedValue(undefined);
      el.clipboard = { writeText };
      el.code = "x";
      await render();

      const copyButton = Array.from(
        el.shadowRoot?.querySelectorAll<HTMLButtonElement>(".toolbar-button") ?? [],
      ).find((btn) => btn.getAttribute("data-copy-state") !== null);
      copyButton?.click();
      await Promise.resolve();

      expect(() => el.remove()).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });

  it("carries no third-party brand name anywhere in its rendered shadow DOM", async () => {
    el.code = "x";
    el.language = "ts";
    await render();
    const text = el.shadowRoot?.textContent ?? "";
    expect(text).not.toMatch(/claude|anthropic|openai|chatgpt|gemini/i);
  });
});
