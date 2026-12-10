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

describe("sidebar memory native session lifecycle", () => {
  it("revokes on gateway replacement without closing when the client and key are unchanged", async () => {
    let resolveOld!: (value: { records: Array<typeof RECORD> }) => void;
    const lateOld = new Promise<{ records: Array<typeof RECORD> }>((resolve) => {
      resolveOld = resolve;
    });
    let oldReads = 0;
    const oldRequest = vi.fn<MemoryRequest>(async (method) => {
      expect(method).toBe("pinkie.memory.list");
      return ++oldReads === 1 ? { records: [{ ...RECORD, text: "fixture old client" }] } : lateOld;
    });
    const newRequest = vi.fn<MemoryRequest>(async (method) => {
      expect(method).toBe("pinkie.memory.list");
      return { records: [{ ...RECORD, text: "fixture new client" }] };
    });
    const oldClient = { request: oldRequest };
    const newClient = { request: newRequest };
    const sidebar = document.createElement("openclaw-app-sidebar") as unknown as HTMLElement & {
      sessionKey: string;
      updateComplete: Promise<unknown>;
      updateGatewayClient(snapshot: { client: typeof oldClient; connected: boolean }): void;
    };
    const publish = (client: typeof oldClient) =>
      sidebar.updateGatewayClient({ connected: true, client });
    const openDrawer = () => {
      q<HTMLButtonElement>(sidebar, ".sidebar-footer-bar > .laolao-memory-entry").click();
      return q<MemoryDrawer>(document.body, "body > openclaw-memory-drawer");
    };
    sidebar.sessionKey = SESSION;
    publish(oldClient);
    document.body.append(sidebar);
    try {
      await sidebar.updateComplete;
      const old = openDrawer();
      await settle(old);
      expect(old.textContent).toContain("fixture old client");
      const pending = old.load();
      expect(oldRequest).toHaveBeenCalledTimes(2);

      publish(oldClient);
      sidebar.sessionKey = SESSION;
      expect(old.isConnected).toBe(true);
      expect(openDrawer()).toBe(old);
      expect(newRequest).not.toHaveBeenCalled();

      publish(newClient);
      expect(old.isConnected).toBe(false);
      const fresh = openDrawer();
      await settle(fresh);
      expect(fresh).not.toBe(old);
      expect(fresh.sessionKey).toBe(SESSION);
      expect(fresh.textContent).toContain("fixture new client");

      resolveOld({ records: [{ ...RECORD, text: "fixture late old response" }] });
      await pending;
      await settle(fresh);
      expect(fresh.textContent).not.toContain("fixture late old response");
      expect(old.textContent).not.toContain("fixture late old response");
      const list = { sessionKey: SESSION, query: "", limit: 300 };
      expect(oldRequest.mock.calls).toEqual([
        ["pinkie.memory.list", list],
        ["pinkie.memory.list", list],
      ]);
      expect(newRequest.mock.calls).toEqual([["pinkie.memory.list", list]]);
    } finally {
      resolveOld({ records: [] });
      sidebar.remove();
    }
  });

  const routeCases = [
    ["sidebar", "remember"],
    ["sidebar", "forget"],
    ["sidebar", "clear"],
    ["raw-url", "remember"],
    ["raw-url", "forget"],
    ["raw-url", "clear"],
  ] as const;

  it.each(routeCases)("invalidates stale memory %s / %s on same-mode navigation", async (route, action) => {
    // The published sidebar handle maps agent:main:* to chat (not agent:chat:*).
    const a = "agent:main:scope-a";
    const b = "agent:main:scope-b";
    const recA = { ...RECORD, id: "a-only", key: "fixture-a", text: "PRIVATE_A_FIXTURE", tags: [], pinned: false };
    const recB = { ...RECORD, id: "b-only", key: "fixture-b", text: "PRIVATE_B_FIXTURE", tags: [], pinned: false };
    type List = { records: Array<typeof RECORD> };
    let finishLateA!: (value: List) => void;
    const lateA = new Promise<List>((resolve) => { finishLateA = resolve; });
    const calls: Call[] = [];
    let aReads = 0;
    const request: MemoryRequest = async (method, input) => {
      const params = input as Record<string, unknown>;
      calls.push({ method, params: { ...params } });
      if (method === "pinkie.memory.list") {
        if (params.sessionKey === a) return ++aReads === 1 ? { records: [recA] } : lateA;
        if (params.sessionKey === b) return { records: [recB] };
        throw new Error("Unexpected test session");
      }
      return method === "pinkie.memory.clear" ? { deleted: 1 } : { ok: true };
    };
    const listCalls = (): Call[] => calls.filter(({ method }) => method === "pinkie.memory.list");
    const writeCalls = (): Call[] => calls.filter(({ method }) => method !== "pinkie.memory.list");
    const arm = async (drawer: MemoryDrawer, draft: string): Promise<HTMLButtonElement> => {
      if (action === "remember") {
        buttonByText(drawer, "编辑").click();
        await settle(drawer);
        type(drawer, '[name="text"]', draft);
        return buttonByText(drawer, "保存记忆");
      }
      if (action === "forget") {
        buttonByText(drawer, "删除").click();
        await settle(drawer);
        return buttonByText(drawer, "确认");
      }
      buttonByText(drawer, "清空当前范围").click();
      await settle(drawer);
      expect(q(drawer, ".laolao-memory-confirm").hidden).toBe(false);
      return buttonByText(drawer, "确认清空");
    };

    const sidebar = document.createElement("openclaw-app-sidebar") as unknown as HTMLElement & {
      sessionKey: string;
      updateComplete: Promise<unknown>;
      gatewayClient: { request: MemoryRequest };
      onNavigate: (routeId: string, options?: { search?: string }) => void;
    };
    const hrefBefore = location.href;
    const stateBefore = history.state;
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    const search = (k: string): string => "?session=" + encodeURIComponent(k);
    const go = (query: string): void => history.pushState(null, "", location.pathname + query);
    const navigate = vi.fn((routeId: string, options?: { search?: string }) => {
      if (routeId !== "chat" || !options?.search) throw new Error("Expected real sidebar chat navigation");
      go(options.search); // simulate the app router's commit (no popstate/modechange)
      sidebar.sessionKey = new URLSearchParams(options.search).get("session") ?? "";
    });
    sidebar.sessionKey = a;
    sidebar.gatewayClient = { request }; // only mock boundary for memory RPC
    sidebar.onNavigate = navigate;
    history.replaceState(null, "", location.pathname + search(a));
    document.body.append(sidebar);

    const openDrawer = (): MemoryDrawer => {
      q<HTMLButtonElement>(sidebar, ".sidebar-footer-bar > .laolao-memory-entry").click();
      expect(document.querySelectorAll("body > openclaw-memory-drawer")).toHaveLength(1);
      return q<MemoryDrawer>(document.body, "body > openclaw-memory-drawer");
    };
    try {
      await sidebar.updateComplete;
      const old = openDrawer();
      await settle(old);
      expect(old.textContent).toContain(recA.text);
      const stale = await arm(old, "A_DRAFT_MUST_NOT_ESCAPE");
      const oldLoad = old.load(); // A's second read is deliberately unresolved.
      expect(listCalls().map(({ params }) => params.sessionKey)).toEqual([a, a]);
      expect(writeCalls()).toEqual([]);

      if (route === "sidebar") {
        const handle = (globalThis as typeof globalThis & {
          __laolaoSidebar?: { navigateSession(k: string): void };
        }).__laolaoSidebar;
        expect(handle).toBeDefined();
        handle!.navigateSession(b); // public handle -> actual AppSidebar.selectSession
        expect(navigate).toHaveBeenCalledExactlyOnceWith("chat", { search: search(b) });
      } else {
        go(search(b)); // purposely leave Lit's prop stale during the attack-free check
      }
      expect(new URLSearchParams(location.search).get("session")).toBe(b);
      // Retained DOM reference simulates a stale queued click, even after removal.
      stale.click(); // intentionally before awaiting any flush
      expect(writeCalls()).toEqual([]);
      if (route === "raw-url") sidebar.sessionKey = b;
      await sidebar.updateComplete;
      expect(old.isConnected).toBe(false);

      const fresh = openDrawer();
      expect(fresh).not.toBe(old);
      await settle(fresh);
      expect(listCalls().map(({ params }) => params.sessionKey)).toEqual([a, a, b]);
      expect(fresh.textContent).toContain(recB.text);
      expect(fresh.textContent).not.toContain(recA.text);
      expect(q<HTMLTextAreaElement>(fresh, '[name="text"]').value).toBe("");
      expect(q(fresh, ".laolao-memory-confirm").hidden).toBe(true);

      finishLateA({ records: [{ ...recA, text: "DELAYED_A_FIXTURE" }] });
      await oldLoad;
      await settle(fresh);
      expect(fresh.textContent).toContain(recB.text);
      expect(fresh.textContent).not.toContain("DELAYED_A_FIXTURE");

      const live = await arm(fresh, "B_FRESH_DRAFT");
      live.click();
      await settle(fresh);
      const expected =
        action === "remember"
          ? { sessionKey: b, id: recB.id, kind: recB.kind, key: recB.key, text: "B_FRESH_DRAFT", tags: [], pinned: false }
          : action === "forget"
            ? { sessionKey: b, id: recB.id }
            : { sessionKey: b, confirm: "CLEAR_CURRENT_MEMORY" };
      expect(writeCalls()).toEqual([{ method: "pinkie.memory." + action, params: expected }]);
      expect(listCalls().slice(2).every(({ params }) => params.sessionKey === b)).toBe(true);
    } finally {
      finishLateA({ records: [] });
      sidebar.remove();
      history.replaceState(stateBefore, "", hrefBefore);
      document.documentElement.removeAttribute("data-laolao-mode");
    }
  });
});
