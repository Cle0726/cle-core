import { nothing, render } from "lit";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { installComposerDock } from "../../lib/composer-extensions/composer-dock-boot.ts";
import { renderRunStatusBar } from "./run-status-bar.ts";
import { describeRunStatus, layoutFor } from "./run-status-describe.ts";
import { createRunStatusRuntime } from "./run-status-runtime.ts";
import layoutCss from "../../styles/chat/layout.css?raw";
import runCss from "../../styles/chat/run-status.css?raw";

it.each(["light", "dark"])(
  "restores the narrow run-status trigger after body Escape in %s",
  async (theme) => {
    const html = document.documentElement;
    const mode = html.getAttribute("data-laolao-mode");
    const oldTheme = html.getAttribute("data-theme-mode");
    const style = document.createElement("style");
    style.textContent = runCss.replace(/^@import[^;]+;/gm, "");
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    shell.style.cssText = "position:relative;width:390px;margin-top:200px";
    const container = document.createElement("div");
    container.className = "pinkie-run-native-container";
    shell.append(container);
    document.head.append(style);
    document.body.append(shell);
    html.setAttribute("data-laolao-mode", "metre");
    html.setAttribute("data-theme-mode", theme);
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const action = vi.fn();
    try {
      render(renderRunStatusBar(view, action), container);
      const section = container.querySelector<HTMLElement>(".pk-run")!;
      const dot = container.querySelector<HTMLButtonElement>(".pk-run__dot")!;
      const body = section.querySelector<HTMLElement>(".pk-run__body")!;
      expect(container.getBoundingClientRect().width).toBe(390);
      expect(section.getAttribute("aria-label")).toBe("运行进度");
      expect(getComputedStyle(dot).display).toBe("grid");
      await page.getByRole("button", { name: "看看在做什么", exact: true }).click();
      expect(dot.getAttribute("aria-expanded")).toBe("true");
      expect(getComputedStyle(body).visibility).toBe("visible");
      dot.blur();
      expect(document.activeElement).toBe(document.body);
      await userEvent.keyboard("{Escape}");
      expect(dot.getAttribute("aria-expanded")).toBe("false");
      expect(getComputedStyle(body).visibility).toBe("hidden");
      expect(document.activeElement).toBe(dot);
      expect(action).not.toHaveBeenCalled();
    } finally {
      render(nothing, container);
      style.remove();
      shell.remove();
      for (const [name, value] of [
        ["data-laolao-mode", mode],
        ["data-theme-mode", oldTheme],
      ]) {
        if (value === null) {
          html.removeAttribute(name!);
        } else {
          html.setAttribute(name!, value!);
        }
      }
    }
  },
);

it("does not reserve an empty native grid row in non-Metre modes or beside a retained owner", () => {
  const html = document.documentElement;
  const savedMode = html.getAttribute("data-laolao-mode");
  const key = "__pinkieRunStatus";
  const host = window as Window & { [key]?: unknown };
  const previous = host[key];
  const style = document.createElement("style");
  style.textContent = [layoutCss, runCss].join("\n").replace(/^@import[^;]+;/gm, "");
  const shell = document.createElement("div");
  shell.className = "agent-chat__composer-shell";
  shell.style.width = "314px";
  const wrapper = document.createElement("div");
  wrapper.className = "pinkie-run-native-container";
  const input = document.createElement("div");
  input.style.height = "88px";
  shell.append(wrapper, input);
  document.head.append(style);
  document.body.append(shell);
  const view = describeRunStatus({
    now: 2000,
    live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
  });
  try {
    html.setAttribute("data-laolao-mode", "chat");
    render(renderRunStatusBar(view, vi.fn()), wrapper);
    expect(wrapper.hidden).toBe(true);
    expect(wrapper.querySelector(".pk-run")).toBeNull();
    expect(shell.getBoundingClientRect().height - input.getBoundingClientRect().height).toBe(0);

    html.setAttribute("data-laolao-mode", "metre");
    host[key] = {
      state: null,
      describe: describeRunStatus,
      layoutFor,
      refresh: vi.fn(async () => {}),
      render: vi.fn(),
      verifyAlive: vi.fn(async () => {}),
    };
    render(renderRunStatusBar(view, vi.fn()), wrapper);
    expect(getComputedStyle(shell).rowGap).toBe("6px");
    expect(wrapper.getBoundingClientRect().height).toBe(0);
    // The actual composer layout used to add a second 6px grid track even
    // though the native fragment returned nothing.
    expect(shell.getBoundingClientRect().height - input.getBoundingClientRect().height).toBe(0);
    expect(wrapper.hidden).toBe(true);
    delete host[key];
    render(renderRunStatusBar(view, vi.fn()), wrapper);
    expect(wrapper.hidden).toBe(false);
    expect(wrapper.querySelector(".pinkie-run-native")).not.toBeNull();
  } finally {
    render(nothing, wrapper);
    style.remove();
    shell.remove();
    if (savedMode === null) {
      html.removeAttribute("data-laolao-mode");
    } else {
      html.setAttribute("data-laolao-mode", savedMode);
    }
    if (previous === undefined) {
      delete host[key];
    } else {
      host[key] = previous;
    }
  }
});

it("suppresses the native run bar outside Metre and shows it in Metre without composer dock reserve", async () => {
  const html = document.documentElement;
  const mode = html.getAttribute("data-laolao-mode");
  const style = document.createElement("style");
  style.textContent = [layoutCss, runCss].join("\n").replace(/^@import[^;]+;/gm, "");
  const pane = Object.assign(
    document.createElementNS("urn:run-status-fixture", "openclaw-chat-pane"),
    { active: true },
  );
  const shell = document.createElement("div");
  shell.className = "agent-chat__composer-shell";
  shell.style.cssText = "width:314px;position:relative;margin-top:240px";
  const wrapper = document.createElement("div");
  wrapper.className = "pinkie-run-native-container";
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  input.style.height = "88px";
  shell.append(wrapper, input);
  pane.append(shell);
  document.head.append(style);
  document.body.append(pane);
  html.setAttribute("data-laolao-mode", "chat");
  const dock = installComposerDock();
  expect(dock).not.toBeNull();
  const runtime = createRunStatusRuntime({
    request: async (method) => (method === "pinkie.run.status" ? { active: true } : null),
    onChange: () => {},
    isActive: () => true,
  });
  try {
    await runtime.selectSession("agent:main:one");
    runtime.event(
      {
        event: "agent",
        payload: {
          sessionKey: "agent:main:one",
          stream: "tool",
          data: { phase: "start", name: "ask_user", args: { question: "继续执行这个测试吗？" } },
        },
      },
      1000,
    );
    const view = runtime.view(2000);
    expect(view.visible).toBe(true);
    render(renderRunStatusBar(view, vi.fn()), wrapper);
    expect(wrapper.hidden).toBe(true);
    expect(wrapper.querySelector(".pinkie-run-native")).toBeNull();
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(false);

    html.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    render(renderRunStatusBar(view, vi.fn()), wrapper);
    const run = wrapper.querySelector<HTMLElement>(".pinkie-run-native")!;
    expect(run).not.toBeNull();
    expect(wrapper.hidden).toBe(false);
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(false);
    expect(run.dataset.layout).toBeUndefined();
    expect(wrapper.getBoundingClientRect().height).toBe(34);

    html.setAttribute("data-laolao-mode", "chat");
    window.dispatchEvent(new Event("laolao:modechange"));
    render(renderRunStatusBar(view, vi.fn()), wrapper);
    expect(wrapper.hidden).toBe(true);
    expect(wrapper.querySelector(".pinkie-run-native")).toBeNull();
    expect(shell.hasAttribute("data-pinkie-composer-dock")).toBe(false);
  } finally {
    render(nothing, wrapper);
    runtime.dispose();
    dock?.dispose();
    style.remove();
    pane.remove();
    if (mode === null) {
      html.removeAttribute("data-laolao-mode");
    } else {
      html.setAttribute("data-laolao-mode", mode);
    }
  }
});
