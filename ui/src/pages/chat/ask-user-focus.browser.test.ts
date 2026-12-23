import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createAskUserController } from "./ask-user-controller.ts";
import { AskUserCard } from "./components/ask-user-card.ts";

function fixture() {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state: { sessionKey: string };
  };
  pane.state = { sessionKey: "synthetic-main" };
  const composer = document.createElement("div");
  composer.className = "agent-chat__input agent-chat__composer-combobox";
  composer.style.cssText = "position:fixed;left:20px;bottom:20px;width:400px;height:50px";
  const input = document.createElement("textarea");
  composer.append(input);
  const outside = document.createElement("button");
  outside.textContent = "outside";
  const host = document.createElement("laolao-ask-card") as AskUserCard;
  const later = vi.fn();
  const pick = vi.fn();
  const controller = createAskUserController({
    getSessionKey: () => pane.state.sessionKey,
    onChange: ({ card }) => {
      host.view = card;
    },
  });
  host.handlers = {
    onPick: pick,
    onLater: () => {
      later();
      controller.close();
    },
  };
  pane.append(composer, outside, host);
  document.body.append(pane);
  controller.show({
    id: "synthetic",
    question: "choose",
    options: [{ label: "one" }, { label: "two" }],
  });
  return {
    pane,
    controller,
    host,
    input,
    outside,
    later,
    pick,
    option: () => host.querySelector<HTMLButtonElement>(".laolao-ask__option")!,
    get laterButton() {
      return host.querySelector<HTMLButtonElement>(".laolao-ask__later")!;
    },
  };
}

afterEach(() => {
  document.body.querySelectorAll("openclaw-chat-pane").forEach((node) => node.remove());
});

describe("native ask card keyboard/focus parity", () => {
  it("Escape inside dismisses, consumes the key, and returns focus to the same composer", async () => {
    const f = fixture();
    await f.host.updateComplete;
    const parent = vi.fn();
    document.addEventListener("keydown", parent, true);
    try {
      f.option().focus();
      await userEvent.keyboard("{Escape}");
      await f.host.updateComplete;
      expect(f.later).toHaveBeenCalledOnce();
      expect(f.pick).not.toHaveBeenCalled();
      expect(f.host.querySelector(".laolao-ask")).toBeNull();
      expect(document.activeElement).toBe(f.input);
      expect(parent).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", parent, true);
    }
  });

  it("outside non-editable Escape dismisses without consuming or stealing outside focus", async () => {
    const f = fixture();
    await f.host.updateComplete;
    const parent = vi.fn();
    document.addEventListener("keydown", parent);
    try {
      f.outside.focus();
      await userEvent.keyboard("{Escape}");
      expect(f.later).toHaveBeenCalledOnce();
      expect(parent).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(f.outside);
    } finally {
      document.removeEventListener("keydown", parent);
    }
  });

  it("outside composer typing, IME or modified Escape does not dismiss", async () => {
    const f = fixture();
    await f.host.updateComplete;
    f.input.focus();
    await userEvent.keyboard("{Escape}");
    f.option().focus();
    f.option().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }),
    );
    f.option().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, ctrlKey: true }),
    );
    expect(f.later).not.toHaveBeenCalled();
  });

  it("a new question immediately after Later remains interactive if Lit reuses the card", async () => {
    const f = fixture();
    await f.host.updateComplete;
    const original = f.host.querySelector<HTMLElement>(".laolao-ask");
    f.laterButton.focus();
    f.laterButton.click();
    expect(original?.inert).toBe(true);

    f.controller.show({
      id: "next",
      question: "next question",
      options: [{ label: "three" }, { label: "four" }],
    });
    await f.host.updateComplete;
    const current = f.host.querySelector<HTMLElement>(".laolao-ask");
    expect(current?.textContent).toContain("next question");
    expect(current?.inert).toBe(false);
    f.option().focus();
    await userEvent.keyboard("{Escape}");
    expect(f.later).toHaveBeenCalledTimes(2);
  });

  it("Escape in the second split pane only dismisses its own ask card", async () => {
    const first = fixture();
    const second = fixture();
    await Promise.all([first.host.updateComplete, second.host.updateComplete]);
    second.option().focus();
    await userEvent.keyboard("{Escape}");
    expect(first.later).not.toHaveBeenCalled();
    expect(second.later).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(second.input);
    expect(first.host.querySelector(".laolao-ask")).not.toBeNull();
  });

  it("outside Escape in a split pane dismisses only that pane's ask card", async () => {
    const first = fixture();
    const second = fixture();
    await Promise.all([first.host.updateComplete, second.host.updateComplete]);
    second.outside.focus();
    await userEvent.keyboard("{Escape}");
    expect(first.later).not.toHaveBeenCalled();
    expect(second.later).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(second.outside);
  });

  it("Escape outside every split pane dismisses at most the last live card and propagates", async () => {
    const first = fixture();
    const second = fixture();
    const outside = document.createElement("button");
    document.body.append(outside);
    await Promise.all([first.host.updateComplete, second.host.updateComplete]);
    const parent = vi.fn();
    document.addEventListener("keydown", parent);
    try {
      outside.focus();
      await userEvent.keyboard("{Escape}");
      expect(first.later).not.toHaveBeenCalled();
      expect(second.later).toHaveBeenCalledOnce();
      expect(parent).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(outside);
    } finally {
      document.removeEventListener("keydown", parent);
      outside.remove();
    }
  });

  it("Later returns owned focus, but never into a switched or disabled composer", async () => {
    for (const state of ["same", "switched", "disabled"]) {
      const f = fixture();
      await f.host.updateComplete;
      if (state === "switched") {
        f.pane.state.sessionKey = "another-synthetic";
      }
      if (state === "disabled") {
        f.input.disabled = true;
      }
      f.laterButton.focus();
      f.laterButton.click();
      await f.host.updateComplete;
      expect(f.later).toHaveBeenCalledOnce();
      expect(document.activeElement === f.input).toBe(state === "same");
      f.pane.remove();
    }
  });
});
