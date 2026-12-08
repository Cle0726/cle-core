import { afterEach, describe, expect, it, vi } from "vitest";
import { createMetreSuggest, KEY, pick, type MetreSuggestDeps } from "./metre-suggest.ts";

describe("pick", () => {
  it("优先使用 [[quick_replies: …]] 里的建议", () => {
    const out = pick("随便说点什么 [[quick_replies: 继续写, 换个方向, 算了]]");
    expect(out).toEqual(["继续写", "换个方向", "算了"]);
  });

  it("quick_replies 超过 3 条时只取前 3 条", () => {
    const out = pick("[[quick_replies: 一, 二, 三, 四, 五]]");
    expect(out).toEqual(["一", "二", "三"]);
  });

  it("quick_replies 里重复项只保留一个", () => {
    const out = pick("[[quick_replies: 继续, 继续, 换个说法]]");
    expect(out).toEqual(["继续", "换个说法"]);
  });

  it("问句结尾带编号选项时每项一条建议", () => {
    const reply = "你想怎么做？\n1. 先测试\n2. 先上线\n3. 都不要？";
    const out = pick(reply);
    expect(out).toEqual(["选 1：先测试", "选 2：先上线", "选 3：都不要？"]);
  });

  it("「A 还是 B」结尾的问句出两条建议", () => {
    const out = pick("你要喝咖啡还是茶？");
    expect(out).toEqual(["你要喝咖啡", "茶"]);
  });

  it("含代码块时加「解释一下这段代码」和「给它写个测试」", () => {
    const out = pick("```js\nconst a = 1;\n```");
    expect(out).toEqual(["解释一下这段代码", "给它写个测试"]);
  });

  it("正文超过 600 字时加「总结成三点」", () => {
    const out = pick("字".repeat(601));
    expect(out).toContain("总结成三点");
  });

  it("不够两条时用「继续」「换个说法」补齐", () => {
    const out = pick("好的，已经处理完了。");
    expect(out).toEqual(["继续", "换个说法"]);
  });

  it("空字符串输入时仍返回补齐的兜底建议，不抛异常", () => {
    expect(() => pick("")).not.toThrow();
    expect(pick("")).toEqual(["继续", "换个说法"]);
  });

  it("非字符串输入（null/undefined/number）会被安全转换，不抛异常", () => {
    expect(() => pick(null)).not.toThrow();
    expect(() => pick(undefined)).not.toThrow();
    expect(() => pick(42)).not.toThrow();
    expect(pick(null)).toEqual(["继续", "换个说法"]);
  });

  it("同一条回答两次调用结果完全一致（确定性，不调模型）", () => {
    const reply = "你想怎么做？\n1. 方案一\n2. 方案二";
    expect(pick(reply)).toEqual(pick(reply));
  });

  it("任何规则命中都不会超过 3 条", () => {
    const reply = "```js\nx\n```\n" + "字".repeat(601);
    const out = pick(reply);
    expect(out.length).toBeLessThanOrEqual(3);
  });
});

interface FakeStorage {
  getItem: (k: string) => string | null;
}

function makeStorage(value: string | null | (() => string | null)): FakeStorage {
  return {
    getItem: (k: string) => {
      if (typeof value === "function") {
        return (value as () => string | null)();
      }
      expect(k).toBe(KEY);
      return value;
    },
  };
}

function makeDeps(overrides: Partial<MetreSuggestDeps> = {}): MetreSuggestDeps {
  return {
    doc: document,
    win: window,
    storage: makeStorage(null),
    requestAnimationFrame: (cb) => {
      cb(0);
      return 0;
    },
    isMetre: () => true,
    ...overrides,
  };
}

function createPane(doc: Document): { pane: HTMLElement; textarea: HTMLTextAreaElement } {
  const pane = doc.createElement("openclaw-chat-pane") as unknown as HTMLElement &
    Record<string, unknown>;
  const combobox = doc.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const textarea = doc.createElement("textarea");
  combobox.appendChild(textarea);
  const shell = doc.createElement("div");
  shell.className = "agent-chat__composer-shell";
  pane.appendChild(combobox);
  pane.appendChild(shell);
  doc.body.appendChild(pane);
  return { pane, textarea };
}

describe("createMetreSuggest", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  describe("enabled (via check)", () => {
    it("storage 返回 'off' 时不出建议", () => {
      const { pane } = createPane(document);
      (pane as unknown as { state: unknown }).state = {
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
        chatMessage: "",
        sessionKey: "s1",
      };
      const api = createMetreSuggest(makeDeps({ storage: makeStorage("off") }));
      api.check();
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    });

    it("storage 返回其它值（非 'off'）时视为开启", () => {
      const { pane } = createPane(document);
      (pane as unknown as { state: unknown }).state = {
        chatRunId: "run-1",
      };
      const api = createMetreSuggest(makeDeps({ storage: makeStorage("on") }));
      expect(() => api.check()).not.toThrow();
    });

    it("storage.getItem 抛异常时回落为默认开启，不抛出", () => {
      const { pane } = createPane(document);
      (pane as unknown as { state: unknown }).state = { chatRunId: "run-1" };
      const api = createMetreSuggest(
        makeDeps({
          storage: {
            getItem: () => {
              throw new Error("boom");
            },
          },
        }),
      );
      expect(() => api.check()).not.toThrow();
    });

    it("未注入 storage 时回落为默认开启，不抛出", () => {
      const { pane } = createPane(document);
      (pane as unknown as { state: unknown }).state = { chatRunId: "run-1" };
      const api = createMetreSuggest(makeDeps({ storage: undefined }));
      expect(() => api.check()).not.toThrow();
    });
  });

  describe("check", () => {
    it("从忙变闲、末条是 assistant、输入框空着才出建议", () => {
      const { pane } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps());
      api.check(); // 忙
      state.chatRunId = undefined; // 变闲
      api.check();
      expect(document.querySelectorAll(".pk-metre-suggest__chip").length).toBe(2);
    });

    it("一直忙时不出建议", () => {
      const { pane } = createPane(document);
      (pane as unknown as { state: unknown }).state = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      const api = createMetreSuggest(makeDeps());
      api.check();
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    });

    it("从忙变闲但输入框非空时不出建议", () => {
      const { pane } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps());
      api.check();
      state.chatRunId = undefined;
      state.chatMessage = "我在打字";
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    });

    it("从忙变闲但末条不是 assistant 时不出建议", () => {
      const { pane } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "user", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps());
      api.check();
      state.chatRunId = undefined;
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    });

    it("开始打字后，建议行被收起", () => {
      const { pane, textarea } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps());
      api.attach();
      api.check();
      state.chatRunId = undefined;
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).not.toBeNull();
      textarea.value = "h";
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
      api.detach();
    });

    it("换会话后收起建议", () => {
      const { pane } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps());
      api.check();
      state.chatRunId = undefined;
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).not.toBeNull();
      state.sessionKey = "s2";
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    });

    it("切出 Metre 后收起建议", () => {
      const { pane } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      let metre = true;
      const api = createMetreSuggest(makeDeps({ isMetre: () => metre }));
      api.check();
      state.chatRunId = undefined;
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).not.toBeNull();
      metre = false;
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    });

    it("设置里关掉后收起建议", () => {
      const { pane } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      let off = false;
      const api = createMetreSuggest(
        makeDeps({ storage: makeStorage(() => (off ? "off" : null)) }),
      );
      api.check();
      state.chatRunId = undefined;
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).not.toBeNull();
      off = true;
      api.check();
      expect(document.querySelector(".pk-metre-suggest")).toBeNull();
    });
  });

  describe("fill (via chip click)", () => {
    function setupShown(deps: Partial<MetreSuggestDeps> = {}) {
      const { pane, textarea } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
        requestUpdate: vi.fn(),
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps(deps));
      api.check();
      state.chatRunId = undefined;
      api.check();
      return { pane, textarea, state, api };
    }

    it("点击 chip 把 dataset.suggest 写进 textarea", () => {
      const { state } = setupShown();
      const chip = document.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip");
      chip?.click();
      expect(state.chatMessage).toBe(chip?.dataset.suggest);
    });

    it("requestAnimationFrame 之后聚焦 textarea", () => {
      const { textarea } = setupShown();
      const chip = document.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip");
      const focusSpy = vi.spyOn(textarea, "focus");
      chip?.click();
      expect(focusSpy).toHaveBeenCalled();
    });

    it("光标移到文本末尾", () => {
      const { textarea } = setupShown();
      const chip = document.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip");
      const setSelSpy = vi.spyOn(textarea, "setSelectionRange");
      chip?.click();
      expect(setSelSpy).toHaveBeenCalledWith(textarea.value.length, textarea.value.length);
    });

    it("setSelectionRange 缺失时不抛异常", () => {
      const { textarea } = setupShown();
      const chip = document.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip");
      (textarea as unknown as { setSelectionRange?: unknown }).setSelectionRange = undefined;
      expect(() => chip?.click()).not.toThrow();
    });
  });

  describe("chip 点击事件委托", () => {
    it("点在 chip 上命中委托并调用 preventDefault", () => {
      const { pane } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps());
      api.check();
      state.chatRunId = undefined;
      api.check();
      const chip = document.querySelector<HTMLButtonElement>(".pk-metre-suggest__chip");
      const evt = new MouseEvent("click", { bubbles: true, cancelable: true });
      const preventSpy = vi.spyOn(evt, "preventDefault");
      chip?.dispatchEvent(evt);
      expect(preventSpy).toHaveBeenCalled();
    });

    it("点在 chip 容器外（group 本身）不触发 fill", () => {
      const { pane, textarea } = createPane(document);
      const state: Record<string, unknown> = {
        chatRunId: "run-1",
        chatMessage: "",
        sessionKey: "s1",
        chatMessages: [{ role: "assistant", content: "你要喝咖啡还是茶？" }],
      };
      (pane as unknown as { state: unknown }).state = state;
      const api = createMetreSuggest(makeDeps());
      api.check();
      state.chatRunId = undefined;
      api.check();
      const row = document.querySelector<HTMLDivElement>(".pk-metre-suggest");
      row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(textarea.value).toBe("");
      expect(document.querySelector(".pk-metre-suggest")).not.toBeNull();
    });
  });

  describe("attach / detach", () => {
    function fakeTarget() {
      const listeners: Array<{
        type: string;
        listener: EventListenerOrEventListenerObject;
        capture: boolean;
      }> = [];
      return {
        addEventListener: vi.fn(
          (type: string, listener: EventListenerOrEventListenerObject, opts?: boolean) => {
            listeners.push({ type, listener, capture: Boolean(opts) });
          },
        ),
        removeEventListener: vi.fn(
          (type: string, listener: EventListenerOrEventListenerObject, opts?: boolean) => {
            const idx = listeners.findIndex(
              (l) => l.type === type && l.listener === listener && l.capture === Boolean(opts),
            );
            if (idx >= 0) {
              listeners.splice(idx, 1);
            }
          },
        ),
        listeners,
      };
    }

    it("attach 挂上 5 个监听器：win 上 4 个（run-view/session-selected/modechange/resize），doc 上 1 个（capture 的 input）", () => {
      const winFake = fakeTarget();
      const docFake = fakeTarget();
      const api = createMetreSuggest(
        makeDeps({ win: winFake as unknown as Window, doc: docFake as unknown as Document }),
      );
      api.attach();
      expect(winFake.addEventListener).toHaveBeenCalledWith(
        "pinkie:run-view",
        expect.any(Function),
      );
      expect(winFake.addEventListener).toHaveBeenCalledWith(
        "pinkie:session-selected",
        expect.any(Function),
      );
      expect(winFake.addEventListener).toHaveBeenCalledWith(
        "laolao:modechange",
        expect.any(Function),
      );
      expect(winFake.addEventListener).toHaveBeenCalledWith("resize", expect.any(Function));
      expect(docFake.addEventListener).toHaveBeenCalledWith("input", expect.any(Function), true);
      expect(winFake.listeners.length).toBe(4);
      expect(docFake.listeners.length).toBe(1);
      expect(docFake.listeners[0].capture).toBe(true);
    });

    it("detach 之后不再触发（listeners 被移除）", () => {
      const winFake = fakeTarget();
      const docFake = fakeTarget();
      const api = createMetreSuggest(
        makeDeps({ win: winFake as unknown as Window, doc: docFake as unknown as Document }),
      );
      api.attach();
      api.detach();
      expect(winFake.listeners.length).toBe(0);
      expect(docFake.listeners.length).toBe(0);
      expect(winFake.removeEventListener).toHaveBeenCalledTimes(4);
      expect(docFake.removeEventListener).toHaveBeenCalledTimes(1);
    });

    it("重复 attach 会重复注册监听器（调用层需自行避免重复 attach）", () => {
      const winFake = fakeTarget();
      const docFake = fakeTarget();
      const api = createMetreSuggest(
        makeDeps({ win: winFake as unknown as Window, doc: docFake as unknown as Document }),
      );
      api.attach();
      api.attach();
      expect(winFake.addEventListener).toHaveBeenCalledTimes(8);
      expect(docFake.addEventListener).toHaveBeenCalledTimes(2);
    });
  });
});
