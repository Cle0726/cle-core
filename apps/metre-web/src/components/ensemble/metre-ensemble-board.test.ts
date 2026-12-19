/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeVoiceStatus,
  MetreEnsembleBoard,
  type EnsembleBoardModel,
  type EnsembleBoardOpenPendingDetail,
  type EnsembleBoardSelectThreadDetail,
  type EnsembleVoiceView,
} from "./metre-ensemble-board.ts";

function makeVoice(overrides: Partial<EnsembleVoiceView> = {}): EnsembleVoiceView {
  return {
    threadId: "t1",
    parentThreadId: null,
    title: "主线任务",
    external: false,
    provider: null,
    mark: "run",
    endedAt: null,
    ...overrides,
  };
}

function makeModel(overrides: Partial<EnsembleBoardModel> = {}): EnsembleBoardModel {
  return {
    voices: [],
    pendingCount: 0,
    loading: false,
    stale: false,
    ...overrides,
  };
}

async function mountBoard(
  model: EnsembleBoardModel,
): Promise<{ container: HTMLDivElement; el: MetreEnsembleBoard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-ensemble-board .model=${model}></metre-ensemble-board>`, container);
  const el = container.querySelector("metre-ensemble-board") as MetreEnsembleBoard;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("describeVoiceStatus", () => {
  it("maps each mark to its Chinese label", () => {
    expect(describeVoiceStatus({ mark: "run", endedAt: null })).toBe("正在运行");
    expect(describeVoiceStatus({ mark: "wait", endedAt: null })).toBe("等待审批");
    expect(describeVoiceStatus({ mark: "fail", endedAt: null })).toBe("出错");
  });

  it("splits the done mark into 已完成 when it ran, and 安静 when it never ended", () => {
    expect(describeVoiceStatus({ mark: "done", endedAt: 1000 })).toBe("已完成");
    expect(describeVoiceStatus({ mark: "done", endedAt: null })).toBe("安静");
  });
});

describe("metre-ensemble-board", () => {
  it("keeps the narrow header title intact and lets the actions wrap underneath", async () => {
    const { el, container } = await mountBoard(makeModel());
    const root = el.shadowRoot!;
    const header = root.querySelector<HTMLElement>(".board-head")!;
    const title = header.querySelector("h2")!;
    expect(title.textContent?.trim()).toBe("总谱");
    const actions = header.querySelector<HTMLElement>(".board-head__actions")!;
    expect(
      Array.from(
        actions.querySelectorAll("button"),
        (button) => button.getAttribute("aria-label") || button.textContent?.trim(),
      ),
    ).toEqual(["暂停分谱", "全体收住", "刷新", "收起总谱"]);

    // jsdom doesn't lay out a shadow tree. Apply the actual rendered stylesheet
    // and a clone of the rendered nodes in light DOM to exercise the CSS cascade.
    // The CI screenshot wrapper separately measures the real rectangles at 820px.
    const style = document.createElement("style");
    style.textContent = MetreEnsembleBoard.styles.cssText;
    container.append(style);
    const narrowHeader = header.cloneNode(true) as HTMLElement;
    narrowHeader.style.width = "296px";
    container.append(narrowHeader);
    expect(getComputedStyle(narrowHeader).display).toBe("flex");
    expect(getComputedStyle(narrowHeader).flexWrap).toBe("wrap");
    const narrowTitle = narrowHeader.querySelector("h2")!;
    expect(getComputedStyle(narrowTitle.parentElement!).flexShrink).toBe("0");
    expect(getComputedStyle(narrowTitle).whiteSpace).toBe("nowrap");
    expect(getComputedStyle(narrowTitle).overflow).not.toBe("hidden");
    expect(getComputedStyle(narrowTitle).textOverflow).not.toBe("ellipsis");
    const actionStyle = getComputedStyle(narrowHeader.querySelector(".board-head__actions")!);
    expect(actionStyle.flexWrap).toBe("wrap");
    expect(actionStyle.maxWidth).toBe("100%");
  });

  it("shows the loading copy and no voice list while loading", async () => {
    const { el } = await mountBoard(makeModel({ loading: true }));
    expect(el.shadowRoot!.querySelector(".loading")?.textContent).toContain("正在读取总谱");
    expect(el.shadowRoot!.querySelector(".voice-list")).toBeNull();
  });

  it("shows the empty-state message when there are no voices", async () => {
    const { el } = await mountBoard(makeModel());
    expect(el.shadowRoot!.querySelector(".empty-state")?.textContent).toContain("当前没有活跃声部");
  });

  it("shows the stale banner only when model.stale is true", async () => {
    const stale = await mountBoard(makeModel({ stale: true, voices: [makeVoice()] }));
    expect(stale.el.shadowRoot!.querySelector(".stale-banner")?.textContent).toContain(
      "连接已断开",
    );

    const fresh = await mountBoard(makeModel({ voices: [makeVoice()] }));
    expect(fresh.el.shadowRoot!.querySelector(".stale-banner")).toBeNull();
  });

  it("renders the pending count badge and highlights it only when pendingCount > 0", async () => {
    const none = await mountBoard(makeModel({ pendingCount: 0 }));
    const noneBadge = none.el.shadowRoot!.querySelector(".pending-badge")!;
    expect(noneBadge.textContent).toContain("0");
    expect(noneBadge.classList.contains("has-pending")).toBe(false);

    const some = await mountBoard(makeModel({ pendingCount: 3 }));
    const someBadge = some.el.shadowRoot!.querySelector(".pending-badge")!;
    expect(someBadge.textContent).toContain("3");
    expect(someBadge.classList.contains("has-pending")).toBe(true);
  });

  it("sorts voices by mark priority (fail, wait, run, done) then by title", async () => {
    const voices = [
      makeVoice({ threadId: "a", title: "B声部", mark: "done", endedAt: 1 }),
      makeVoice({ threadId: "b", title: "A声部", mark: "fail" }),
      makeVoice({ threadId: "c", title: "C声部", mark: "wait" }),
      makeVoice({ threadId: "d", title: "D声部", mark: "run" }),
    ];
    const { el } = await mountBoard(makeModel({ voices }));
    const titles = Array.from(el.shadowRoot!.querySelectorAll(".voice-item .title")).map(
      (node) => node.textContent,
    );
    expect(titles).toEqual(["A声部", "C声部", "D声部", "B声部"]);
  });

  it.each(["row", "pending button"])(
    "preserves focus on the same %s as its voice moves in both directions",
    async (target) => {
      const voices = (title: string) => [
        makeVoice({ threadId: "a", title: "M", mark: "wait" }),
        makeVoice({ threadId: "b", title, mark: "wait" }),
        makeVoice({ threadId: "c", title: "T", mark: "wait" }),
      ];
      const { el } = await mountBoard(makeModel({ voices: voices("A") }));
      const root = el.shadowRoot!;
      const row = () => root.querySelector<HTMLElement>('[data-thread-id="b"]')!;
      const control = () =>
        target === "row" ? row() : row().querySelector<HTMLButtonElement>(".pending-action")!;
      const focused = control();
      focused.focus();
      await el.updateComplete;
      expect(root.activeElement).toBe(focused);

      // jsdom keeps focus on an existing subtree during a move. Emulate Chromium's
      // synchronous blur only when the focused row itself is moved by the renderer.
      const list = row().parentElement!;
      const insertBefore = list.insertBefore.bind(list);
      const move = vi.spyOn(list, "insertBefore").mockImplementation((node, anchor) => {
        const displacedFocus = node === row() && root.activeElement === focused;
        const inserted = insertBefore(node, anchor);
        if (displacedFocus) {
          focused.blur();
        }
        return inserted;
      });
      try {
        for (const [name, order] of [
          ["Z", ["a", "c", "b"]],
          ["A", ["b", "a", "c"]],
        ] as const) {
          el.model = makeModel({ voices: voices(name) });
          await el.updateComplete;
          expect(
            Array.from(
              root.querySelectorAll<HTMLElement>(".voice-item"),
              (item) => item.dataset.threadId,
            ),
          ).toEqual(order);
          expect(control()).toBe(focused);
          expect(root.activeElement).toBe(focused);
        }
      } finally {
        move.mockRestore();
      }
    },
  );

  it("does not move focus back to the board if the user has already left it", async () => {
    const b = makeVoice({ threadId: "b", title: "A", mark: "wait" });
    const a = makeVoice({ threadId: "a", title: "M", mark: "wait" });
    const { el } = await mountBoard(makeModel({ voices: [a, b] }));
    const root = el.shadowRoot!;
    root.querySelector<HTMLElement>('[data-thread-id="b"]')!.focus();
    await el.updateComplete;
    const outside = document.body.appendChild(document.createElement("button"));
    outside.focus();

    el.model = makeModel({ voices: [a, { ...b, title: "Z" }] });
    await el.updateComplete;
    expect(document.activeElement).toBe(outside);
    expect(root.activeElement).toBeNull();
  });

  it("marks a voice with a parentThreadId as nested with the ↳ marker", async () => {
    const voices = [makeVoice({ threadId: "child", parentThreadId: "parent" })];
    const { el } = await mountBoard(makeModel({ voices }));
    const item = el.shadowRoot!.querySelector(".voice-item")!;
    expect(item.classList.contains("nested")).toBe(true);
    expect(item.querySelector(".nested-marker")).not.toBeNull();
  });

  it("shows the external engine badge with the provider name only for external voices", async () => {
    const voices = [
      makeVoice({ threadId: "ext", external: true, provider: "Claude" }),
      makeVoice({ threadId: "int", title: "内置" }),
    ];
    const { el } = await mountBoard(makeModel({ voices }));
    const items = el.shadowRoot!.querySelectorAll(".voice-item");
    expect(items[0]!.querySelector(".badge-external")?.textContent).toBe("Claude");
    expect(items[1]!.querySelector(".badge-external")).toBeNull();
  });

  it("toggles the pending-only filter when the pending badge is clicked", async () => {
    const voices = [
      makeVoice({ threadId: "w", title: "待审", mark: "wait" }),
      makeVoice({ threadId: "r", title: "运行中", mark: "run" }),
    ];
    const { el } = await mountBoard(makeModel({ voices, pendingCount: 1 }));
    expect(el.shadowRoot!.querySelectorAll(".voice-item")).toHaveLength(2);

    const badge = el.shadowRoot!.querySelector(".pending-badge") as HTMLButtonElement;
    badge.click();
    await el.updateComplete;

    expect(el.shadowRoot!.querySelectorAll(".voice-item")).toHaveLength(1);
    expect(el.shadowRoot!.querySelector(".voice-item .title")?.textContent).toBe("待审");

    badge.click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelectorAll(".voice-item")).toHaveLength(2);
  });

  it("shows the pending-only empty message when the filter clears the list", async () => {
    const voices = [makeVoice({ mark: "run" })];
    const { el } = await mountBoard(makeModel({ voices }));
    const badge = el.shadowRoot!.querySelector(".pending-badge") as HTMLButtonElement;
    badge.click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".empty-state")?.textContent).toContain("没有待答事项");
  });

  it("dispatches metre-board-refresh when the refresh button is clicked", async () => {
    const { el } = await mountBoard(makeModel());
    const handler = vi.fn();
    el.addEventListener("metre-board-refresh", handler);
    (el.shadowRoot!.querySelector(".refresh-btn") as HTMLButtonElement).click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("dispatches metre-board-select-thread with the clicked voice's threadId, bubbling and composed", async () => {
    const voices = [makeVoice({ threadId: "t-42" })];
    const { el } = await mountBoard(makeModel({ voices }));
    const handler = vi.fn();
    el.addEventListener("metre-board-select-thread", (event) =>
      handler((event as CustomEvent<EnsembleBoardSelectThreadDetail>).detail),
    );
    (el.shadowRoot!.querySelector(".voice-item") as HTMLElement).dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    expect(handler).toHaveBeenCalledWith({ threadId: "t-42" });
  });

  it("dispatches metre-board-open-pending with the voice's threadId when its action button is clicked, without also selecting it", async () => {
    const voices = [makeVoice({ threadId: "t-wait", mark: "wait" })];
    const { el } = await mountBoard(makeModel({ voices }));
    const openHandler = vi.fn();
    const selectHandler = vi.fn();
    el.addEventListener("metre-board-open-pending", (event) =>
      openHandler((event as CustomEvent<EnsembleBoardOpenPendingDetail>).detail),
    );
    el.addEventListener("metre-board-select-thread", selectHandler);
    (el.shadowRoot!.querySelector(".pending-action") as HTMLButtonElement).click();
    expect(openHandler).toHaveBeenCalledWith({ threadId: "t-wait" });
    expect(selectHandler).not.toHaveBeenCalled();
  });

  it("leaves Enter on a pending-action button to its native activation", async () => {
    const voices = [
      makeVoice({ threadId: "failed-first", mark: "fail" }),
      makeVoice({ threadId: "waiting-second", mark: "wait" }),
    ];
    const { el } = await mountBoard(makeModel({ voices }));
    const selectHandler = vi.fn();
    el.addEventListener("metre-board-select-thread", selectHandler);
    const button = el.shadowRoot!.querySelector<HTMLButtonElement>(".pending-action")!;
    button.focus();
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    button.dispatchEvent(enter);

    expect(selectHandler).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(false);
  });

  it("keeps a nested external voice identifiable beside its pending action", async () => {
    const provider = "external".repeat(8);
    const voice = makeVoice({ parentThreadId: "parent", external: true, provider, mark: "wait" });
    const { el, container } = await mountBoard(makeModel({ voices: [voice] }));
    // Exercise the rendered CSS outside the shadow tree, as for the narrow header.
    const style = document.createElement("style");
    style.textContent = MetreEnsembleBoard.styles.cssText;
    const row = el.shadowRoot!.querySelector(".voice-item")!.cloneNode(true) as HTMLElement;
    container.append(style, row);
    expect(getComputedStyle(row).flexWrap).toBe("wrap");
    expect(getComputedStyle(row.querySelector(".title")!).flexBasis).toBe("4em");
    const badge = row.querySelector(".badge-external")!;
    expect(badge.textContent).toBe(provider);
    expect(getComputedStyle(badge).overflowWrap).toBe("anywhere");
    expect(row.querySelector(".pending-action")?.textContent?.trim()).toBe("去处理");
  });

  it("returns a resolved pending button's focus to its own retained row after reordering", async () => {
    const a = makeVoice({ threadId: "a", title: "A", mark: "wait" });
    const b = makeVoice({ threadId: "b", title: "B", mark: "wait" });
    const c = makeVoice({ threadId: "c", title: "C", mark: "wait" });
    const { el } = await mountBoard(makeModel({ voices: [a, b, c], pendingCount: 3 }));
    const root = el.shadowRoot!;
    const row = root.querySelector<HTMLElement>('[data-thread-id="b"]')!;
    row.querySelector("button")!.focus();
    await el.updateComplete;
    const select = vi.fn();
    el.addEventListener("metre-board-select-thread", (event) =>
      select((event as CustomEvent<EnsembleBoardSelectThreadDetail>).detail.threadId),
    );

    el.model = makeModel({ voices: [a, { ...b, mark: "run" }, c], pendingCount: 2 });
    await el.updateComplete;
    expect(row.querySelector("button")).toBeNull();
    expect(root.activeElement).toBe(row);
    expect(row.tabIndex).toBe(0);
    expect(select).not.toHaveBeenCalled();
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(select).toHaveBeenCalledExactlyOnceWith("b");
  });

  it("does not restore a resolved pending action filtered out of the list", async () => {
    const a = makeVoice({ threadId: "a", mark: "wait" });
    const b = makeVoice({ threadId: "b", mark: "wait" });
    const { el } = await mountBoard(makeModel({ voices: [a, b], pendingCount: 2 }));
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".pending-badge")!.click();
    await el.updateComplete;
    root.querySelector<HTMLButtonElement>('[data-thread-id="b"] button')!.focus();
    await el.updateComplete;
    el.model = makeModel({ voices: [a, { ...b, mark: "done" }], pendingCount: 1 });
    await el.updateComplete;
    expect(root.querySelector('[data-thread-id="b"]')).toBeNull();
    expect(root.activeElement).toBeNull();
  });

  it("does not transfer a removed voice's focused pending action to a neighbor", async () => {
    const voices = ["a", "b", "c"].map((id) => makeVoice({ threadId: id, title: id, mark: "wait" }));
    const { el } = await mountBoard(makeModel({ voices, pendingCount: 3 }));
    const root = el.shadowRoot!;
    const button = root.querySelector<HTMLButtonElement>('[data-thread-id="b"] button')!;
    button.focus();
    const onOpen = vi.fn();
    el.addEventListener("metre-board-open-pending", onOpen);

    el.model = makeModel({ voices: voices.filter((voice) => voice.threadId !== "b"), pendingCount: 2 });
    await el.updateComplete;

    expect(button.isConnected).toBe(false);
    expect(root.activeElement).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
    expect(root.querySelectorAll('.voice-item[tabindex="0"]')).toHaveLength(1);
  });

  it("keeps the active voice and its Enter action when an earlier voice disappears", async () => {
    const voices = ["a", "b", "c"].map((id) => makeVoice({ threadId: id, title: id }));
    const { el } = await mountBoard(makeModel({ voices }));
    const root = el.shadowRoot!;
    const row = root.querySelector<HTMLElement>('[data-thread-id="b"]')!;
    row.focus();
    const selected = vi.fn();
    el.addEventListener("metre-board-select-thread", (event) =>
      selected((event as CustomEvent<EnsembleBoardSelectThreadDetail>).detail.threadId),
    );

    el.model = makeModel({ voices: voices.slice(1) });
    await el.updateComplete;

    expect(root.activeElement).toBe(row);
    expect(row.dataset.threadId).toBe("b");
    expect(row.getAttribute("tabindex")).toBe("0");
    expect(row.getAttribute("aria-selected")).toBe("true");
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(selected).toHaveBeenCalledExactlyOnceWith("b");
  });

  it("only shows the pending-action button for voices marked wait", async () => {
    const voices = [makeVoice({ threadId: "w", mark: "wait" }), makeVoice({ threadId: "r", mark: "run" })];
    const { el } = await mountBoard(makeModel({ voices }));
    const items = el.shadowRoot!.querySelectorAll(".voice-item");
    expect(items[0]!.querySelector(".pending-action")).not.toBeNull();
    expect(items[1]!.querySelector(".pending-action")).toBeNull();
  });

  it("moves focus between voice items on ArrowDown/ArrowUp and selects the focused one on Enter", async () => {
    const voices = [
      makeVoice({ threadId: "a", title: "A", mark: "fail" }),
      makeVoice({ threadId: "b", title: "B", mark: "run" }),
    ];
    const { el } = await mountBoard(makeModel({ voices }));
    const handler = vi.fn();
    el.addEventListener("metre-board-select-thread", (event) =>
      handler((event as CustomEvent<EnsembleBoardSelectThreadDetail>).detail),
    );
    const list = el.shadowRoot!.querySelector(".voice-list") as HTMLElement;

    list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await el.updateComplete;
    const items = el.shadowRoot!.querySelectorAll(".voice-item");
    expect(items[1]!.getAttribute("aria-selected")).toBe("true");
    expect(items[0]!.getAttribute("aria-selected")).toBe("false");

    list.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(handler).toHaveBeenCalledWith({ threadId: "b" });
  });
});

it("ignores a click on a removed voice before the board renders", async () => {
  const { el } = await mountBoard(makeModel({ voices: [makeVoice({ threadId: "old" })] }));
  const select = vi.fn();
  el.addEventListener("metre-board-select-thread", select);
  const row = el.shadowRoot!.querySelector<HTMLElement>(".voice-item")!;
  el.model = makeModel({ voices: [] });
  row.click();
  expect(select).not.toHaveBeenCalled();
});

it("ignores a resolved pending action without selecting its voice", async () => {
  const voice = makeVoice({ threadId: "v", mark: "wait" });
  const { el } = await mountBoard(makeModel({ voices: [voice] }));
  const action = vi.fn();
  el.addEventListener("metre-board-open-pending", action);
  el.addEventListener("metre-board-select-thread", action);
  const button = el.shadowRoot!.querySelector<HTMLButtonElement>(".pending-action")!;
  el.model = makeModel({ voices: [{ ...voice, mark: "run" }] });
  button.click();
  expect(action).not.toHaveBeenCalled();
});
