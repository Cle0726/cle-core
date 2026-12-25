import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BTN_CLASS,
  DESENSITIZE_CSS,
  DRAFT_SRC_KEY,
  DRAFT_TGT_KEY,
  MODELS,
  POP_ID,
  STYLE_ID,
  buildRewritePayload,
  computeIsUnrestricted,
  createDesensitizeController,
  extractRewrittenText,
  friendlyError,
  readDraft,
  writeDraft,
  type DesensitizeControllerDeps,
  type DraftStorage,
} from "./desensitize.ts";

describe("MODELS", () => {
  it("lists models with a non-empty id and label", () => {
    expect(MODELS.length).toBeGreaterThan(0);
    for (const model of MODELS) {
      expect(model.id.length).toBeGreaterThan(0);
      expect(model.label.length).toBeGreaterThan(0);
    }
  });

  it("has unique model ids", () => {
    const ids = MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("computeIsUnrestricted", () => {
  it("trusts an explicit mode attribute over the session key", () => {
    expect(computeIsUnrestricted("unrestricted", "")).toBe(true);
    expect(computeIsUnrestricted("metre", "agent:unrestricted:abc")).toBe(false);
  });

  it("falls back to the session key prefix when no attribute is set", () => {
    expect(computeIsUnrestricted(null, "agent:unrestricted:abc")).toBe(true);
    expect(computeIsUnrestricted(null, "agent:metre:abc")).toBe(false);
    expect(computeIsUnrestricted(null, "")).toBe(false);
  });
});

describe("friendlyError", () => {
  it("maps upstream model error codes", () => {
    expect(friendlyError(new Error("上游模型响应异常 (503)"))).toBe(
      "上游模型出错了（503），可以换个模型或稍后再试",
    );
  });

  it("maps timeout errors", () => {
    expect(friendlyError(new Error("request timed out"))).toBe("网关没有及时回应，请稍后再试");
  });

  it("maps connectivity errors", () => {
    expect(friendlyError(new Error("fetch failed"))).toBe("还没连上网关，请稍后再试");
  });

  it("passes through a plain Chinese message", () => {
    expect(friendlyError(new Error("模型无输出"))).toBe("模型无输出");
  });

  it("falls back to a generic message for stack-like or non-Chinese text", () => {
    expect(friendlyError(new Error("Unexpected token at line 3\n    at foo (bar.js:1:1)"))).toBe(
      "改写没有完成，请稍后再试",
    );
    expect(friendlyError("boom")).toBe("改写没有完成，请稍后再试");
  });
});

describe("draft persistence helpers", () => {
  const createStorage = (): DraftStorage => {
    const map = new Map<string, string>();
    return {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        map.set(key, value);
      },
    };
  };

  it("reads an empty string when nothing is stored", () => {
    expect(readDraft(createStorage(), DRAFT_SRC_KEY)).toBe("");
  });

  it("round-trips a written draft", () => {
    const storage = createStorage();
    writeDraft(storage, DRAFT_TGT_KEY, "改写后的文本");
    expect(readDraft(storage, DRAFT_TGT_KEY)).toBe("改写后的文本");
  });
});

describe("buildRewritePayload", () => {
  it("pairs the prompt with the selected model", () => {
    expect(buildRewritePayload("帮我改写", "mm/gemini-2.5-flash")).toEqual({
      prompt: "帮我改写",
      model: "mm/gemini-2.5-flash",
    });
  });
});

describe("extractRewrittenText", () => {
  it("returns the rewritten text on success", () => {
    expect(extractRewrittenText({ rewritten: "结果" })).toBe("结果");
  });

  it("throws the response message when rewritten text is missing", () => {
    expect(() => extractRewrittenText({ message: "出错了" })).toThrow("出错了");
  });

  it("throws a default message when neither is present", () => {
    expect(() => extractRewrittenText(null)).toThrow("模型无输出");
    expect(() => extractRewrittenText({})).toThrow("模型无输出");
  });
});

describe("DESENSITIZE_CSS", () => {
  it("never uses forbidden CSS constructs", () => {
    expect(DESENSITIZE_CSS).not.toContain("!important");
    expect(DESENSITIZE_CSS).not.toContain("light-dark(");
  });

  it("styles the trigger button and popover classes", () => {
    expect(DESENSITIZE_CSS).toContain(`.${BTN_CLASS}`);
    expect(DESENSITIZE_CSS).toContain(`#${POP_ID}`);
  });

  it("keeps the B11 daytime resting trigger on --muted-strong, scoped away from night, Metre and the pressed state", () => {
    const rule = DESENSITIZE_CSS.split("\n").find((line) =>
      line.includes("--fog-muted:var(--muted-strong)"),
    );
    expect(rule).toBeDefined();
    expect(rule).toContain(`.agent-chat__input .${BTN_CLASS}`);
    for (const guard of [
      ":not([data-laolao-plain-composer])",
      ":not([data-pinkie-night])",
      ':not([data-theme-mode="dark"])',
      ':not([data-laolao-mode="metre"])',
      ':not([aria-pressed="true"])',
      ":not(.is-active)",
    ]) {
      expect(rule).toContain(guard);
    }
  });
});

describe("createDesensitizeController", () => {
  const buildDeps = (
    overrides: Partial<DesensitizeControllerDeps> = {},
  ): DesensitizeControllerDeps => {
    const store = new Map<string, string>();
    return {
      document,
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => {
          store.set(key, value);
        },
      },
      isUnrestricted: () => true,
      getTextArea: () => null,
      setTextAreaValue: vi.fn(),
      toast: vi.fn(),
      setInterval: (handler, ms) => setInterval(handler, ms),
      clearInterval: (handle) => clearInterval(handle),
      ...overrides,
    };
  };

  const createActions = (): HTMLDivElement => {
    const actions = document.createElement("div");
    actions.className = "agent-chat__composer-actions";
    document.body.appendChild(actions);
    return actions;
  };

  afterEach(() => {
    document.getElementById(POP_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    document.querySelectorAll(`.${BTN_CLASS}`).forEach((node) => node.remove());
    document.querySelectorAll(".agent-chat__composer-actions").forEach((node) => node.remove());
  });

  it("mounts the trigger button only when unrestricted mode is active", () => {
    const actions = createActions();
    const deps = buildDeps({ isUnrestricted: () => false });
    const controller = createDesensitizeController(deps);

    controller.syncButton(actions);
    expect(actions.querySelector(`.${BTN_CLASS}`)).toBeNull();

    deps.isUnrestricted = () => true;
    controller.syncButton(actions);
    expect(actions.querySelector(`.${BTN_CLASS}`)).not.toBeNull();
  });

  it("is idempotent when mounting the button twice", () => {
    const actions = createActions();
    const controller = createDesensitizeController(buildDeps());

    controller.syncButton(actions);
    controller.syncButton(actions);

    expect(actions.querySelectorAll(`.${BTN_CLASS}`).length).toBe(1);
  });

  it("removes the button and closes the popover when mode turns off", () => {
    const actions = createActions();
    const deps = buildDeps();
    const controller = createDesensitizeController(deps);

    controller.syncButton(actions);
    const btn = actions.querySelector<HTMLButtonElement>(`.${BTN_CLASS}`);
    expect(btn).not.toBeNull();
    controller.openPopover(btn as HTMLButtonElement);
    expect(controller.isPopoverOpen()).toBe(true);

    deps.isUnrestricted = () => false;
    controller.syncButton(actions);

    expect(actions.querySelector(`.${BTN_CLASS}`)).toBeNull();
    expect(controller.isPopoverOpen()).toBe(false);
  });

  it("toggles the popover when the mounted button is clicked", () => {
    const actions = createActions();
    const controller = createDesensitizeController(buildDeps());
    controller.syncButton(actions);
    const btn = actions.querySelector<HTMLButtonElement>(`.${BTN_CLASS}`) as HTMLButtonElement;

    btn.click();
    expect(controller.isPopoverOpen()).toBe(true);

    btn.click();
    expect(controller.isPopoverOpen()).toBe(false);
  });

  it("prefills the source field from the live textarea over the stored draft", () => {
    const textarea = document.createElement("textarea");
    textarea.value = "正文草稿";
    const deps = buildDeps({ getTextArea: () => textarea });
    writeDraft(deps.storage, DRAFT_SRC_KEY, "旧草稿");
    const controller = createDesensitizeController(deps);

    const btn = document.createElement("button");
    document.body.appendChild(btn);
    const pop = controller.openPopover(btn);

    expect(pop.querySelector<HTMLTextAreaElement>("#ds-src")?.value).toBe("正文草稿");
    controller.closePopover();
  });

  it("falls back to the stored draft when there is no live textarea text", () => {
    const deps = buildDeps({ getTextArea: () => null });
    writeDraft(deps.storage, DRAFT_SRC_KEY, "旧草稿");
    const controller = createDesensitizeController(deps);

    const btn = document.createElement("button");
    document.body.appendChild(btn);
    const pop = controller.openPopover(btn);

    expect(pop.querySelector<HTMLTextAreaElement>("#ds-src")?.value).toBe("旧草稿");
    controller.closePopover();
  });

  it("closes the popover and clears listeners on close", () => {
    const controller = createDesensitizeController(buildDeps());
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    controller.openPopover(btn);

    controller.closePopover();

    expect(document.getElementById(POP_ID)).toBeNull();
    expect(controller.isPopoverOpen()).toBe(false);
  });

  it("closes the popover on an outside pointerdown", () => {
    const controller = createDesensitizeController(buildDeps());
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    controller.openPopover(btn);

    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));

    expect(controller.isPopoverOpen()).toBe(false);
  });

  it("closes the popover on Escape", () => {
    const controller = createDesensitizeController(buildDeps());
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    controller.openPopover(btn);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(controller.isPopoverOpen()).toBe(false);
  });

  it("runs the rewrite request and shows the result on success", async () => {
    const gwRequest = vi.fn().mockResolvedValue({ rewritten: "改写结果" });
    const deps = buildDeps({ gwRequest });
    const controller = createDesensitizeController(deps);
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    const pop = controller.openPopover(btn);

    const src = pop.querySelector<HTMLTextAreaElement>("#ds-src") as HTMLTextAreaElement;
    src.value = "帮我改写这段话";
    const run = pop.querySelector<HTMLButtonElement>("#ds-run") as HTMLButtonElement;

    run.click();
    await vi.waitFor(() => expect(gwRequest).toHaveBeenCalled());

    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.desensitize.rewrite",
      { prompt: "帮我改写这段话", model: MODELS[0].id },
      50000,
    );
    await vi.waitFor(() => {
      const tgt = pop.querySelector<HTMLTextAreaElement>("#ds-tgt");
      expect(tgt?.value).toBe("改写结果");
    });
    expect(readDraft(deps.storage, DRAFT_TGT_KEY)).toBe("改写结果");
    controller.closePopover();
  });

  it("anchors the native popover above its trigger with the legacy viewport margins", () => {
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    vi.spyOn(btn, "getBoundingClientRect").mockReturnValue({
      left: 350,
      right: 380,
      top: 500,
      bottom: 528,
      width: 30,
      height: 28,
      x: 350,
      y: 500,
      toJSON: () => ({}),
    });
    const controller = createDesensitizeController(buildDeps());
    const pop = controller.openPopover(btn);
    expect(pop.style.left).toBe(`${Math.max(8, Math.min(70, window.innerWidth - 318))}px`);
    expect(pop.style.bottom).toBe(`${Math.max(8, window.innerHeight - 500 + 6)}px`);
    controller.closePopover();
  });

  it("ignores the closed dialog's delayed result and leaves the new progress timer and draft alone", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pending: Array<(value: unknown) => void> = [];
    const gwRequest = vi.fn(
      () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    );
    const deps = buildDeps({ gwRequest });
    const controller = createDesensitizeController(deps);
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    const run = (text: string) => {
      const pop = controller.openPopover(btn);
      pop.querySelector<HTMLTextAreaElement>("#ds-src")!.value = text;
      pop.querySelector<HTMLButtonElement>("#ds-run")!.click();
      return pop;
    };
    try {
      const first = run("测试一");
      controller.closePopover();
      const second = run("测试二");
      expect(pending).toHaveLength(2);
      pending[0]({ rewritten: "过期结果" });
      await Promise.resolve();
      await Promise.resolve();
      expect(first.isConnected).toBe(false);
      expect(readDraft(deps.storage, DRAFT_TGT_KEY)).toBe("");
      vi.advanceTimersByTime(300);
      expect(second.querySelector("#ds-status")?.textContent).toBe("生成中 0.3s");
      pending[1]({ rewritten: "本轮结果" });
      await Promise.resolve();
      await Promise.resolve();
      expect(second.querySelector<HTMLTextAreaElement>("#ds-tgt")?.value).toBe("本轮结果");
      expect(readDraft(deps.storage, DRAFT_TGT_KEY)).toBe("本轮结果");
    } finally {
      controller.closePopover();
      vi.useRealTimers();
    }
  });

  it("shows a friendly error message when the rewrite request fails", async () => {
    const gwRequest = vi.fn().mockRejectedValue(new Error("fetch failed"));
    const deps = buildDeps({ gwRequest });
    const controller = createDesensitizeController(deps);
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    const pop = controller.openPopover(btn);

    const src = pop.querySelector<HTMLTextAreaElement>("#ds-src") as HTMLTextAreaElement;
    src.value = "帮我改写这段话";
    const run = pop.querySelector<HTMLButtonElement>("#ds-run") as HTMLButtonElement;

    run.click();
    await vi.waitFor(() =>
      expect(pop.querySelector("#ds-status")?.textContent).toContain("还没连上网关"),
    );
    controller.closePopover();
  });

  it.each([
    ["request timed out: synthetic-secret", "timeout", "没有及时回应"],
    ["fetch failed: synthetic-secret", "network", "还没连上网关"],
    ["上游模型响应异常 (503) synthetic-secret", "upstream", "上游模型出错了"],
    ["synthetic-secret", "redacted", "改写没有完成"],
    ["保密文本 synthetic-secret", "redacted", "改写没有完成"],
  ])("reports only a categorical diagnostic for %s", async (message, category, status) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = buildDeps({
      gwRequest: vi.fn().mockRejectedValue(new Error(message)),
    });
    const controller = createDesensitizeController(deps);
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    try {
      const pop = controller.openPopover(btn);
      pop.querySelector<HTMLTextAreaElement>("#ds-src")!.value = "synthetic-private-draft";
      pop.querySelector<HTMLButtonElement>("#ds-run")!.click();
      await vi.waitFor(() =>
        expect(pop.querySelector("#ds-status")?.textContent).toContain(status),
      );
      expect(warn).toHaveBeenCalledExactlyOnceWith("[pinkie-desensitize] 改写失败", category);
      expect(JSON.stringify(warn.mock.calls)).not.toContain("synthetic-secret");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("synthetic-private-draft");
    } finally {
      controller.closePopover();
      btn.remove();
      warn.mockRestore();
    }
  });

  it("reports a not-ready status when no gateway request function is supplied", async () => {
    const deps = buildDeps({ gwRequest: undefined });
    const controller = createDesensitizeController(deps);
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    const pop = controller.openPopover(btn);

    const src = pop.querySelector<HTMLTextAreaElement>("#ds-src") as HTMLTextAreaElement;
    src.value = "帮我改写这段话";
    const run = pop.querySelector<HTMLButtonElement>("#ds-run") as HTMLButtonElement;

    run.click();
    await vi.waitFor(() =>
      expect(pop.querySelector("#ds-status")?.textContent).toContain("网关未就绪"),
    );
    controller.closePopover();
  });

  it("applies the rewritten text to the textarea and closes the popover", () => {
    const textarea = document.createElement("textarea");
    const setTextAreaValue = vi.fn();
    const toast = vi.fn();
    const deps = buildDeps({ getTextArea: () => textarea, setTextAreaValue, toast });
    const controller = createDesensitizeController(deps);
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    const pop = controller.openPopover(btn);

    const tgt = pop.querySelector<HTMLTextAreaElement>("#ds-tgt") as HTMLTextAreaElement;
    tgt.value = "最终结果";
    const apply = pop.querySelector<HTMLButtonElement>("#ds-apply") as HTMLButtonElement;
    apply.click();

    expect(setTextAreaValue).toHaveBeenCalledWith(textarea, "最终结果");
    expect(toast).toHaveBeenCalled();
    expect(controller.isPopoverOpen()).toBe(false);
  });

  it("mounts the stylesheet once", () => {
    const controller = createDesensitizeController(buildDeps());
    controller.ensureStyleMounted();
    controller.ensureStyleMounted();
    expect(document.querySelectorAll(`#${STYLE_ID}`).length).toBe(1);
  });
});
