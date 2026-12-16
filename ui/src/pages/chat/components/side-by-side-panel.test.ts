// Control UI tests cover the native side-by-side panel component (K6-8d).
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIDE_BY_SIDE_COPY, SIDE_BY_SIDE_WORDS } from "../side-by-side-helpers.ts";
import "./side-by-side-panel.ts";
import type {
  SideBySidePanel,
  SideBySidePanelHandlers,
  SideBySidePanelView,
} from "./side-by-side-panel.ts";

function mount(view: SideBySidePanelView | null, handlers: SideBySidePanelHandlers | null) {
  const el = document.createElement("laolao-side-by-side-panel") as SideBySidePanel;
  el.view = view;
  el.handlers = handlers;
  document.body.append(el);
  return el;
}

function baseView(overrides: Partial<SideBySidePanelView> = {}): SideBySidePanelView {
  return {
    key: "agent:main:internal-session-effects:pinkie-side-0f1e2d3c-4b5a-4968-8776-a5a5a5a5a5a5-left",
    metre: false,
    busy: false,
    question: "",
    view: {
      phase: "running",
      models: ["p/a", "p/b"],
      sides: {
        left: { model: "p/a", status: "running" },
        right: { model: "p/b", status: "running" },
      },
    },
    texts: { left: "", right: "" },
    words: SIDE_BY_SIDE_WORDS.default,
    ...overrides,
  };
}

function noopHandlers(): SideBySidePanelHandlers {
  return {
    onStopAll: vi.fn(),
    onStopSide: vi.fn(),
    onAdopt: vi.fn(),
    onDiscard: vi.fn(),
    onDismissLost: vi.fn(),
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("SideBySidePanel", () => {
  it("renders nothing without a view", async () => {
    const el = mount(null, null);
    await el.updateComplete;
    expect(el.querySelector(".pinkie-sbs")).toBeNull();
  });

  it("renders the lost phase with the dismiss button", async () => {
    const handlers = noopHandlers();
    const el = mount(baseView({ view: { phase: "lost", message: "丢了" } }), handlers);
    await el.updateComplete;
    const section = el.querySelector<HTMLElement>(".pinkie-sbs");
    expect(section?.dataset.phase).toBe("lost");
    expect(el.querySelector(".pinkie-sbs__lost")?.textContent).toBe("丢了");
    el.querySelector<HTMLButtonElement>(".pinkie-sbs__btn")?.click();
    expect(handlers.onDismissLost).toHaveBeenCalledOnce();
  });

  it("renders two columns with model labels, status and the stop-all control", async () => {
    const handlers = noopHandlers();
    const names = new Map([["p/a", "模型甲"]]);
    const el = mount(baseView({ question: "讲讲光合作用", modelNames: names }), handlers);
    await el.updateComplete;
    expect(el.querySelector(".pinkie-sbs__ask")?.textContent).toBe("讲讲光合作用");
    const cols = el.querySelectorAll<HTMLElement>(".pinkie-sbs__col");
    expect(cols).toHaveLength(2);
    expect(cols[0]?.dataset.side).toBe("left");
    expect(cols[0]?.querySelector(".pinkie-sbs__model")?.textContent).toBe("模型甲");
    expect(cols[1]?.querySelector(".pinkie-sbs__model")?.textContent).toBe("p/b");
    expect(el.querySelector(".pinkie-sbs__stop-all")).not.toBeNull();
    el.querySelector<HTMLButtonElement>(".pinkie-sbs__stop-all")?.click();
    expect(handlers.onStopAll).toHaveBeenCalledOnce();
    el.querySelector<HTMLButtonElement>(".pinkie-sbs__stop")?.click();
    expect(handlers.onStopSide).toHaveBeenCalledWith("left");
  });

  it("shows the failure reason and disables adopt for a failed side", async () => {
    const el = mount(
      baseView({
        view: {
          phase: "running",
          models: ["p/a", "p/b"],
          sides: {
            left: { model: "p/a", status: "error", error: "出错了" },
            right: { model: "p/b", status: "running" },
          },
        },
      }),
      noopHandlers(),
    );
    await el.updateComplete;
    const leftCol = el.querySelector<HTMLElement>('.pinkie-sbs__col[data-side="left"]');
    expect(leftCol?.querySelector(".pinkie-sbs__why")?.textContent?.trim()).toBe(
      `${SIDE_BY_SIDE_COPY.failurePrefix}出错了`,
    );
    expect(leftCol?.querySelector<HTMLButtonElement>(".pinkie-sbs__adopt")?.disabled).toBe(true);
  });

  it("shows usage totals and forwards discard", async () => {
    const handlers = noopHandlers();
    const el = mount(
      baseView({
        view: {
          phase: "final",
          models: ["p/a", "p/b"],
          sides: {
            left: { model: "p/a", status: "final" },
            right: { model: "p/b", status: "final" },
          },
          usage: {
            total: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
            sides: { left: { inputTokens: 5, outputTokens: 10, totalTokens: 15 } },
          },
        },
      }),
      handlers,
    );
    await el.updateComplete;
    expect(el.querySelector(".pinkie-sbs__total")?.textContent).toContain("30");
    const discard = el.querySelector<HTMLButtonElement>(".pinkie-sbs__discard");
    expect(discard?.disabled).toBe(false);
    discard?.click();
    expect(handlers.onDiscard).toHaveBeenCalledOnce();
  });
});

describe("SideBySidePanel side names", () => {
  const { leftModel, rightModel, stop } = SIDE_BY_SIDE_COPY;

  function checkSide(el: SideBySidePanel, side: "left" | "right", name: string) {
    const column = el.querySelector<HTMLElement>(`article[data-side="${side}"]`)!;
    expect(column.getAttribute("aria-label")).toBe(name);
    for (const button of column.querySelectorAll("button")) {
      expect(button.getAttribute("aria-label")).toBe(`${button.textContent?.trim()}，${name}`);
    }
    return column;
  }

  it.each(["default", "metre"] as const)("distinguishes equal model names in %s", async (mode) => {
    const words = SIDE_BY_SIDE_WORDS[mode];
    const modelNames = new Map([
      ["p/a", "同名"],
      ["p/b", "同名"],
    ]);
    const el = mount(baseView({ metre: mode === "metre", words, modelNames }), null);
    await el.updateComplete;
    for (const [side, label] of [
      ["left", leftModel],
      ["right", rightModel],
    ] as const) {
      const col = checkSide(el, side, `${label}：同名`);
      expect(col.querySelector(".pinkie-sbs__stop")?.textContent?.trim()).toBe(stop);
      const adopt = col.querySelector<HTMLButtonElement>(".pinkie-sbs__adopt")!;
      expect(adopt.textContent?.trim()).toBe(words.adopt);
      expect(adopt.disabled).toBe(true);
    }
    expect(el.querySelector('[role="region"]')?.getAttribute("aria-label")).toBe(
      SIDE_BY_SIDE_COPY.title,
    );
    for (const selector of [".pinkie-sbs__stop-all", ".pinkie-sbs__discard"]) {
      expect(el.querySelector(selector)?.hasAttribute("aria-label")).toBe(false);
    }
  });

  it.each([undefined, "", "   ", "p/a"])(
    "uses only the side when the display name is %j",
    async (name) => {
      const modelNames = name == null ? null : new Map([["p/a", name]]);
      const el = mount(baseView({ modelNames }), null);
      await el.updateComplete;
      checkSide(el, "left", leftModel);
      const right = checkSide(el, "right", rightModel);
      expect(right.querySelector(".pinkie-sbs__model")?.textContent).toBe("p/b");
    },
  );

  it("keeps unlabelled model slots distinct without inventing identifiers", async () => {
    const el = mount(baseView({ view: { phase: "running" } }), null);
    await el.updateComplete;
    checkSide(el, "left", leftModel);
    checkSide(el, "right", rightModel);
  });

  it("refreshes names in place without affecting another panel or keyboard focus", async () => {
    const view = {
      phase: "choosing",
      models: ["p/a", "p/b"],
      sides: { left: { status: "final" }, right: { status: "error" } },
    };
    const first = mount(baseView({ view }), null);
    const second = mount(baseView({ view }), null);
    await Promise.all([first.updateComplete, second.updateComplete]);
    const button = first.querySelector<HTMLButtonElement>(".pinkie-sbs__adopt")!;
    button.focus();
    first.view = baseView({
      view,
      metre: true,
      modelNames: new Map([["p/a", "新名称"]]),
      words: SIDE_BY_SIDE_WORDS.metre,
    });
    await first.updateComplete;
    const left = checkSide(first, "left", `${leftModel}：新名称`);
    expect(left.querySelector(".pinkie-sbs__adopt")).toBe(button);
    expect(button.textContent?.trim()).toBe(SIDE_BY_SIDE_WORDS.metre.adopt);
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(first.querySelector(".pinkie-sbs__stop")).toBeNull();
    const right = checkSide(first, "right", rightModel);
    expect(right.querySelector<HTMLButtonElement>(".pinkie-sbs__adopt")?.disabled).toBe(true);
    checkSide(second, "left", leftModel);
    checkSide(second, "right", rightModel);
  });
});
