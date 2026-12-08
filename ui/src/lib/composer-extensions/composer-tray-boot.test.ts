/* @vitest-environment jsdom */

// K6 composer-tray boot: native replacement for laolao-composer-tray.js.
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderComposerResearchButton } from "../../pages/chat/components/chat-composer.ts";
import { installComposerTray } from "./composer-tray-boot.ts";
import type { TrayController } from "./tray.ts";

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

describe("installComposerTray", () => {
  it("stays inert while the legacy injection owns __pinkieComposerTray", () => {
    const { actions } = composer();
    expect(installComposerTray({ document, __pinkieComposerTray: {} })).toBeNull();
    expect(trayButtons(actions)).toHaveLength(0);
    expect(document.documentElement.hasAttribute("data-pinkie-tray")).toBe(false);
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
