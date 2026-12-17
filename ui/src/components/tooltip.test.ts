/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./tooltip.ts";

type Tip = HTMLElement & { content: string; updateComplete: Promise<boolean> };

let root: HTMLElement;

function popup() {
  return document.querySelector<HTMLElement>(".openclaw-tooltip[role=tooltip]");
}

async function mount(content = "Expand sidebar", refs: string | null = "note", parent = root) {
  const tip = document.createElement("openclaw-tooltip") as Tip;
  tip.content = content;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Example";
  if (refs !== null) {
    button.setAttribute("aria-describedby", refs);
  }
  tip.append(button);
  parent.append(tip);
  await tip.updateComplete;
  return { tip, button, description: () => button.getAttribute("aria-describedby") };
}

function escape(button: HTMLButtonElement) {
  button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

describe("openclaw-tooltip descriptions", () => {
  beforeEach(() => {
    root = document.createElement("div");
    for (const id of ["note", "extra"]) {
      const hint = document.createElement("span");
      hint.id = id;
      hint.textContent = id;
      root.append(hint);
    }
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    document
      .querySelectorAll(".openclaw-tooltip[role=tooltip]")
      .forEach((portal) => portal.remove());
    vi.useRealTimers();
  });

  it("refreshes an already open description in place when its localized text arrives", async () => {
    const { tip, button, description } = await mount();
    button.focus();
    const portal = popup();
    expect(portal?.textContent).toBe("Expand sidebar");
    expect(description()).toBe(`note ${portal?.id}`);

    tip.content = "展开侧边栏";
    await tip.updateComplete;
    expect(popup()).toBe(portal);
    expect(portal?.textContent).toBe("展开侧边栏");
    expect(description()).toBe(`note ${portal?.id}`);
    expect(document.activeElement).toBe(button);
  });

  it("closes on blank content without reopening or moving focus on a later update", async () => {
    const { tip, button, description } = await mount();
    button.focus();
    expect(popup()).not.toBeNull();
    tip.content = "  ";
    await tip.updateComplete;
    expect(popup()).toBeNull();
    expect(description()).toBe("note");
    tip.content = "New help";
    await tip.updateComplete;
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(button);
    button.blur();
    button.focus();
    expect(popup()?.textContent).toBe("New help");
  });

  it("leaves the host's description alone when blank content never opens a portal", async () => {
    const { button, description } = await mount("");
    button.focus();
    expect(popup()).toBeNull();
    button.blur();
    expect(description()).toBe("note");
  });

  it.each([null, "", "note", "note  extra"])(
    "restores %j once across Escape, blur and detach",
    async (refs) => {
      const { button, tip, description } = await mount("Help", refs);
      button.focus();
      expect(popup()).not.toBeNull();
      escape(button);
      expect(document.activeElement).toBe(button);
      expect(popup()).toBeNull();
      expect(description()).toBe(refs);
      escape(button);
      button.blur();
      tip.remove();
      expect(description()).toBe(refs);
    },
  );

  it("removes just the portal id from the current token list on detach", async () => {
    const { button, tip, description } = await mount();
    button.focus();
    const id = popup()?.id;
    expect(id).toBeTruthy();
    button.setAttribute("aria-describedby", `extra\t${id} note`);
    tip.remove();
    expect(description()).toBe("extra note");
    expect(popup()).toBeNull();
  });

  it("does not split a host id containing a non-breaking space", async () => {
    const { button, description } = await mount();
    const hint = document.createElement("span");
    hint.id = "extra\u00a0note";
    hint.textContent = "Combined";
    root.append(hint);
    button.focus();
    const id = popup()?.id;
    expect(id).toBeTruthy();
    button.setAttribute("aria-describedby", `${id} ${hint.id}`);
    button.blur();
    expect(description()).toBe(hint.id);
  });

  it.each([null, "extra"])("does not undo a host replacement (%j) while open", async (refs) => {
    const { button, description } = await mount();
    button.focus();
    if (refs === null) {
      button.removeAttribute("aria-describedby");
    } else {
      button.setAttribute("aria-describedby", refs);
    }
    button.blur();
    expect(description()).toBe(refs);
  });

  it("treats a removed content attribute as empty on the next focus as well", async () => {
    const { tip, button, description } = await mount();
    tip.setAttribute("content", "Help");
    await tip.updateComplete;
    button.focus();
    expect(popup()?.textContent).toBe("Help");
    tip.removeAttribute("content");
    await tip.updateComplete;
    expect(popup()).toBeNull();
    button.blur();
    button.focus();
    expect(popup()).toBeNull();
    expect(description()).toBe("note");
  });

  it("keeps one portal if focus arrives while the same trigger is hovered", async () => {
    vi.useFakeTimers();
    const { button, description } = await mount();
    button.dispatchEvent(new MouseEvent("pointermove"));
    vi.advanceTimersByTime(0);
    const portal = popup();
    expect(portal).not.toBeNull();
    button.focus();
    expect(document.querySelectorAll(".openclaw-tooltip[role=tooltip]")).toHaveLength(1);
    expect(popup()).toBe(portal);
    escape(button);
    expect(popup()).toBeNull();
    expect(description()).toBe("note");
  });

  it("delays hover again when the provider's warm interval ends", async () => {
    vi.useFakeTimers();
    const provider = document.createElement("openclaw-tooltip-provider");
    root.append(provider);
    const { button, description } = await mount("Next", "note", provider);
    button.focus();
    button.blur();
    vi.advanceTimersByTime(300);
    button.dispatchEvent(new MouseEvent("pointermove"));
    vi.advanceTimersByTime(149);
    expect(popup()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(popup()?.textContent).toBe("Next");
    button.dispatchEvent(new MouseEvent("pointerleave"));
    expect(description()).toBe("note");
  });

  it("keeps provider hover timing and its warm, no-delay handoff", async () => {
    vi.useFakeTimers();
    const provider = document.createElement("openclaw-tooltip-provider");
    root.append(provider);
    const first = await mount("First", "note", provider);
    const second = await mount("Second", "extra", provider);
    first.button.dispatchEvent(new MouseEvent("pointermove"));
    vi.advanceTimersByTime(149);
    expect(popup()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(popup()?.textContent).toBe("First");
    first.tip.content = "Updated";
    await first.tip.updateComplete;
    expect(popup()?.textContent).toBe("Updated");
    second.button.dispatchEvent(new MouseEvent("pointermove"));
    vi.advanceTimersByTime(0);
    expect(popup()?.textContent).toBe("Second");
    expect(first.description()).toBe("note");
    second.button.dispatchEvent(new MouseEvent("pointerleave"));
    expect(popup()).toBeNull();
    expect(second.description()).toBe("extra");
  });
});
