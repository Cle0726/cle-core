/* @vitest-environment jsdom */

// K6 laolao-memory.js migration: the native memory drawer keeps the
// injection's gateway calls, copy, two-step delete/clear and close rules.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MEMORY_DELETE_ARM_MS,
  MEMORY_NOT_READY,
  MEMORY_SEARCH_DEBOUNCE_MS,
  type MemoryDrawer,
  type MemoryRequest,
} from "./memory-drawer.ts";
import "./app-sidebar.ts";

const SESSION = "agent:chat:main";

type Call = { method: string; params: Record<string, unknown> };

function fakeGateway(records: Array<Record<string, unknown>> = []) {
  const calls: Call[] = [];
  let current = records;
  const request: MemoryRequest = async (method, params) => {
    calls.push({ method, params: params as Record<string, unknown> });
    if (method === "pinkie.memory.list") {
      return { records: current };
    }
    if (method === "pinkie.memory.clear") {
      const deleted = current.length;
      current = [];
      return { deleted };
    }
    return {};
  };
  return {
    calls,
    request,
    set: (next: Array<Record<string, unknown>>) => {
      current = next;
    },
  };
}

async function settle(el: MemoryDrawer) {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
    await el.updateComplete;
  }
}

async function mount(request: MemoryRequest | null, mode = "chat") {
  const el = document.createElement("openclaw-memory-drawer");
  el.request = request;
  el.sessionKey = SESSION;
  el.mode = mode;
  const onClose = vi.fn(() => el.remove());
  el.onClose = onClose;
  document.body.append(el);
  await settle(el);
  return { el, onClose };
}

function q<T extends Element = HTMLElement>(el: Element, selector: string): T {
  const found = el.querySelector<T>(selector);
  if (!found) {
    throw new Error(`missing ${selector}`);
  }
  return found;
}

function buttonByText(el: Element, text: string): HTMLButtonElement {
  const found = [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  if (!found) {
    throw new Error(`missing button ${text}`);
  }
  return found;
}

function type(el: Element, selector: string, value: string) {
  const input = q<HTMLInputElement | HTMLTextAreaElement>(el, selector);
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

const RECORD = {
  id: "m1",
  kind: "preference",
  key: "tone",
  text: "回答要简短",
  tags: ["语气", "风格"],
  pinned: true,
};

beforeEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("openclaw-memory-drawer", () => {
  it("lists the current mode's records with the injection copy", async () => {
    const gw = fakeGateway([RECORD]);
    const { el } = await mount(gw.request);
    expect(gw.calls[0]).toEqual({
      method: "pinkie.memory.list",
      params: { sessionKey: SESSION, query: "", limit: 300 },
    });
    expect(q(el, ".laolao-memory-title strong").textContent).toBe("唠嗑模式 · 记忆匣");
    expect(q(el, ".laolao-memory-title").textContent?.trim()).toBe("唠嗑模式 · 记忆匣");
    expect(q(el, ".laolao-memory-card__kind").textContent).toBe("偏好");
    expect(q(el, ".laolao-memory-card__meta").textContent).toContain("已置顶");
    expect(q(el, ".laolao-memory-card__text").textContent).toBe("回答要简短");
    expect(q(el, ".laolao-memory-status").textContent).toBe("1 条记忆");
    expect(q(el, ".laolao-memory-panel").getAttribute("aria-label")).toBe("当前模式的独立长期记忆");
    expect(q(el, ".laolao-memory-close").getAttribute("aria-label")).toBe("关闭记忆匣");
  });

  it("shows the empty state, the project note and the Metre wording", async () => {
    const project = await mount(fakeGateway([]).request, "project");
    expect(q(project.el, ".laolao-memory-empty").textContent?.trim()).toBe(
      "这个模式还没有长期记忆。重要偏好和稳定结论会留在这里。",
    );
    expect(q(project.el, ".laolao-memory-status").textContent).toBe("0 条记忆 · 当前项目独立");
    project.el.remove();
    const metre = await mount(fakeGateway([]).request, "metre");
    expect(q(metre.el, ".laolao-memory-title strong").textContent).toBe("Metre · 长期记忆");
    expect(q(metre.el, ".laolao-memory-close").getAttribute("aria-label")).toBe("关闭长期记忆");
  });

  it("reports a failed read and a missing gateway", async () => {
    const failing = await mount(async () => {
      throw new Error("读不到");
    });
    expect(q(failing.el, ".laolao-memory-status").textContent).toBe("读不到");
    expect(q(failing.el, ".laolao-memory-status").dataset.error).toBe("1");
    failing.el.remove();
    const offline = await mount(null);
    expect(q(offline.el, ".laolao-memory-status").textContent).toBe(MEMORY_NOT_READY);
  });

  it("debounces search by 180 ms", async () => {
    const gw = fakeGateway([]);
    const { el } = await mount(gw.request);
    vi.useFakeTimers();
    type(el, ".laolao-memory-search", "语");
    type(el, ".laolao-memory-search", "语气");
    vi.advanceTimersByTime(MEMORY_SEARCH_DEBOUNCE_MS - 1);
    expect(gw.calls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(gw.calls).toHaveLength(2);
    expect(gw.calls[1].params.query).toBe("语气");
  });

  it("adds a memory through the editor", async () => {
    const gw = fakeGateway([]);
    const { el } = await mount(gw.request);
    const editor = q(el, ".laolao-memory-editor");
    expect(editor.hidden).toBe(true);
    buttonByText(el, "＋ 新增").click();
    await settle(el);
    expect(editor.hidden).toBe(false);
    expect(q<HTMLSelectElement>(el, '[name="kind"]').value).toBe("preference");
    type(el, '[name="text"]', "我在上海");
    type(el, '[name="tags"]', "地点， 城市;");
    const pinned = q<HTMLInputElement>(el, '[name="pinned"]');
    pinned.checked = true;
    pinned.dispatchEvent(new Event("change"));
    buttonByText(el, "保存记忆").click();
    await settle(el);
    const remember = gw.calls.find((c) => c.method === "pinkie.memory.remember");
    expect(remember?.params).toEqual({
      sessionKey: SESSION,
      id: undefined,
      kind: "preference",
      key: "",
      text: "我在上海",
      tags: ["地点", "城市"],
      pinned: true,
    });
    expect(editor.hidden).toBe(true);
    expect(gw.calls.at(-1)?.method).toBe("pinkie.memory.list");
  });

  it("edits a record and keeps its key when the key field is emptied", async () => {
    const gw = fakeGateway([RECORD]);
    const { el } = await mount(gw.request);
    buttonByText(el, "编辑").click();
    await settle(el);
    expect(q<HTMLTextAreaElement>(el, '[name="text"]').value).toBe("回答要简短");
    expect(q<HTMLInputElement>(el, '[name="tags"]').value).toBe("语气，风格");
    type(el, '[name="key"]', "");
    buttonByText(el, "保存记忆").click();
    await settle(el);
    const remember = gw.calls.find((c) => c.method === "pinkie.memory.remember");
    expect(remember?.params).toMatchObject({ id: "m1", key: "tone", pinned: true });
    expect(q(el, ".laolao-memory-status").textContent).toBe("1 条记忆");
  });

  it("deletes only on the second click within three seconds", async () => {
    const gw = fakeGateway([RECORD]);
    const { el } = await mount(gw.request);
    vi.useFakeTimers();
    buttonByText(el, "删除").click();
    await settle(el);
    expect(buttonByText(el, "确认")).toBeTruthy();
    vi.advanceTimersByTime(MEMORY_DELETE_ARM_MS);
    await settle(el);
    expect(buttonByText(el, "删除")).toBeTruthy();
    expect(gw.calls.some((c) => c.method === "pinkie.memory.forget")).toBe(false);
    buttonByText(el, "删除").click();
    await settle(el);
    gw.set([]);
    buttonByText(el, "确认").click();
    await settle(el);
    expect(gw.calls.find((c) => c.method === "pinkie.memory.forget")?.params).toEqual({
      sessionKey: SESSION,
      id: "m1",
    });
    expect(el.querySelector(".laolao-memory-card")).toBeNull();
  });

  it("clears the current scope only after confirming", async () => {
    const gw = fakeGateway([RECORD, { ...RECORD, id: "m2" }]);
    const { el } = await mount(gw.request);
    const confirm = q(el, ".laolao-memory-confirm");
    expect(confirm.hidden).toBe(true);
    buttonByText(el, "清空当前范围").click();
    await settle(el);
    expect(confirm.hidden).toBe(false);
    expect(confirm.textContent).toContain("不会影响其他模式");
    buttonByText(el, "确认清空").click();
    await settle(el);
    expect(gw.calls.find((c) => c.method === "pinkie.memory.clear")?.params).toEqual({
      sessionKey: SESSION,
      confirm: "CLEAR_CURRENT_MEMORY",
    });
    expect(confirm.hidden).toBe(true);
    expect(q(el, ".laolao-memory-status").textContent).toBe("0 条记忆");
  });

  it("closes on Escape, mode change, popstate, the × button and a backdrop press", async () => {
    for (const trigger of [
      () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
      () => window.dispatchEvent(new Event("laolao:modechange")),
      () => window.dispatchEvent(new PopStateEvent("popstate")),
      (el: MemoryDrawer) => q<HTMLButtonElement>(el, ".laolao-memory-close").click(),
      (el: MemoryDrawer) =>
        q(el, ".laolao-memory-layer").dispatchEvent(new Event("pointerdown", { bubbles: true })),
    ]) {
      const { el, onClose } = await mount(fakeGateway([]).request);
      trigger(el);
      expect(onClose).toHaveBeenCalledTimes(1);
    }
    const { el, onClose } = await mount(fakeGateway([]).request);
    q(el, ".laolao-memory-panel").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("sidebar memory entry", () => {
  it("yields to a running legacy owner, including when it arrives after the native entry", async () => {
    const sidebar = document.createElement("openclaw-app-sidebar") as HTMLElement & {
      requestUpdate(): void;
      updateComplete: Promise<unknown>;
    };
    const open = vi.fn();
    document.body.append(sidebar);
    await sidebar.updateComplete;
    const selector = ".sidebar-footer-bar > .laolao-memory-entry";
    const entry = q<HTMLButtonElement>(sidebar, selector);
    vi.stubGlobal("__clekkMemoryUI", { open });
    try {
      entry.click();
      expect(open).toHaveBeenCalledOnce();
      expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
      const legacyButton = document.createElement("button");
      legacyButton.className = "laolao-memory-entry";
      legacyButton.addEventListener("click", open);
      entry.parentElement?.append(legacyButton);
      sidebar.requestUpdate();
      await sidebar.updateComplete;
      expect([...sidebar.querySelectorAll(selector)]).toEqual([legacyButton]);
      legacyButton.click();
      expect(open).toHaveBeenCalledTimes(2);
      expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      sidebar.remove();
    }
  });

  it("renders the footer entry and opens one drawer under body in the current mode", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "project");
    const sidebar = document.createElement("openclaw-app-sidebar") as HTMLElement & {
      sessionKey: string;
      updateComplete: Promise<unknown>;
    };
    sidebar.sessionKey = SESSION;
    document.body.append(sidebar);
    await sidebar.updateComplete;
    const entry = sidebar.querySelector<HTMLButtonElement>(
      ".sidebar-footer-bar > .laolao-memory-entry",
    );
    expect(entry?.getAttribute("aria-label")).toBe("打开当前模式的独立长期记忆");
    expect(entry?.title).toBe("当前模式的独立长期记忆");
    entry?.click();
    entry?.click();
    const drawers = document.querySelectorAll("body > openclaw-memory-drawer");
    expect(drawers).toHaveLength(1);
    const drawer = drawers[0] as MemoryDrawer;
    expect(drawer.mode).toBe("project");
    expect(drawer.sessionKey).toBe(SESSION);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
    entry?.click();
    sidebar.remove();
    expect(document.querySelector("openclaw-memory-drawer")).toBeNull();
  });
});
