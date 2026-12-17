// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installComposerHistory, startComposerHistory } from "./composer-history-boot.ts";

function mountPane(draft: string, textareaValue: string) {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state?: { chatMessage?: string; requestUpdate?: () => void };
    requestUpdate?: () => void;
  };
  const stateUpdate = vi.fn();
  const paneUpdate = vi.fn();
  pane.state = { chatMessage: draft, requestUpdate: stateUpdate };
  pane.requestUpdate = paneUpdate;

  const combo = document.createElement("div");
  combo.className = "agent-chat__composer-combobox";
  const textarea = document.createElement("textarea");
  textarea.value = textareaValue;
  combo.append(textarea);
  pane.append(combo);
  document.body.append(pane);

  return { pane, textarea, stateUpdate, paneUpdate };
}

describe("K6 composer-history boot", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("mounts once per document, requests redraw on prevented ArrowUp mismatch, and cleans up on dispose", () => {
    const handle = startComposerHistory({ document });
    expect(handle).not.toBeNull();
    // Second call on the same document is a no-op.
    expect(startComposerHistory({ document })).toBeNull();

    const { textarea, stateUpdate, paneUpdate } = mountPane("previous prompt", "");
    const event = new KeyboardEvent("keydown", {
      key: "ArrowUp",
      bubbles: true,
      cancelable: true,
    });
    event.preventDefault();
    textarea.dispatchEvent(event);

    expect(stateUpdate).toHaveBeenCalledTimes(1);
    expect(paneUpdate).toHaveBeenCalledTimes(1);

    handle?.dispose();

    const afterDispose = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    afterDispose.preventDefault();
    textarea.dispatchEvent(afterDispose);
    expect(stateUpdate).toHaveBeenCalledTimes(1);
    expect(paneUpdate).toHaveBeenCalledTimes(1);
  });

  it("returns null safely when no document is present", () => {
    expect(startComposerHistory({})).toBeNull();
  });

  it("defers installation until DOMContentLoaded when readyState is interactive", () => {
    const fakeDoc = document.implementation.createHTMLDocument("test");
    Object.defineProperty(fakeDoc, "readyState", { value: "interactive", configurable: true });
    const addSpy = vi.spyOn(fakeDoc, "addEventListener");
    const winAdd = vi.fn();

    installComposerHistory({ document: fakeDoc, addEventListener: winAdd });
    expect(addSpy).toHaveBeenCalledWith("DOMContentLoaded", expect.any(Function), { once: true });
    expect(winAdd).toHaveBeenCalledWith("load", expect.any(Function), { once: true });

    fakeDoc.dispatchEvent(new Event("DOMContentLoaded"));
    // Already mounted after DOMContentLoaded, so a subsequent start returns null.
    expect(startComposerHistory({ document: fakeDoc })).toBeNull();
  });
});
