/// <reference types="vite/client" />
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { GatewaySessionRow } from "../api/types.ts";
import { DOM_WATCH_API } from "../lib/dom-watch/dom-watch-boot.ts";
import "../styles.css";
import "../styles/skin-theme.css";
import "../styles/skin-ui-subtraction.css";
import "./app-sidebar.ts";
import.meta.glob("../styles/boot/*.css", { eager: true });

type FixtureSidebar = HTMLElement & {
  context: unknown;
  gatewayClient: unknown;
  stopSessionsSubscription: () => void;
  connected: boolean;
  sessionKey: string;
  activeRouteId: string;
  updateComplete: Promise<unknown>;
};

const stateKey = "laolao.sidebar.v2.chat";
const project = "一个很长的测试项目名称用于窄屏溢出复现";
const folder = "C:/offline-fixture/a-very-long-synthetic-project-folder-example";
const host = window as unknown as Record<string, unknown>;
let shell: HTMLElement | null = null;
let previousState: string | null = null;
let previousPinkie: unknown;
const previousAttributes = new Map<string, string | null>();

function expectHit(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  expect(box.width, element.textContent ?? "").toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(innerWidth + 0.5);
  expect(box.top).toBeGreaterThanOrEqual(0);
  expect(box.bottom).toBeLessThanOrEqual(innerHeight + 0.5);
  expect(
    element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    element.textContent ?? "",
  ).toBe(true);
}

afterEach(() => {
  shell?.remove();
  shell = null;
  if (previousState === null) {
    localStorage.removeItem(stateKey);
  } else {
    localStorage.setItem(stateKey, previousState);
  }
  host.Pinkie = previousPinkie;
  for (const [attribute, previous] of previousAttributes) {
    if (previous === null) {
      document.documentElement.removeAttribute(attribute);
    } else {
      document.documentElement.setAttribute(attribute, previous);
    }
  }
  previousAttributes.clear();
});

it.each([320, 390, 820].flatMap((width) => [false, true].map((dark) => ({ width, dark }))))(
  "keeps managed sidebar controls and cleanup dialog reachable at $width px, dark=$dark",
  async ({ width, dark }) => {
    await page.viewport(width, 580);
    for (const attribute of ["data-laolao-mode", "data-theme-mode", "data-pinkie-night"]) {
      previousAttributes.set(attribute, document.documentElement.getAttribute(attribute));
    }
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    document.documentElement.setAttribute("data-theme-mode", dark ? "dark" : "light");
    document.documentElement.toggleAttribute("data-pinkie-night", dark);
    previousPinkie = host.Pinkie;
    host.Pinkie = { domWatch: DOM_WATCH_API };
    previousState = localStorage.getItem(stateKey);
    localStorage.setItem(
      stateKey,
      JSON.stringify({
        pins: [],
        projects: { [project]: ["agent:main:project-session"] },
        projectFolders: { [project]: folder },
        collapsed: {},
      }),
    );

    shell = document.createElement("div");
    shell.className = "shell shell--chat shell--nav-drawer-open";
    shell.innerHTML =
      '<header class="topbar">Fixture</header><div class="shell-nav"></div><main class="content">Synthetic sidebar fixture</main>';
    const sidebar = document.createElement("openclaw-app-sidebar") as unknown as FixtureSidebar;
    const row = (name: string, extra: Partial<GatewaySessionRow> = {}): GatewaySessionRow => ({
      key: "agent:main:" + name,
      label: name,
      kind: "direct",
      updatedAt: Date.now(),
      ...extra,
    });
    const active = [
      row("current"),
      row("pinned", { pinned: true }),
      row("plain"),
      row("project-session"),
    ];
    const request = vi.fn(async (method: string) => {
      if (method === "sessions.list") {
        return { sessions: active };
      }
      if (method === "pinkie.session.search") {
        return {
          results: [
            {
              key: "agent:main:plain",
              title: "匹配会话",
              snippet: "会话 命中",
              hitRanges: [[3, 5]],
            },
            { key: "agent:other:foreign", title: "其他模式" },
          ],
        };
      }
      return {};
    });
    const remove = vi.fn(async () => true);
    const setSessionKey = vi.fn();
    const patch = vi.fn();
    sidebar.context = {
      basePath: "",
      agents: { state: { agentsList: null } },
      agentSelection: { state: { selectedId: "main" } },
      gateway: {
        snapshot: { sessionKey: "agent:main:current", hello: null },
        setSessionKey,
      },
      sessions: { patch, delete: remove },
    };
    sidebar.stopSessionsSubscription = () => {};
    sidebar.gatewayClient = { request };
    sidebar.connected = true;
    sidebar.sessionKey = "agent:main:current";
    sidebar.activeRouteId = "chat";
    shell.querySelector(".shell-nav")!.append(sidebar);
    document.body.append(shell);
    await expect
      .poll(() => sidebar.querySelectorAll(".laolao-project .laolao-group__head button").length)
      .toBe(6);
    const controls = [
      ...sidebar.querySelectorAll<HTMLButtonElement>(".laolao-session-controls button"),
    ];
    expect(controls).toHaveLength(4);
    controls.forEach(expectHit);
    const heading = sidebar.querySelector<HTMLElement>(".laolao-project .laolao-group__head")!;
    expect(heading.getBoundingClientRect().height).toBeLessThanOrEqual(32.5);
    heading.querySelectorAll<HTMLButtonElement>("button").forEach(expectHit);
    expect(sidebar.querySelector<HTMLElement>(".laolao-project__path")?.title).toBe(folder);

    const searchTrigger = page.getByRole("button", { name: "搜索", exact: true });
    await searchTrigger.click();
    const input = page.getByRole("searchbox", { name: "搜索当前模式的会话和聊天内容" });
    const archived = page.getByRole("checkbox", { name: "包含已归档会话" });
    await expect.element(input).toHaveFocus();
    await input.fill("命中");
    const result = page.getByRole("option", { name: "打开会话：匹配会话" });
    await expect.element(result).toBeVisible();
    expect(request).toHaveBeenCalledWith("pinkie.session.search", {
      agentId: "main",
      mode: "chat",
      query: "命中",
      includeArchived: false,
      limit: 30,
    });
    expectHit(input.element() as HTMLElement);
    expectHit(result.element() as HTMLElement);
    await userEvent.tab();
    await expect.element(archived).toHaveFocus();
    await userEvent.tab();
    await expect.element(result).toHaveFocus();
    await userEvent.tab();
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector(".pinkie-session-search-dialog")).toBeNull();
    await expect.element(searchTrigger).toHaveFocus();

    const trigger = page.getByRole("button", { name: "一键清理会话记录", exact: true });
    await trigger.click();
    const dialog = sidebar.querySelector<HTMLDialogElement>("[data-k6-cleanup-dialog]")!;
    await expect.poll(() => dialog.matches(":modal")).toBe(true);
    const mask = dialog.getBoundingClientRect();
    expect(Math.round(mask.left)).toBe(0);
    expect(Math.round(mask.top)).toBe(0);
    expect(Math.round(mask.width)).toBe(width);
    expect(Math.round(mask.height)).toBe(580);
    const cancel = page.getByRole("button", { name: "取消", exact: true });
    const confirm = page.getByRole("button", { name: "确认清理", exact: true });
    expectHit(cancel.element() as HTMLElement);
    expectHit(confirm.element() as HTMLElement);
    await expect.element(cancel).toHaveFocus();
    await userEvent.tab();
    await expect.element(confirm).toHaveFocus();
    await userEvent.tab();
    await expect.element(cancel).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => Boolean(sidebar.querySelector("[data-k6-cleanup-dialog]"))).toBe(false);
    await expect.element(trigger).toHaveFocus();
    expect(remove).not.toHaveBeenCalled();

    // The retained Workbench's reference folder may use its own read-only validator.
    const referenceRequest = vi.fn(async (_method: string, _params?: unknown) => ({
      path: "/synthetic/reference-canonical",
    }));
    const listBridge = host.PinkieSessionList as {
      chooseFolder(path: string, validator: typeof referenceRequest): Promise<unknown>;
    };
    const chosen = listBridge.chooseFolder("/initial", referenceRequest);
    const pathInput = page.getByRole("textbox", { name: "项目文件夹完整路径" });
    await expect.element(pathInput).toHaveValue("/initial");
    await pathInput.fill(" /synthetic/reference ");
    await page.getByRole("button", { name: "使用这个文件夹" }).click();
    expect(await chosen).toEqual({
      path: "/synthetic/reference-canonical",
      name: "reference-canonical",
    });
    expect(referenceRequest).toHaveBeenCalledExactlyOnceWith("pinkie.project.validate", {
      path: "/synthetic/reference",
    });
    expect(request.mock.calls.some(([method]) => method === "pinkie.project.validate")).toBe(false);
    // Browser-native click detail, rather than an artificial event target.
    if (width === 820 && !dark) {
      const link = page.getByRole("link", { name: "plain", exact: true });
      const prompt = vi.spyOn(window, "prompt").mockReturnValue("renamed from sidebar");
      try {
        await link.dblClick();
        await expect.poll(() => patch.mock.calls.length).toBe(1);
        expect(patch).toHaveBeenCalledWith(
          "agent:main:plain",
          { label: "renamed from sidebar" },
          { agentId: "main" },
        );
        await new Promise((resolve) => {
          setTimeout(resolve, 250);
        });
        expect(setSessionKey).not.toHaveBeenCalled();
        await link.click();
        await expect.poll(() => setSessionKey.mock.calls.length).toBe(1);
        expect(setSessionKey).toHaveBeenCalledExactlyOnceWith("agent:main:plain");
      } finally {
        prompt.mockRestore();
      }
    }
  },
);
