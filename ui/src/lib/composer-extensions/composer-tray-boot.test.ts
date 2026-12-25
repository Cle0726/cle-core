/* @vitest-environment jsdom */

// K6 composer-tray boot: native replacement for laolao-composer-tray.js.
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderComposerResearchButton } from "../../pages/chat/components/chat-composer.ts";
import { installComposerTray } from "./composer-tray-boot.ts";
import { rowsFor, type TrayController } from "./tray.ts";

let tray: TrayController | null = null;

function composer(): { input: HTMLElement; actions: HTMLElement } {
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  const actions = document.createElement("div");
  actions.className = "agent-chat__composer-actions";
  input.append(actions);
  document.body.append(input);
  return { input, actions };
}

function trayButtons(actions: HTMLElement): HTMLElement[] {
  return Array.from(actions.querySelectorAll<HTMLElement>(":scope > .pinkie-tray-btn"));
}

// The unit project runs with `isolate: false`, so other files can leave the
// shared jsdom root marked; start every case from a clean document.
beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-tray");
});

afterEach(() => {
  tray?.dispose();
  tray = null;
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-tray");
});

function keyboardFixture() {
  const { actions } = composer();
  const before = document.createElement("button");
  const after = document.createElement("button");
  document.body.prepend(before);
  document.body.append(after);
  for (const className of [
    "pinkie-chip--web",
    "laolao-research-btn",
    "laolao-web-gpt-collab",
    "chat-open-split-view",
  ]) {
    const button = document.createElement("button");
    button.className = className;
    if (className === "laolao-research-btn") {
      button.disabled = true;
    }
    actions.append(button);
  }
  tray = installComposerTray(window as unknown as Record<string, unknown>);
  tray?.mount();
  const anchor = trayButtons(actions)[0]!;
  anchor.focus();
  // Pointer opening retains focus on the trigger.
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  const menu = document.querySelector<HTMLElement>(".pinkie-tray")!;
  const item = (key: string) =>
    menu.querySelector<HTMLButtonElement>(`[data-key="${key}"] .pinkie-tray__item`)!;
  const more = menu.querySelector<HTMLButtonElement>(".pinkie-tray__more")!;
  return { anchor, before, after, menu, item, more };
}

function press(target: EventTarget, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event;
}

describe("installComposerTray", () => {
  it("omits unavailable side-by-side but keeps its disabled standalone control", () => {
    const { input, actions } = composer();
    const button = document.createElement("button");
    button.className = "pinkie-sbs-toggle";
    button.disabled = true;
    actions.append(button);
    const host = window as unknown as { Pinkie?: unknown };
    const previous = host.Pinkie;
    try {
      host.Pinkie = { sideBySide: { supported: () => false } };
      expect(rowsFor(input).map((row) => row.key)).not.toContain("sidebyside");
      expect(button.isConnected && button.disabled).toBe(true);
      host.Pinkie = { sideBySide: { supported: () => true } };
      expect(rowsFor(input).map((row) => row.key)).toContain("sidebyside");
    } finally {
      if (previous === undefined) {
        delete host.Pinkie;
      } else {
        host.Pinkie = previous;
      }
    }
  });

  it("stays inert while the legacy injection owns __pinkieComposerTray", () => {
    const { actions } = composer();
    expect(installComposerTray({ document, __pinkieComposerTray: {} })).toBeNull();
    expect(trayButtons(actions)).toHaveLength(0);
    expect(document.documentElement.hasAttribute("data-pinkie-tray")).toBe(false);
  });

  it("publishes only the existing tray contract and refuses duplicate ownership", () => {
    const { actions } = composer();
    const target = window as unknown as Record<string, unknown>;
    const legacyKey = "__pinkieComposerTray";
    tray = installComposerTray(target);
    const api = Reflect.get(target, legacyKey);
    expect(Object.keys(api).toSorted()).toEqual(["close", "forwards", "mount", "rows"]);
    expect(installComposerTray(target)).toBeNull();
    expect(trayButtons(actions)).toHaveLength(1);
    tray?.dispose();
    tray = null;
    expect(Object.hasOwn(target, legacyKey)).toBe(false);
  });

  it("prepends one tray button per composer and marks the root", () => {
    const { actions } = composer();
    const send = document.createElement("button");
    actions.append(send);
    tray = installComposerTray(window as unknown as Record<string, unknown>);
    tray?.mount();
    const buttons = trayButtons(actions);
    expect(buttons).toHaveLength(1);
    expect(actions.firstElementChild).toBe(buttons[0]);
    expect(buttons[0]?.getAttribute("aria-haspopup")).toBe("menu");
    expect(buttons[0]?.textContent).toContain("工具");
    expect(document.documentElement.getAttribute("data-pinkie-tray")).toBe("1");
  });

  it("does not mark the root on a page without a composer", () => {
    tray = installComposerTray(window as unknown as Record<string, unknown>);
    expect(document.documentElement.hasAttribute("data-pinkie-tray")).toBe(false);
  });

  it("re-mounts on the 1s poll and stops polling after dispose", () => {
    vi.useFakeTimers();
    const { actions } = composer();
    tray = installComposerTray(window as unknown as Record<string, unknown>);
    trayButtons(actions).forEach((button) => button.remove());
    vi.advanceTimersByTime(1000);
    expect(trayButtons(actions)).toHaveLength(1);
    tray?.dispose();
    tray = null;
    trayButtons(actions).forEach((button) => button.remove());
    vi.advanceTimersByTime(3000);
    expect(trayButtons(actions)).toHaveLength(0);
  });

  it("moves ArrowUp from the pointer-open trigger to the last enabled row, and wraps", () => {
    const { anchor, item } = keyboardFixture();
    expect(document.activeElement).toBe(anchor);
    expect(press(anchor, "ArrowUp").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(item("split"));
    press(item("split"), "ArrowDown");
    expect(document.activeElement).toBe(item("web"));
    press(item("web"), "ArrowDown");
    expect(document.activeElement).toBe(item("webgpt"));
  });

  it("moves from the management button using its containing row", () => {
    const { more, item } = keyboardFixture();
    more.focus();
    press(more, "ArrowDown");
    expect(document.activeElement).toBe(item("split"));
    more.focus();
    press(more, "ArrowUp");
    expect(document.activeElement).toBe(item("web"));
  });

  it.each([false, true])(
    "closes at the Tab boundary without consuming the key (reverse=%s)",
    (shiftKey) => {
      const { anchor, menu, item } = keyboardFixture();
      const edge = item(shiftKey ? "web" : "split");
      edge.focus();
      expect(press(edge, "Tab", { shiftKey }).defaultPrevented).toBe(false);
      expect(menu.isConnected).toBe(false);
      expect(anchor.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(anchor);
    },
  );

  it("closes on external focus without stealing it; interior Tab and IME keys leave the menu open", () => {
    const { anchor, after, menu, item } = keyboardFixture();
    item("web").focus();
    expect(press(item("web"), "Tab").defaultPrevented).toBe(false);
    expect(menu.isConnected).toBe(true);
    expect(press(item("web"), "Escape", { isComposing: true }).defaultPrevented).toBe(false);
    expect(menu.isConnected).toBe(true);
    after.focus();
    expect(menu.isConnected).toBe(false);
    expect(document.activeElement).toBe(after);
    expect(anchor.getAttribute("aria-expanded")).toBe("false");
  });

  it("collects the native research switch and split view, skipping switches not on the page", () => {
    const { input, actions } = composer();
    const researchHost = document.createElement("span");
    actions.append(researchHost);
    render(
      renderComposerResearchButton({ armed: true, busy: false, onToggle: async () => null }),
      researchHost,
    );
    const split = document.createElement("button");
    split.className = "chat-open-split-view";
    input.append(split);
    tray = installComposerTray(window as unknown as Record<string, unknown>);
    const rows = tray?.rows(input) ?? [];
    expect(rows.map((row) => row.key)).toEqual(["research", "split"]);
    expect(rows[0]).toMatchObject({ key: "research", kind: "switch", on: true });
    expect(rows[1]).toMatchObject({ key: "split", kind: "switch", on: false });
  });
});

describe("renderComposerResearchButton", () => {
  it("paints the injection's class, label and titles", () => {
    const host = document.createElement("div");
    const view = { busy: false, onToggle: async () => null };
    render(renderComposerResearchButton({ ...view, armed: false }), host);
    const button = host.querySelector<HTMLButtonElement>("button.laolao-research-btn");
    expect(button?.classList.contains("is-on")).toBe(false);
    expect(button?.getAttribute("aria-pressed")).toBe("false");
    expect(button?.getAttribute("aria-label")).toBe("深度研究");
    expect(button?.title).toBe("深度研究：查资料、交叉核对，写成带来源的报告");
    expect(button?.querySelector(".laolao-research-btn__spark")).not.toBeNull();
    render(renderComposerResearchButton({ ...view, armed: true, busy: true }), host);
    expect(button?.classList.contains("is-on")).toBe(true);
    expect(button?.title).toBe("下一条消息会做深度研究（再点一下取消）");
    expect(button?.disabled).toBe(true);
  });

  it("focuses the composer textarea after arming", async () => {
    const { input, actions } = composer();
    const textarea = document.createElement("textarea");
    input.append(textarea);
    render(
      renderComposerResearchButton({ armed: false, busy: false, onToggle: async () => true }),
      actions,
    );
    actions.querySelector<HTMLButtonElement>(".laolao-research-btn")?.click();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(document.activeElement).toBe(textarea);
  });

  it("renders nothing without research props", () => {
    const host = document.createElement("div");
    render(renderComposerResearchButton(undefined), host);
    expect(host.querySelector("button")).toBeNull();
  });
});
