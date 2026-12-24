/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AskUserCardView } from "./ask-user-controller.ts";
import { AskUserCard } from "./components/ask-user-card.ts";

function fixture(multiSelect = false) {
  const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
    state: { sessionKey: "session" },
  });
  const composer = document.createElement("textarea");
  const out = document.createElement("button");
  const host = document.createElement("laolao-ask-card") as AskUserCard;
  const pick = vi.fn();
  host.handlers = { onPick: pick, onLater: vi.fn() };
  host.view = {
    record: {
      id: "question",
      question: "choose",
      options: [{ label: "one" }, { label: "two" }],
      multiSelect,
    },
    sessionKey: "session",
    fromHistory: false,
    metre: false,
  } as AskUserCardView;
  pane.append(composer, out, host);
  document.body.append(pane);
  return { host, composer, out, pick };
}
afterEach(() => {
  document.querySelectorAll("openclaw-chat-pane").forEach((pane) => pane.remove());
});
function key(el: Element, value: string, options: KeyboardEventInit = {}) {
  return el.dispatchEvent(
    new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options }),
  );
}

describe("ask card input parity", () => {
  it("digits select only the card in the target pane and never a composing or editable input", async () => {
    const first = fixture();
    const second = fixture();
    await Promise.all([first.host.updateComplete, second.host.updateComplete]);
    key(second.composer, "2");
    key(second.out, "2", { isComposing: true });
    key(second.out, "2", { ctrlKey: true });
    expect(second.pick).not.toHaveBeenCalled();
    expect(key(second.out, "2")).toBe(false);
    expect(second.pick).toHaveBeenCalledOnce();
    expect(second.pick).toHaveBeenCalledWith(["two"], "");
    expect(first.pick).not.toHaveBeenCalled();
  });

  it("multi-pick count, other Enter, and new question reset are preserved", async () => {
    const f = fixture(true);
    await f.host.updateComplete;
    key(f.out, "1");
    await f.host.updateComplete;
    const confirm = f.host.querySelector<HTMLButtonElement>(".laolao-ask__confirm")!;
    expect(confirm.textContent?.trim()).toBe("发送选择（1）");
    const other = f.host.querySelector<HTMLInputElement>(".laolao-ask__other-input")!;
    other.value = "extra";
    other.dispatchEvent(new Event("input", { bubbles: true }));
    await f.host.updateComplete;
    f.host.view = { ...f.host.view!, record: { ...f.host.view!.record } };
    await f.host.updateComplete;
    expect(other.value).toBe("extra");
    expect(confirm.textContent?.trim()).toBe("发送选择（1）");
    key(other, "Enter", { isComposing: true });
    expect(f.pick).not.toHaveBeenCalled();
    expect(key(other, "Enter")).toBe(false);
    expect(f.pick).toHaveBeenCalledWith(["one"], "extra");
    f.host.view = {
      ...f.host.view!,
      record: { ...f.host.view!.record, id: "next" },
    };
    await f.host.updateComplete;
    expect(other.value).toBe("");
    expect(confirm.textContent?.trim()).toBe("发送选择");
    expect(confirm.disabled).toBe(true);
  });
});
