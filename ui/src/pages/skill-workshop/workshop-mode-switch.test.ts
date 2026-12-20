/* @vitest-environment jsdom */
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import "./skill-workshop-page.ts";

const modeKey = "openclaw:control-ui:skill-workshop-mode:v1";
const subscribe = () => () => {};

async function mount() {
  const host = document.createElement("div");
  const provider = new ContextProvider(host, { context: applicationContext });
  provider.setValue({
    gateway: { snapshot: { connected: false }, subscribe },
    config: { current: { assistantIdentity: { name: "Fixture" } }, subscribe },
    agentSelection: { subscribe },
    agentIdentity: { get: () => null, subscribe },
  } as unknown as ApplicationContext);
  const page = document.createElement("openclaw-skill-workshop-page") as LitElement;
  host.append(page);
  document.body.append(host);
  await page.updateComplete;
  const [board, today] = page.querySelectorAll<HTMLButtonElement>(".sw-mode-switch [role=tab]");
  if (!board || !today) {
    throw new Error("Missing workshop mode tabs");
  }
  return { page, board, today };
}

function key(target: HTMLElement, value: string, init?: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", {
    key: value,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  document.body.replaceChildren();
  localStorage.removeItem(modeKey);
});

describe("Skill Workshop view switcher", () => {
  it("only tabs to the selected mode and uses Left/Right and Home/End to switch modes", async () => {
    const { page, board, today } = await mount();
    expect(today.tabIndex).toBe(0);
    expect(board.tabIndex).toBe(-1);
    today.focus();

    expect(key(today, "ArrowRight").defaultPrevented).toBe(true);
    await page.updateComplete;
    expect(document.activeElement).toBe(board);
    expect(board.getAttribute("aria-selected")).toBe("true");
    expect(today.getAttribute("aria-selected")).toBe("false");
    expect([board.tabIndex, today.tabIndex]).toEqual([0, -1]);
    const panel = page.querySelector(".sw-view");
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    expect(panel?.getAttribute("aria-labelledby")).toBe(board.id);
    expect(panel?.id).toBe(board.getAttribute("aria-controls"));
    expect(panel?.getAttribute("data-mode")).toBe("board");

    key(board, "End");
    await page.updateComplete;
    expect(document.activeElement).toBe(today);
    expect(panel?.getAttribute("data-mode")).toBe("today");
    key(today, "Home");
    await page.updateComplete;
    expect(document.activeElement).toBe(board);
    key(board, "ArrowLeft");
    await page.updateComplete;
    expect(document.activeElement).toBe(today);
    expect(panel?.getAttribute("aria-labelledby")).toBe(today.id);
  });

  it("ignores IME, modified and repeated keys rather than changing the selected view", async () => {
    const { page, today } = await mount();
    today.focus();
    for (const init of [{ isComposing: true }, { ctrlKey: true }, { repeat: true }]) {
      key(today, "ArrowRight", init);
    }
    await page.updateComplete;
    expect(today.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(today);
    expect(key(today, "Tab").defaultPrevented).toBe(false);
  });
});
