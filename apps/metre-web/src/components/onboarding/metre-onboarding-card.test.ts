// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./metre-onboarding-card.js";
import type { MetreOnboardingCard, PromptPickedEventDetail } from "./metre-onboarding-card.js";

function press(button: HTMLButtonElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  button.dispatchEvent(event);
  return event;
}

describe("Metre onboarding prompt chip focus", () => {
  let card: MetreOnboardingCard;
  let chips: HTMLButtonElement[];

  beforeEach(async () => {
    card = document.createElement("metre-onboarding-card");
    card.chips = [
      { id: "a", label: "甲", prompt: "合成提示甲" },
      { id: "b", label: "乙", prompt: "合成提示乙" },
      { id: "c", label: "丙", prompt: "合成提示丙" },
    ];
    document.body.append(card);
    await card.updateComplete;
    chips = [...card.shadowRoot!.querySelectorAll<HTMLButtonElement>(".chip")];
  });

  afterEach(() => card.remove());

  it.each([
    { altKey: true }, { metaKey: true }, { ctrlKey: true }, { isComposing: true }, { keyCode: 229 },
  ])("leaves system and IME arrow keys alone (%o)", (options) => {
    chips[1]!.focus();
    const event = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true, ...options });
    chips[1]!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(card.shadowRoot!.activeElement).toBe(chips[1]);
  });

  it("does not move focus for an already consumed Home key", () => {
    chips[1]!.focus();
    const event = new KeyboardEvent("keydown", { key: "Home", cancelable: true });
    event.preventDefault();
    chips[1]!.dispatchEvent(event);
    expect(card.shadowRoot!.activeElement).toBe(chips[1]);
  });

  it("keeps one tab stop on the chip directly given focus", async () => {
    chips[1]!.focus();
    await card.updateComplete;
    expect(card.shadowRoot!.activeElement).toBe(chips[1]);
    expect(chips.map((chip) => chip.tabIndex)).toEqual([-1, 0, -1]);
  });

  it.each([false, true])("keeps a tab stop when the list shrinks (clear first: %s)", async (clear) => {
    const before = card.chips;
    chips[2]!.focus();
    await card.updateComplete;
    if (clear) {
      card.chips = [];
      await card.updateComplete;
    }

    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      outside.focus();
      card.chips = before.slice(0, 1);
      await card.updateComplete;
      const first = card.shadowRoot!.querySelector<HTMLButtonElement>(".chip")!;
      expect(first.tabIndex).toBe(0);
      expect(first.getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("moves right from the focused chip, rather than the old tab stop", async () => {
    chips[1]!.focus();
    expect(press(chips[1]!, "ArrowRight").defaultPrevented).toBe(true);
    await card.updateComplete;
    expect(card.shadowRoot!.activeElement).toBe(chips[2]);
    expect(chips.map((chip) => chip.tabIndex)).toEqual([-1, -1, 0]);
  });

  it.each(["Enter", " "])("leaves %j to native button activation", (key) => {
    const pick = vi.fn<EventListener>();
    card.addEventListener("prompt-picked", pick);
    chips[1]!.focus();
    expect(press(chips[1]!, key).defaultPrevented).toBe(false);
    expect(pick).not.toHaveBeenCalled();

    // jsdom does not synthesize a trusted keyboard click.
    chips[1]!.click();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(pick.mock.calls[0]?.[0]).toHaveProperty("detail", {
      chipId: "b",
      prompt: "合成提示乙",
    } satisfies PromptPickedEventDetail);
  });
});
