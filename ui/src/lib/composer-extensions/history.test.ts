// Control UI tests cover composer history redraw sync.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountComposerHistorySync, syncComposerHistory } from "./history.ts";

function makeInput(value: string, matches = true): HTMLTextAreaElement {
  const wrap = document.createElement("div");
  if (matches) {
    wrap.className = "agent-chat__composer-combobox";
  }
  const input = document.createElement("textarea");
  input.value = value;
  wrap.append(input);
  document.body.append(wrap);
  return input;
}

function keyEvent(target: Element, init: KeyboardEventInit = {}, prevented = true): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "ArrowUp",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (prevented) {
    event.preventDefault();
  }
  Object.defineProperty(event, "target", { value: target });
  return event;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("syncComposerHistory", () => {
  it("requests an update when the draft differs from the input value", () => {
    const input = makeInput("old");
    const stateUpdate = vi.fn();
    const paneUpdate = vi.fn();
    const pane = {
      state: { chatMessage: "new", requestUpdate: stateUpdate },
      requestUpdate: paneUpdate,
    };
    syncComposerHistory(keyEvent(input), () => pane);
    expect(stateUpdate).toHaveBeenCalledTimes(1);
    expect(paneUpdate).toHaveBeenCalledTimes(1);
  });

  it("ignores unrelated keys, modifiers, composing and non-prevented events", () => {
    const input = makeInput("old");
    const paneUpdate = vi.fn();
    const pane = { state: { chatMessage: "new" }, requestUpdate: paneUpdate };
    syncComposerHistory(keyEvent(input, { key: "a" }), () => pane);
    syncComposerHistory(keyEvent(input, { shiftKey: true }), () => pane);
    syncComposerHistory(keyEvent(input, { ctrlKey: true }), () => pane);
    syncComposerHistory(keyEvent(input, { altKey: true }), () => pane);
    syncComposerHistory(keyEvent(input, { metaKey: true }), () => pane);
    syncComposerHistory(keyEvent(input, { isComposing: true }), () => pane);
    syncComposerHistory(keyEvent(input, {}, false), () => pane);
    expect(paneUpdate).not.toHaveBeenCalled();
  });

  it("ignores textareas outside the composer and in-sync drafts", () => {
    const paneUpdate = vi.fn();
    const pane = { state: { chatMessage: "new" }, requestUpdate: paneUpdate };
    syncComposerHistory(keyEvent(makeInput("old", false)), () => pane);
    syncComposerHistory(keyEvent(makeInput("new")), () => pane);
    syncComposerHistory(keyEvent(makeInput("old")), () => ({ state: {} }));
    syncComposerHistory(keyEvent(makeInput("old")), () => null);
    expect(paneUpdate).not.toHaveBeenCalled();
  });

  it("ignores non-textarea targets", () => {
    const paneUpdate = vi.fn();
    const div = document.createElement("div");
    syncComposerHistory(keyEvent(div), () => ({
      state: { chatMessage: "x" },
      requestUpdate: paneUpdate,
    }));
    expect(paneUpdate).not.toHaveBeenCalled();
  });
});

describe("mountComposerHistorySync", () => {
  it("listens for keydown and stops after dispose", () => {
    const target = document.createElement("div");
    const add = vi.spyOn(target, "addEventListener");
    const remove = vi.spyOn(target, "removeEventListener");
    const handle = mountComposerHistorySync(target);
    expect(add).toHaveBeenCalledWith("keydown", expect.any(Function));
    target.dispatchEvent(new Event("keydown"));
    handle.dispose();
    expect(remove).toHaveBeenCalledWith("keydown", add.mock.calls[0][1]);
  });
});
