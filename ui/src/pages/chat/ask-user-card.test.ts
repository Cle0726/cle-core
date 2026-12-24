/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AskUserCardView } from "./ask-user-controller.ts";
import { AskUserCard } from "./components/ask-user-card.ts";

const fixturePanes = new Set<Element>();

function fixture(multiSelect = false) {
  // The card only requires a pane-shaped DOM owner and its session key.
  // A foreign namespace preserves actual selector/event ownership in jsdom
  // without invoking the registered app pane's gateway-dependent lifecycle
  // when another file in the non-isolated worker has imported ChatPane.
  const pane = Object.assign(
    document.createElementNS("urn:ask-user-fixture", "openclaw-chat-pane"),
    { state: { sessionKey: "session" } },
  );
  fixturePanes.add(pane);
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
  expect(host.closest("openclaw-chat-pane")).toBe(pane);
  expect(out.closest("openclaw-chat-pane")).toBe(pane);
  return { host, composer, out, pick };
}
afterEach(() => {
  fixturePanes.forEach((pane) => pane.remove());
  fixturePanes.clear();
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
