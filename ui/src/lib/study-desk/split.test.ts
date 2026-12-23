/* @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeskSplitController, type DeskSplitController } from "./split.ts";

let split: DeskSplitController;

afterEach(() => {
  split?.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mountDesk(onClose?: (panel: HTMLElement) => void) {
  document.body.innerHTML = `
    <button data-desk-split>Other desk</button>
    <main id="pinkie-study-desk"><div class="rail-foot"></div></main>
    <button id="outside">Outside</button>
  `;
  const panel = document.createElement("aside");
  panel.id = "pinkie-desk-chat";
  const input = document.createElement("textarea");
  const fold = document.createElement("button");
  panel.append(input, fold);
  fold.addEventListener("click", () => split.close());
  let open = false;
  const desk = {
    request: async () => {
      throw new Error("Unexpected request");
    },
    conversationKey: () => "synthetic",
    go: () => {},
    hasChat: () => open,
    toggleChat: (force = !open) => {
      open = force;
      if (open) {
        panel.hidden = false;
        document.body.append(panel);
      } else if (onClose) {
        onClose(panel);
      } else {
        panel.remove();
      }
    },
  };
  split = createDeskSplitController({ desk: () => desk });
  const button = document.querySelector<HTMLButtonElement>(".rail-foot [data-desk-split]")!;
  const outside = document.querySelector<HTMLButtonElement>("#outside")!;
  button.click();
  expect(document.activeElement).toBe(input);
  expect(button.getAttribute("aria-pressed")).toBe("true");
  return { button, input, fold, outside };
}

function pressCmdJ(target: HTMLElement, extra?: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    code: "KeyJ",
    metaKey: true,
    ...extra,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("study desk chat card focus", () => {
  it("returns focus from a removed chat input to its own rail button on Cmd+J", () => {
    const { input, button } = mountDesk();
    expect(pressCmdJ(input)).toBe(true);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(document.activeElement).toBe(button);
    expect(pressCmdJ(button)).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  it("returns focus without scrolling the desk when Cmd+J removes the card", () => {
    const { input, button } = mountDesk();
    const focus = vi.spyOn(button, "focus");
    expect(pressCmdJ(input)).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(button);
  });

  it("returns focus from the fold button when the side card is hidden in place", () => {
    const { button, fold } = mountDesk((panel) => {
      panel.hidden = true;
    });
    fold.focus();
    fold.click();
    expect(document.activeElement).toBe(button);
  });

  it("does not move focus if the host leaves the control visible", () => {
    const { input } = mountDesk(() => {});
    pressCmdJ(input);
    expect(document.activeElement).toBe(input);
  });

  it("keeps focus outside the card when Cmd+J closes it", () => {
    const { button, outside } = mountDesk();
    outside.focus();
    expect(pressCmdJ(outside)).toBe(true);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(document.activeElement).toBe(outside);
  });

  it("respects a new focus destination chosen by the host while closing", () => {
    const { input, outside } = mountDesk((panel) => {
      panel.remove();
      outside.focus();
    });
    pressCmdJ(input);
    expect(document.activeElement).toBe(outside);
  });

  it("does not steal focus if the host moves the same input out of the hidden card", () => {
    const { input } = mountDesk((panel) => {
      panel.hidden = true;
      document.body.append(input);
      input.focus();
    });
    pressCmdJ(input);
    expect(document.activeElement).toBe(input);
  });

  it("leaves an unrelated lost focus alone", () => {
    const { outside } = mountDesk((panel) => {
      panel.remove();
      outside.remove();
    });
    outside.focus();
    pressCmdJ(outside);
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps the card and input focus on repeated or modified shortcuts", () => {
    const { input, button } = mountDesk();
    expect(pressCmdJ(input, { repeat: true })).toBe(false);
    expect(pressCmdJ(input, { shiftKey: true })).toBe(false);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(input);
  });
});
