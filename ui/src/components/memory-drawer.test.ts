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
    expect(q(el, ".laolao-memory-title span").textContent?.trim()).toBe(
      "物理独立保存，不会串到其他模式",
    );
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
    expect(q(metre.el, ".laolao-memory-title span").textContent).toBe("只在 Metre 中保存和使用");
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

  it("distinguishes an empty library, a search miss, and a cleared search", async () => {
    const gw = fakeGateway([]);
    const { el } = await mount(gw.request);
    const empty = () => q(el, ".laolao-memory-empty").textContent?.trim();
    expect(empty()).toContain("还没有长期记忆");

    vi.useFakeTimers();
    type(el, ".laolao-memory-search", "不存在的测试词");
    vi.advanceTimersByTime(MEMORY_SEARCH_DEBOUNCE_MS);
    await settle(el);
    expect(empty()).toBe("没有找到匹配的记忆。试试换个关键词。");

    type(el, ".laolao-memory-search", "");
    vi.advanceTimersByTime(MEMORY_SEARCH_DEBOUNCE_MS);
    await settle(el);
    expect(empty()).toContain("还没有长期记忆");
  });

  it("does not present a pending or failed list read as an empty library", async () => {
    let rejectRead!: (reason: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      rejectRead = reject;
    });
    const { el } = await mount(() => pending);
    expect(q(el, ".laolao-memory-status").textContent).toContain("正在读取");
    expect(el.querySelector(".laolao-memory-empty")).toBeNull();

    rejectRead(new Error("合成读取错误"));
    await settle(el);
    expect(q(el, ".laolao-memory-status").textContent).toBe("合成读取错误");
    expect(el.querySelector(".laolao-memory-empty")).toBeNull();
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

  function controlledSave() {
    const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
    const gw = fakeGateway([RECORD]);
    const request: MemoryRequest = (method, params) =>
      method === "pinkie.memory.remember"
        ? new Promise<void>((resolve, reject) => {
            pending.push({ resolve, reject });
          })
        : gw.request(method, params);
    return { request, pending };
  }

  it("submits once while saving and lets a failed draft retry", async () => {
    const { request, pending } = controlledSave();
    const { el } = await mount(request);
    buttonByText(el, "＋ 新增").click();
    await settle(el);
    type(el, '[name="text"]', "保留的草稿");
    const save = buttonByText(el, "保存记忆");
    save.click();
    save.click();
    await settle(el);
    expect(pending).toHaveLength(1);
    expect(save.disabled).toBe(true);
    expect(save.textContent?.trim()).toBe("保存中…");
    pending[0].reject(new Error("离线"));
    await settle(el);
    expect(q(el, ".laolao-memory-status").textContent).toBe("离线");
    expect(q<HTMLTextAreaElement>(el, '[name="text"]').value).toBe("保留的草稿");
    expect(save.disabled).toBe(false);
    save.click();
    pending[1].resolve();
    await settle(el);
    expect(q(el, ".laolao-memory-editor").hidden).toBe(true);
    expect(save.textContent?.trim()).toBe("保存记忆");
  });

  it.each(["continue typing", "another new draft", "same record again"])(
    "keeps a newer editor open when the previous save completes: %s",
    async (action) => {
      const { request, pending } = controlledSave();
      const { el } = await mount(request);
      const opener = buttonByText(el, action === "same record again" ? "编辑" : "＋ 新增");
      opener.click();
      await settle(el);
      type(el, '[name="text"]', "已提交");
      const save = buttonByText(el, "保存记忆");
      save.click();
      if (action === "continue typing") {
        type(el, '[name="text"]', "提交后追加文字");
      } else {
        opener.click();
      }
      await settle(el);
      const draft = q<HTMLTextAreaElement>(el, '[name="text"]').value;
      pending[0].resolve();
      await settle(el);
      expect(q(el, ".laolao-memory-editor").hidden).toBe(false);
      expect(q<HTMLTextAreaElement>(el, '[name="text"]').value).toBe(draft);
      expect(save.disabled).toBe(false);
    },
  );

  it.each([false, true])(
    "identifies an earlier failure and keeps newer text (cancel and reopen: %s)",
    async (reopen) => {
      const { request, pending } = controlledSave();
      const { el } = await mount(request);
      buttonByText(el, "＋ 新增").click();
      await settle(el);
      type(el, '[name="text"]', "原稿");
      const save = buttonByText(el, "保存记忆");
      save.click();
      if (reopen) {
        buttonByText(el, "取消").click();
        await settle(el);
        expect(q(el, ".laolao-memory-editor").hidden).toBe(true);
        buttonByText(el, "＋ 新增").click();
        await settle(el);
      }
      type(el, '[name="text"]', "新文字");
      pending[0].reject(new Error("离线"));
      await settle(el);
      expect(q(el, ".laolao-memory-status").textContent).toBe("上一份记忆未保存：离线");
      expect(q(el, ".laolao-memory-editor").hidden).toBe(false);
      expect(q<HTMLTextAreaElement>(el, '[name="text"]').value).toBe("新文字");
      expect(save.disabled).toBe(false);
    },
  );

  it.each(["resolve", "reject"])(
    "does not disturb a new drawer's pending save when the old one settles: %s",
    async (outcome) => {
      const { request, pending } = controlledSave();
      const { el } = await mount(request);
      buttonByText(el, "＋ 新增").click();
      await settle(el);
      type(el, '[name="text"]', "旧草稿");
      buttonByText(el, "保存记忆").click();
      el.close();
      const { el: next } = await mount(request);
      buttonByText(next, "＋ 新增").click();
      await settle(next);
      type(next, '[name="text"]', "另一份");
      const save = buttonByText(next, "保存记忆");
      save.click();
      const status = q(next, ".laolao-memory-status").textContent;
      if (outcome === "resolve") {
        pending[0].resolve();
      } else {
        pending[0].reject(new Error("旧请求失败"));
      }
      await settle(next);
      expect(q(next, ".laolao-memory-status").textContent).toBe(status);
      expect(q(next, ".laolao-memory-editor").hidden).toBe(false);
      expect(q<HTMLTextAreaElement>(next, '[name="text"]').value).toBe("另一份");
      expect(save.disabled).toBe(true);
      pending[1].resolve();
      await settle(next);
      expect(q(next, ".laolao-memory-editor").hidden).toBe(true);
    },
  );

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

  it.each(["resolve", "reject"])(
    "ignores a stale search %s during the next query's debounce",
    async (outcome) => {
      vi.useFakeTimers();
      let complete!: (value: unknown) => void;
      let fail!: (reason: Error) => void;
      const stale = new Promise((resolve, reject) => {
        complete = resolve;
        fail = reject;
      });
      const request = vi.fn<MemoryRequest>().mockResolvedValueOnce({ records: [RECORD] });
      request.mockReturnValueOnce(stale);
      request.mockResolvedValueOnce({ records: [{ ...RECORD, text: "新查询结果" }] });
      const { el } = await mount(request);
      type(el, ".laolao-memory-search", "旧");
      vi.advanceTimersByTime(MEMORY_SEARCH_DEBOUNCE_MS);
      type(el, ".laolao-memory-search", "新");
      if (outcome === "resolve") {
        complete({ records: [{ ...RECORD, text: "过时查询结果" }] });
      } else {
        fail(new Error("过时查询错误"));
      }
      await settle(el);
      expect(request).toHaveBeenCalledTimes(2);
      expect(el.textContent).not.toContain("过时查询");
      vi.advanceTimersByTime(MEMORY_SEARCH_DEBOUNCE_MS);
      await settle(el);
      expect(request).toHaveBeenLastCalledWith("pinkie.memory.list", {
        sessionKey: SESSION,
        query: "新",
        limit: 300,
      });
      expect(q(el, ".laolao-memory-card__text").textContent).toBe("新查询结果");
    },
  );

  it("keeps clear confirmation in the footer and restores keyboard focus on cancel", async () => {
    const { request, calls } = fakeGateway([RECORD]);
    const { el } = await mount(request);
    const footer = q(el, ".laolao-memory-foot");
    const trigger = buttonByText(footer, "清空当前范围");
    trigger.focus();
    trigger.click();
    await settle(el);
    const cancel = buttonByText(footer, "取消");
    expect(trigger.hidden).toBe(true);
    expect(document.activeElement).toBe(cancel);
    cancel.click();
    await settle(el);
    expect(trigger.hidden).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(calls.map((call) => call.method)).toEqual(["pinkie.memory.list"]);
  });

  it("blocks duplicate clears and keeps the scoped retry in the footer after failure", async () => {
    let fail!: (reason: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      fail = reject;
    });
    const gw = fakeGateway([]);
    const request = vi.fn<MemoryRequest>((method, params) =>
      method === "pinkie.memory.clear" ? pending : gw.request(method, params),
    );
    const { el } = await mount(request);
    const footer = q(el, ".laolao-memory-foot");
    buttonByText(footer, "清空当前范围").click();
    await settle(el);
    const confirm = buttonByText(footer, "确认清空");
    confirm.click();
    confirm.click();
    await settle(el);
    expect(request.mock.calls.filter(([method]) => method === "pinkie.memory.clear")).toHaveLength(
      1,
    );
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    fail(new Error("合成清空失败"));
    await settle(el);
    expect(q(footer, '[role="status"]').textContent).toBe("合成清空失败");
    expect(confirm.getAttribute("aria-disabled")).toBe("false");
    expect(q(footer, ".laolao-memory-confirm").hidden).toBe(false);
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
