/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-quote-reply-pill.ts";
import type { MetreQuoteReplyPill } from "./metre-quote-reply-pill.ts";
import { NO_QUOTED_REPLY, type QuoteReplyState } from "./quote-reply-store.ts";

async function mountQuotePill(state: QuoteReplyState = NO_QUOTED_REPLY): Promise<MetreQuoteReplyPill> {
  const el = document.createElement("metre-quote-reply-pill") as MetreQuoteReplyPill;
  el.state = state;
  document.body.append(el);
  await el.updateComplete;
  return el;
}

describe("metre-quote-reply-pill", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("renders nothing when state is null", async () => {
    const el = await mountQuotePill(NO_QUOTED_REPLY);
    expect(el.shadowRoot!.querySelector(".pill")).toBeNull();
  });

  it("renders author and excerpt and emits composed quote-dismiss on click", async () => {
    const el = await mountQuotePill({
      messageId: "m-1",
      authorLabel: "碧琪",
      excerpt: "先确认变更范围再开工",
    });
    const root = el.shadowRoot!;
    expect(root.querySelector(".pill")?.getAttribute("role")).toBe("note");
    expect(root.querySelector(".author")?.textContent?.trim()).toBe("碧琪");
    expect(root.querySelector(".excerpt")?.textContent?.trim()).toBe("先确认变更范围再开工");

    const dismissed = vi.fn();
    document.body.addEventListener("quote-dismiss", dismissed);
    try {
      const dismissBtn = root.querySelector<HTMLButtonElement>("button.dismiss")!;
      expect(dismissBtn.getAttribute("aria-label")).toBe("取消引用");
      dismissBtn.click();
      expect(dismissed).toHaveBeenCalledTimes(1);
    } finally {
      document.body.removeEventListener("quote-dismiss", dismissed);
    }
  });

  it("omits the author badge when authorLabel is absent", async () => {
    const el = await mountQuotePill({ messageId: "m-2", excerpt: "无作者引用片段" });
    const root = el.shadowRoot!;
    expect(root.querySelector(".author")).toBeNull();
    expect(root.querySelector(".excerpt")?.textContent?.trim()).toBe("无作者引用片段");
  });

  it("dismisses on Escape keydown while ignoring IME composition, defaultPrevented, and non-Escape keys", async () => {
    const el = await mountQuotePill({ messageId: "m-3", excerpt: "按 Esc 取消" });
    const dismissBtn = el.shadowRoot!.querySelector<HTMLButtonElement>("button.dismiss")!;
    const dismissed = vi.fn();
    const outerKeydown = vi.fn();
    document.body.addEventListener("quote-dismiss", dismissed);
    document.body.addEventListener("keydown", outerKeydown);
    try {
      dismissBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
      dismissBtn.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, composed: true }),
      );
      const prevented = new KeyboardEvent("keydown", {
        key: "Escape",
        cancelable: true,
        bubbles: true,
        composed: true,
      });
      prevented.preventDefault();
      dismissBtn.dispatchEvent(prevented);
      expect(dismissed).not.toHaveBeenCalled();

      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        cancelable: true,
        bubbles: true,
        composed: true,
      });
      dismissBtn.dispatchEvent(escape);
      expect(dismissed).toHaveBeenCalledTimes(1);
      expect(escape.defaultPrevented).toBe(true);
      expect(outerKeydown).toHaveBeenCalledTimes(3); // the valid Escape did not bubble out
    } finally {
      document.body.removeEventListener("quote-dismiss", dismissed);
      document.body.removeEventListener("keydown", outerKeydown);
    }
  });
});
