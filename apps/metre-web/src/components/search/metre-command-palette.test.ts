// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./metre-command-palette.js";
import type {
  MetreCommandPalette,
  MetreCommandPaletteCandidate,
} from "./metre-command-palette.js";

const CANDIDATES: readonly MetreCommandPaletteCandidate[] = [
  { id: "session-1", kind: "session", label: "部署流水线会话" },
  { id: "action-new", kind: "action", label: "新建会话", shortcutKeys: ["Ctrl", "N"] },
  { id: "session-2", kind: "session", label: "重构侧栏" },
];

function mountPalette(): MetreCommandPalette {
  const el = document.createElement("metre-command-palette") as MetreCommandPalette;
  document.body.appendChild(el);
  return el;
}

function queryInput(el: MetreCommandPalette): HTMLInputElement | null | undefined {
  return el.shadowRoot?.querySelector<HTMLInputElement>(".palette-input");
}

describe("metre-command-palette", () => {
  let el: MetreCommandPalette;

  beforeEach(() => {
    el = mountPalette();
    el.candidates = CANDIDATES;
  });

  afterEach(() => {
    el.remove();
  });

  it("ignores a withdrawn command and a closing palette before repaint", async () => {
    el.open = true;
    await el.updateComplete;
    const run = vi.fn();
    el.addEventListener("metre-command-run", run);
    const first = () => el.shadowRoot!.querySelector<HTMLElement>('[role="option"]')!;
    el.candidates = CANDIDATES.slice(1);
    first().click();
    expect(run).not.toHaveBeenCalled();
    await el.updateComplete;
    first().click();
    expect(run).toHaveBeenCalledTimes(1);
    el.open = false;
    first().click();
    queryInput(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("renders nothing while closed", async () => {
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector(".backdrop")).toBeNull();
  });

  it("renders an accessible dialog with a combobox input once opened", async () => {
    el.open = true;
    await el.updateComplete;
    const dialog = el.shadowRoot?.querySelector(".dialog");
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute("role")).toBe("dialog");
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    const input = queryInput(el);
    expect(input?.getAttribute("role")).toBe("combobox");
    expect(input?.getAttribute("aria-controls")).toBe("metre-command-listbox");
  });

  it("renders every candidate unscored, in original order, for a blank query", async () => {
    el.open = true;
    await el.updateComplete;
    const labels = Array.from(el.shadowRoot?.querySelectorAll(".result-item .label") ?? []).map(
      (node) => node.textContent?.trim(),
    );
    expect(labels).toEqual(CANDIDATES.map((candidate) => candidate.label));
  });

  it("shows a category badge derived from each candidate's kind", async () => {
    el.open = true;
    await el.updateComplete;
    const badges = Array.from(
      el.shadowRoot?.querySelectorAll(".result-item .category-badge") ?? [],
    ).map((node) => node.textContent?.trim());
    expect(badges).toEqual(["会话", "操作", "会话"]);
  });

  it("shows a shortcut-keys badge only for candidates that supply one", async () => {
    el.open = true;
    await el.updateComplete;
    const items = Array.from(el.shadowRoot?.querySelectorAll(".result-item") ?? []);
    expect(items[0]?.querySelectorAll("kbd").length).toBe(0);
    const keys = Array.from(items[1]?.querySelectorAll("kbd") ?? []).map((n) => n.textContent);
    expect(keys).toEqual(["Ctrl", "N"]);
    expect(items[2]?.querySelectorAll("kbd").length).toBe(0);
  });

  it("filters results as the user types a query", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el);
    expect(input).not.toBeNull();
    if (!input) {
      return;
    }
    input.value = "侧栏";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await el.updateComplete;
    const labels = Array.from(el.shadowRoot?.querySelectorAll(".result-item .label") ?? []).map(
      (node) => node.textContent?.trim(),
    );
    expect(labels).toEqual(["重构侧栏"]);
  });

  it("shows the empty state when no candidate matches the query", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el);
    if (!input) {
      throw new Error("input not found");
    }
    input.value = "zzzzzz";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot?.querySelectorAll(".result-item").length).toBe(0);
    expect(el.shadowRoot?.querySelector(".empty-state")?.textContent?.trim().length).toBeGreaterThan(
      0,
    );
  });

  it("selects the first result by default when opened", async () => {
    el.open = true;
    await el.updateComplete;
    const items = el.shadowRoot?.querySelectorAll(".result-item") ?? [];
    expect(items[0]?.classList.contains("selected")).toBe(true);
    expect(items[1]?.classList.contains("selected")).toBe(false);
  });

  function activeLabel(): string | null {
    const target = queryInput(el)?.getAttribute("aria-activedescendant");
    const option = target ? el.shadowRoot?.getElementById(target) : null;
    if (target) {
      expect(option?.getAttribute("aria-selected")).toBe("true");
    }
    return option?.querySelector(".label")?.textContent ?? null;
  }

  it("keeps the highlighted command by identity across fresh, reordered session lists", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el)!;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await el.updateComplete;
    expect(activeLabel()).toBe("新建会话");
    expect(el.shadowRoot?.activeElement).toBe(input);
    const intents: string[] = [];
    el.addEventListener("metre-command-run", (event) => {
      intents.push((event as CustomEvent<{ commandId: string }>).detail.commandId);
    });

    el.candidates = [
      { id: "inserted", kind: "session", label: "刚更新的会话" },
      ...CANDIDATES.map((item) => ({ ...item })),
    ];
    // A host update has already replaced the data, even if Lit has not painted it yet.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await el.updateComplete;
    expect([activeLabel(), intents]).toEqual(["新建会话", ["action-new"]]);
    expect(el.shadowRoot?.activeElement).toBe(input);
  });

  it("never jumps to a neighbor or retains a dangling active option after the selected result disappears", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el)!;
    const press = (key: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    const intents: string[] = [];
    el.addEventListener("metre-command-run", (event) => {
      intents.push((event as CustomEvent<{ commandId: string }>).detail.commandId);
    });
    press("ArrowDown");
    await el.updateComplete;
    el.candidates = [CANDIDATES[0]!, CANDIDATES[2]!];
    press("Enter");
    await el.updateComplete;
    expect([activeLabel(), intents]).toEqual([null, []]);
    expect(el.shadowRoot?.querySelector('[role="option"][aria-selected="true"]')).toBeNull();
    press("ArrowUp");
    await el.updateComplete;
    expect(activeLabel()).toBe("重构侧栏");

    el.candidates = [];
    await el.updateComplete;
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    expect(el.shadowRoot?.activeElement).toBe(input);
    expect(intents).toEqual([]);
  });

  it("clears a result that no longer matches the query after a live rename", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el)!;
    input.value = "侧栏";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await el.updateComplete;
    expect(activeLabel()).toBe("重构侧栏");

    el.candidates = CANDIDATES.map((item) =>
      item.id === "session-2" ? { ...item, label: "重构其他部分" } : { ...item },
    );
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[role="option"]')).toBeNull();
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    expect(el.shadowRoot?.activeElement).toBe(input);

    el.candidates = CANDIDATES;
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[role="option"]')).not.toBeNull();
    expect(activeLabel()).toBeNull();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await el.updateComplete;
    expect(activeLabel()).toBe("重构侧栏");
  });

  it("moves the selection with ArrowDown and wraps past the last row", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el);
    if (!input) {
      throw new Error("input not found");
    }
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await el.updateComplete;
    const items = el.shadowRoot?.querySelectorAll(".result-item") ?? [];
    expect(items[0]?.classList.contains("selected")).toBe(true);
  });

  it("moves the selection with ArrowUp and wraps past the first row", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el);
    if (!input) {
      throw new Error("input not found");
    }
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await el.updateComplete;
    const items = el.shadowRoot?.querySelectorAll(".result-item") ?? [];
    expect(items[2]?.classList.contains("selected")).toBe(true);
  });

  async function scrollablePalette() {
    el.candidates = Array.from({ length: 6 }, (_, i) => ({
      id: String(i),
      kind: "action" as const,
      label: `Command ${i}`,
    }));
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el)!;
    const list = el.shadowRoot!.querySelector<HTMLElement>('[role="listbox"]')!;
    const rows = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
    // jsdom has no layout. Model a bordered three-row viewport with a real scroll offset.
    vi.spyOn(list, "clientTop", "get").mockReturnValue(2);
    vi.spyOn(list, "clientHeight", "get").mockReturnValue(90);
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 200, 94));
    rows.forEach((row, i) => {
      vi.spyOn(row, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(0, 102 + i * 30 - list.scrollTop, 200, 30),
      );
    });
    async function press(key: string) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await el.updateComplete;
      expect(el.shadowRoot!.activeElement).toBe(input);
      return [activeLabel(), list.scrollTop];
    }
    return { list, input, rows, press };
  }

  it("reveals arrow selections at the nearest list edge, including wraparound", async () => {
    const { press } = await scrollablePalette();
    expect(await press("ArrowUp")).toEqual(["Command 5", 90]);
    expect(await press("ArrowDown")).toEqual(["Command 0", 0]);
    expect(await press("ArrowDown")).toEqual(["Command 1", 0]);
    expect(await press("ArrowDown")).toEqual(["Command 2", 0]);
    expect(await press("ArrowDown")).toEqual(["Command 3", 30]);
    expect(await press("ArrowUp")).toEqual(["Command 2", 30]);
  });

  it("reveals even the same first match after typing, not after an unrelated refresh", async () => {
    const { list, input } = await scrollablePalette();
    list.scrollTop = 90;
    el.candidates = [...el.candidates];
    await el.updateComplete;
    expect(list.scrollTop).toBe(90);
    // Pasting over selected text can also leave both the query and the ID unchanged.
    for (let i = 0; i < 2; i++) {
      list.scrollTop = 90;
      input.value = "Command";
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await el.updateComplete;
      expect([activeLabel(), list.scrollTop]).toEqual(["Command 0", 0]);
    }
  });

  it("ignores stationary pointer events from scrolling but still follows a moving mouse", async () => {
    const { rows, press } = await scrollablePalette();
    function hover(index: number, clientY: number) {
      for (const type of ["mouseenter", "mousemove"]) {
        rows[index]!.dispatchEvent(new MouseEvent(type, { clientX: 40, clientY }));
      }
    }
    el.shadowRoot!.querySelector(".backdrop")!.dispatchEvent(
      new MouseEvent("mouseenter", { clientX: 40, clientY: 115 }),
    );
    await press("ArrowUp");
    hover(3, 115);
    await el.updateComplete;
    expect(activeLabel()).toBe("Command 5");
    hover(3, 118);
    await el.updateComplete;
    expect(activeLabel()).toBe("Command 3");
  });

  it("dispatches metre-command-run with the selected candidate's id on Enter", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el);
    if (!input) {
      throw new Error("input not found");
    }
    let runId: string | null = null;
    el.addEventListener("metre-command-run", (event) => {
      runId = (event as CustomEvent<{ commandId: string }>).detail.commandId;
    });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(runId).toBe("session-1");
  });

  it("dispatches metre-command-run with the clicked candidate's id", async () => {
    el.open = true;
    await el.updateComplete;
    let runId: string | null = null;
    el.addEventListener("metre-command-run", (event) => {
      runId = (event as CustomEvent<{ commandId: string }>).detail.commandId;
    });
    const items = el.shadowRoot?.querySelectorAll<HTMLElement>(".result-item") ?? [];
    items[1]?.click();
    expect(runId).toBe("action-new");
  });

  it("dispatches metre-command-close on Escape", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el);
    if (!input) {
      throw new Error("input not found");
    }
    let closeCount = 0;
    el.addEventListener("metre-command-close", () => {
      closeCount += 1;
    });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(closeCount).toBe(1);
  });

  it("dispatches metre-command-close when the backdrop is clicked directly", async () => {
    el.open = true;
    await el.updateComplete;
    let closeCount = 0;
    el.addEventListener("metre-command-close", () => {
      closeCount += 1;
    });
    const backdrop = el.shadowRoot?.querySelector<HTMLElement>(".backdrop");
    backdrop?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(closeCount).toBe(1);
  });

  it("does not dispatch metre-command-close when the dialog panel itself is clicked", async () => {
    el.open = true;
    await el.updateComplete;
    let closeCount = 0;
    el.addEventListener("metre-command-close", () => {
      closeCount += 1;
    });
    const dialog = el.shadowRoot?.querySelector<HTMLElement>(".dialog");
    dialog?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(closeCount).toBe(0);
  });

  it("recovers combobox focus after a click on the dialog padding or empty message", async () => {
    el.candidates = [];
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el)!;
    for (const selector of [".dialog", ".empty-state"]) {
      // jsdom does not implement the browser's blur on a non-focusable surface.
      input.blur();
      el.shadowRoot!.querySelector<HTMLElement>(selector)!.click();
      expect(el.shadowRoot!.activeElement).toBe(input);
    }
  });

  it("leaves an option's chosen focus destination alone", async () => {
    const destination = document.createElement("button");
    document.body.append(destination);
    try {
      el.open = true;
      await el.updateComplete;
      el.addEventListener("metre-command-run", () => destination.focus(), { once: true });
      el.shadowRoot!.querySelector<HTMLElement>('[role="option"] .label')!.click();
      expect(document.activeElement).toBe(destination);
    } finally {
      destination.remove();
    }
  });

  it("resets the query and re-selects the first row each time it is reopened", async () => {
    el.open = true;
    await el.updateComplete;
    const input = queryInput(el);
    if (!input) {
      throw new Error("input not found");
    }
    input.value = "侧栏";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await el.updateComplete;
    el.open = false;
    await el.updateComplete;
    el.open = true;
    await el.updateComplete;
    expect(queryInput(el)?.value).toBe("");
    const labels = Array.from(el.shadowRoot?.querySelectorAll(".result-item .label") ?? []).map(
      (node) => node.textContent?.trim(),
    );
    expect(labels).toEqual(CANDIDATES.map((candidate) => candidate.label));
  });

  it("carries no third-party brand name anywhere in its rendered shadow DOM", async () => {
    el.open = true;
    await el.updateComplete;
    const banned = /openclaw|claude|anthropic|gpt|openai|碧翠/i;
    expect(el.shadowRoot?.innerHTML).not.toMatch(banned);
  });
});

describe("let the IME keep the mounted palette input", () => {
  let host: HTMLDivElement;
  let opener: HTMLButtonElement;
  let el: MetreCommandPalette;
  let input: HTMLInputElement;
  let closeCount: number;
  let intents: string[];
  let outerKeys: KeyboardEvent[];

  beforeEach(async () => {
    host = document.createElement("div");
    opener = document.createElement("button");
    opener.textContent = "启动假的命令面板";
    el = document.createElement("metre-command-palette") as MetreCommandPalette;
    el.candidates = [
      { id: "fixture-one", kind: "action", label: "测试选项甲" },
      { id: "fixture-two", kind: "action", label: "测试选项乙" },
    ];
    closeCount = 0;
    intents = [];
    outerKeys = [];
    el.addEventListener("metre-command-close", () => {
      closeCount += 1;
      el.open = false;
    });
    el.addEventListener("metre-command-run", (event) => {
      // The harness never mounts a command executor or an app.
      intents.push((event as CustomEvent<{ commandId: string }>).detail.commandId);
    });
    host.addEventListener("keydown", (event) => outerKeys.push(event));
    host.append(opener, el);
    document.body.append(host);
    opener.focus();
    el.open = true;
    await el.updateComplete;
    const field = queryInput(el);
    if (!field) {
      throw new Error("palette combobox missing");
    }
    input = field;
    expect(el.shadowRoot?.activeElement).toBe(input);
    input.value = "测试";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    await el.updateComplete;
  });

  afterEach(() => host.remove());

  function sendKey(key: string, mode: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      composed: true,
      cancelable: true,
      ...mode,
    });
    input.dispatchEvent(event);
    return event;
  }

  it.each([false, true])("keeps Tab in the modal combobox (shift=%s)", (shiftKey) => {
    const active = input.getAttribute("aria-activedescendant");
    expect(sendKey("Tab", { shiftKey }).defaultPrevented).toBe(true);
    expect(el.shadowRoot?.activeElement).toBe(input);
    expect(input.getAttribute("aria-activedescendant")).toBe(active);
    expect(closeCount).toBe(0);
    expect(intents).toEqual([]);
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }])(
    "leaves modified Tab to the host or browser (%o)",
    (modifiers) => {
      expect(sendKey("Tab", modifiers).defaultPrevented).toBe(false);
    },
  );

  it.each([
    ["Tab", { isComposing: true }],
    ["Tab", { keyCode: 229 }],
    ["Escape", { isComposing: true }],
    ["Enter", { isComposing: true }],
    ["ArrowDown", { isComposing: true }],
    ["ArrowUp", { isComposing: true }],
    ["Escape", { keyCode: 229 }],
    ["Enter", { keyCode: 229 }],
    ["ArrowDown", { keyCode: 229 }],
    ["ArrowUp", { keyCode: 229 }],
  ] as const)("leaves IME %s %o to the input method", async (key, mode) => {
    const previous = input.getAttribute("aria-activedescendant");
    expect(previous).toBe("metre-command-option-0");
    const event = sendKey(key, mode);
    await el.updateComplete;
    expect({
      composingSignal: event.isComposing || event.keyCode === 229,
      forwardedUncancelled: outerKeys.length === 1 && outerKeys[0] === event && !event.defaultPrevented,
      open: el.open,
      focusRetained: el.shadowRoot?.activeElement === input && input.isConnected,
      closeCount,
      intents,
      selection: input.getAttribute("aria-activedescendant"),
      query: input.value,
    }).toEqual({
      composingSignal: true,
      forwardedUncancelled: true,
      open: true,
      focusRetained: true,
      closeCount: 0,
      intents: [],
      selection: previous,
      query: "测试",
    });
  });

  it("respects claimed Enter and ignores auto-repeat while allowing arrow repeat", () => {
    input.addEventListener("keydown", (event) => event.preventDefault(), { capture: true, once: true });
    sendKey("Enter");
    sendKey("ArrowDown", { repeat: true });
    expect(sendKey("Enter", { repeat: true }).defaultPrevented).toBe(true);
    sendKey("Enter");
    expect(intents).toEqual(["fixture-two"]);
  });

  it("keeps ordinary arrow selection, Enter intent, Escape and focus return", async () => {
    expect(sendKey("ArrowDown").defaultPrevented).toBe(true);
    await el.updateComplete;
    expect(input.getAttribute("aria-activedescendant")).toBe("metre-command-option-1");
    expect(sendKey("Enter").defaultPrevented).toBe(true);
    expect(intents).toEqual(["fixture-two"]);
    expect(sendKey("Escape").defaultPrevented).toBe(true);
    await el.updateComplete;
    expect(closeCount).toBe(1);
    expect(el.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});
