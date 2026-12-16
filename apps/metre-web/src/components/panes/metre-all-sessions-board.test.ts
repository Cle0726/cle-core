/* @vitest-environment jsdom */
// DOM tests for <metre-all-sessions-board> -- see metre-all-sessions-board.ts
// module header for the component's contract (pure prop-in/event-out, no
// fabricated data, no dead "show more" button).

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import "./metre-all-sessions-board.js";
import type { MetreAllSessionsBoard, AllSessionsUsageStat } from "./metre-all-sessions-board.js";
import { buildAllSessionsView, type AllSessionsRow, type AllSessionsView } from "./all-sessions-store.js";

async function mount(): Promise<MetreAllSessionsBoard> {
  const el = document.createElement("metre-all-sessions-board") as MetreAllSessionsBoard;
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

function shadow(el: MetreAllSessionsBoard): ShadowRoot {
  const root = el.shadowRoot;
  if (root === null) {
    throw new Error("expected shadowRoot");
  }
  return root;
}

function row(overrides: Partial<AllSessionsRow> = {}): AllSessionsRow {
  return {
    key: "session-a",
    title: "会话 A",
    depth: 0,
    mark: "run",
    childCount: 0,
    ...overrides,
  };
}

function view(overrides: Partial<AllSessionsView> = {}): AllSessionsView {
  return {
    rows: [row()],
    runningCount: 1,
    waitingCount: 0,
    hiddenCount: 0,
    ...overrides,
  };
}

let el: MetreAllSessionsBoard;

beforeEach(async () => {
  el = await mount();
});

afterEach(() => {
  el.remove();
});

describe("metre-all-sessions-board loading state", () => {
  it("renders the honest Chinese loading placeholder with zero fake rows", async () => {
    el.loading = true;
    el.view = null;
    await el.updateComplete;

    const root = shadow(el);
    const placeholder = root.querySelector(".placeholder");
    expect(placeholder?.textContent).toContain("正在读取全部会话…");
    expect(root.querySelectorAll(".row").length).toBe(0);
  });

  it("does not claim to be loading once a view is set", async () => {
    el.loading = true;
    el.view = view();
    await el.updateComplete;

    const root = shadow(el);
    expect(root.querySelector(".placeholder")).toBeNull();
  });
});

describe("metre-all-sessions-board real view rendering", () => {
  it("renders real rows, running/waiting counts, and the hiddenCount label as non-button text", async () => {
    el.view = view({
      rows: [
        row({ key: "a", title: "会话 A", mark: "run" }),
        row({ key: "b", title: "会话 B", mark: "wait", depth: 1, childCount: 2 }),
      ],
      runningCount: 3,
      waitingCount: 2,
      hiddenCount: 5,
    });
    await el.updateComplete;

    const root = shadow(el);
    const rows = root.querySelectorAll(".row");
    expect(rows.length).toBe(2);

    const counts = root.querySelector(".counts")?.textContent ?? "";
    expect(counts).toContain("在跑 3");
    expect(counts).toContain("等你 2");

    const badge = root.querySelector(".badge");
    expect(badge?.textContent).toContain("2");

    const hiddenLabel = root.querySelector(".hidden-label");
    expect(hiddenLabel?.textContent).toContain("+5 条未展开");
    expect(hiddenLabel?.tagName.toLowerCase()).not.toBe("button");
    expect(root.querySelector("button.hidden-label")).toBeNull();
  });

  it("omits the hiddenCount label entirely when there is nothing hidden", async () => {
    el.view = view({ hiddenCount: 0 });
    await el.updateComplete;

    expect(shadow(el).querySelector(".hidden-label")).toBeNull();
  });

  it("marks the selected row with the active treatment", async () => {
    el.view = view({ rows: [row({ key: "a" }), row({ key: "b" })] });
    el.selectedKey = "b";
    await el.updateComplete;

    const rows = shadow(el).querySelectorAll(".row");
    expect(rows[0]?.classList.contains("selected")).toBe(false);
    expect(rows[1]?.classList.contains("selected")).toBe(true);
  });
});

describe("metre-all-sessions-board filter pills", () => {
  it("dispatches metre-all-sessions-filter with the clicked pill's value", async () => {
    el.view = view();
    await el.updateComplete;

    let detail: { filter: string } | null = null;
    el.addEventListener("metre-all-sessions-filter", (event) => {
      detail = (event as CustomEvent<{ filter: string }>).detail;
    });

    const pills = shadow(el).querySelectorAll<HTMLButtonElement>(".filter-pill");
    const waitingPill = Array.from(pills).find((pill) => pill.textContent?.includes("等你"));
    expect(waitingPill).toBeDefined();
    waitingPill?.click();

    expect(detail).toEqual({ filter: "waiting" });
  });

  const choices = [
    ["all", "全部"],
    ["running", "在跑"],
    ["waiting", "等你"],
    ["unread", "未读"],
    ["error", "出错"],
  ] as const;

  it.each(choices)("exposes the controlled %s choice as the sole pressed filter", async (filter, label) => {
    el.view = view();
    el.filter = filter;
    await el.updateComplete;

    const pills = Array.from(shadow(el).querySelectorAll<HTMLButtonElement>("button.filter-pill"));
    expect(pills.map((pill) => pill.textContent?.trim())).toEqual(choices.map(([, name]) => name));
    expect(pills.every((pill) => pill.type === "button" && !pill.disabled)).toBe(true);
    expect(pills.filter((pill) => pill.classList.contains("active")).map((pill) => pill.textContent?.trim()))
      .toEqual([label]);
    expect(pills.map((pill) => pill.getAttribute("aria-pressed"))).toEqual(
      choices.map(([choice]) => String(choice === filter)),
    );
  });
});

describe("metre-all-sessions-board row selection", () => {
  it("dispatches metre-all-sessions-select with the row's key on title click", async () => {
    el.view = view({ rows: [row({ key: "session-xyz", title: "会话 XYZ" })] });
    await el.updateComplete;

    let detail: { sessionKey: string } | null = null;
    el.addEventListener("metre-all-sessions-select", (event) => {
      detail = (event as CustomEvent<{ sessionKey: string }>).detail;
    });

    shadow(el).querySelector<HTMLButtonElement>(".row-title")?.click();

    expect(detail).toEqual({ sessionKey: "session-xyz" });
  });
});

describe("live All Sessions row focus during catalog refresh", () => {
  beforeAll(async () => { await import("../metre-app.js"); });

  it.each([".row-title", ".usage-toggle"])("keeps %s on the same visible session", async (selector) => {
    const a = { key: "a", label: "会话 A", updatedAt: 2 };
    const b = { key: "b", label: "会话 B", updatedAt: 1 };
    const c = { key: "c", label: "会话 C", updatedAt: 3 };
    const app = document.createElement("metre-app");
    app.model = { connection: "disconnected", selectedKey: null, sessions: [a, b] };
    document.body.append(app);
    try {
      await app.updateComplete;
      app.shadowRoot!.querySelector<HTMLButtonElement>(".sidebar-footer-all-sessions")!.click();
      await app.updateComplete;
      const board = app.shadowRoot!.querySelector("metre-all-sessions-board")!;
      await board.updateComplete;
      const root = shadow(board);
      const titles = () => Array.from(root.querySelectorAll(".row-title"), (node) => node.textContent?.trim());
      const focusedTitle = () => root.activeElement?.closest(".row")?.querySelector(".row-title")?.textContent?.trim();
      expect(titles()).toEqual(["会话 A", "会话 B"]);
      const target = root.querySelectorAll<HTMLButtonElement>(selector)[1]!;
      target.focus();
      expect(focusedTitle()).toBe("会话 B");

      // The real projection sorts the incoming catalog by update time.
      for (const [sessions, expected] of [
        [[a, b, c], ["会话 C", "会话 A", "会话 B"]],
        [[b, c], ["会话 C", "会话 B"]],
      ] as const) {
        app.model = { ...app.model, sessions };
        await app.updateComplete;
        await board.updateComplete;
        expect(titles()).toEqual(expected);
        expect(focusedTitle()).toBe("会话 B");
        expect(root.activeElement).toBe(target);
      }
    } finally {
      app.remove();
    }
  });
});

describe("All Sessions focus when a retained row moves", () => {
  async function refresh(updatedAt: number) {
    el.view = buildAllSessionsView([
      { key: "a", label: "A", updatedAt: 2 },
      { key: "b", label: "B", updatedAt },
      { key: "c", label: "C", updatedAt: 1 },
    ]);
    await el.updateComplete;
  }

  async function focusB(selector: string) {
    await refresh(3);
    const root = shadow(el);
    const list = root.querySelector(".rows")!;
    const target = list.querySelector<HTMLButtonElement>(selector)!;
    target.focus();
    const insert = list.insertBefore.bind(list);
    // jsdom retains focus where Chromium blurs a descendant of a moved row.
    list.insertBefore = (node, before) => {
      if (node.parentNode === list && node.contains(target)) {
        target.blur();
      }
      return insert(node, before);
    };
    return target;
  }

  it.each([".row-title", ".usage-toggle"])("keeps B's %s across both moves", async (selector) => {
    const target = await focusB(selector);
    const root = shadow(el);
    const titles = () =>
      Array.from(root.querySelectorAll(".row-title"), (node) => node.textContent?.trim());
    expect(titles()).toEqual(["B", "A", "C"]);
    await refresh(0);
    expect(titles()).toEqual(["A", "C", "B"]);
    expect(root.querySelectorAll(selector)[2]).toBe(target);
    expect(root.activeElement).toBe(target);
    await refresh(3);
    expect(titles()).toEqual(["B", "A", "C"]);
    expect(root.querySelectorAll(selector)[0]).toBe(target);
    expect(root.activeElement).toBe(target);
  });

  it("does not take focus back if a blur handler moved it elsewhere", async () => {
    const target = await focusB(".row-title");
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      target.addEventListener("blur", () => outside.focus(), { once: true });
      await refresh(0);
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("does not focus a replacement row when the focused session disappears", async () => {
    const target = await focusB(".usage-toggle");
    el.view = view({ rows: [row({ key: "a" }), row({ key: "c" })] });
    await el.updateComplete;
    expect(target.isConnected).toBe(false);
    expect(shadow(el).activeElement).toBeNull();
  });
});

describe("metre-all-sessions-board inline usage expansion", () => {
  it("dispatches metre-all-sessions-expand-usage with expanded=true on first click", async () => {
    el.view = view({ rows: [row({ key: "session-xyz" })] });
    await el.updateComplete;

    let detail: { sessionKey: string; expanded: boolean } | null = null;
    el.addEventListener("metre-all-sessions-expand-usage", (event) => {
      detail = (event as CustomEvent<{ sessionKey: string; expanded: boolean }>).detail;
    });

    shadow(el).querySelector<HTMLButtonElement>(".usage-toggle")?.click();

    expect(detail).toEqual({ sessionKey: "session-xyz", expanded: true });
  });

  it("toggles back to expanded=false and collapses the panel on second click", async () => {
    el.view = view({ rows: [row({ key: "session-xyz" })] });
    await el.updateComplete;

    const toggle = () => shadow(el).querySelector<HTMLButtonElement>(".usage-toggle");
    toggle()?.click();
    await el.updateComplete;
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");

    let detail: { sessionKey: string; expanded: boolean } | null = null;
    el.addEventListener("metre-all-sessions-expand-usage", (event) => {
      detail = (event as CustomEvent<{ sessionKey: string; expanded: boolean }>).detail;
    });
    toggle()?.click();
    await el.updateComplete;

    expect(detail).toEqual({ sessionKey: "session-xyz", expanded: false });
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(shadow(el).querySelector(".usage-panel")).toBeNull();
  });

  it("shows the loading message while the key is in usageLoadingKeys", async () => {
    el.view = view({ rows: [row({ key: "session-xyz" })] });
    el.usageLoadingKeys = new Set(["session-xyz"]);
    await el.updateComplete;

    shadow(el).querySelector<HTMLButtonElement>(".usage-toggle")?.click();
    await el.updateComplete;

    const panel = shadow(el).querySelector(".usage-panel");
    expect(panel?.textContent).toContain("正在读取用量…");
  });

  it("shows the real Chinese error message from usageErrorsByKey", async () => {
    el.view = view({ rows: [row({ key: "session-xyz" })] });
    el.usageErrorsByKey = new Map([["session-xyz", "网关超时"]]);
    await el.updateComplete;

    shadow(el).querySelector<HTMLButtonElement>(".usage-toggle")?.click();
    await el.updateComplete;

    const panel = shadow(el).querySelector(".usage-panel");
    expect(panel?.classList.contains("error")).toBe(true);
    expect(panel?.textContent).toContain("网关超时");
  });

  it("renders real formatted token and cost numbers from usageByKey, never fabricated", async () => {
    el.view = view({ rows: [row({ key: "session-xyz" })] });
    const stat: AllSessionsUsageStat = {
      inputTokens: 1_500_000,
      outputTokens: 2_000,
      totalTokens: 1_502_000,
      costUsd: 0.4321,
      turnCount: 7,
    };
    el.usageByKey = new Map([["session-xyz", stat]]);
    await el.updateComplete;

    shadow(el).querySelector<HTMLButtonElement>(".usage-toggle")?.click();
    await el.updateComplete;

    const panel = shadow(el).querySelector(".usage-panel");
    const text = panel?.textContent ?? "";
    expect(text).toContain("1.5M");
    expect(text).toContain("2K");
    expect(text).toContain("$0.43");
  });

  it("never shows a usage panel until the row's toggle has been clicked", async () => {
    el.view = view({ rows: [row({ key: "session-xyz" })] });
    el.usageByKey = new Map([
      ["session-xyz", { inputTokens: 1, outputTokens: 1, totalTokens: 2 }],
    ]);
    await el.updateComplete;

    expect(shadow(el).querySelector(".usage-panel")).toBeNull();
  });
});

describe("metre-all-sessions-board style and brand hygiene", () => {
  it("contains zero !important declarations in its styles", () => {
    const styleText = Array.from(
      (el.constructor as unknown as { styles: { cssText?: string; toString(): string } }).styles
        ? [((el.constructor as unknown as { styles: { toString(): string } }).styles).toString()]
        : [],
    ).join("\n");
    expect(styleText).not.toContain("!important");
  });

  it("contains no third-party brand strings anywhere in the rendered shadow DOM", async () => {
    el.view = view({
      rows: [row({ key: "a" }), row({ key: "b", depth: 1, childCount: 1 })],
      hiddenCount: 3,
    });
    await el.updateComplete;

    const html = shadow(el).innerHTML;
    for (const forbidden of ["T3", "OpenClaw", "OpenMaus", "Artifacts"]) {
      expect(html).not.toContain(forbidden);
    }
  });
});

describe("metre-all-sessions-board panel title (VP-EMPTY)", () => {
  it("starts with a 全部会话 title row before the filter pills", async () => {
    el.view = view();
    await el.updateComplete;
    const board = shadow(el).querySelector(".board");
    const first = board?.firstElementChild;
    expect(first?.classList.contains("board-head")).toBe(true);
    expect(first?.querySelector("h2.board-title")?.textContent?.trim()).toBe("全部会话");
    expect(first?.nextElementSibling?.classList.contains("header")).toBe(true);
  });

  it("close button fires a composed workbench-close for the host slot", async () => {
    const seen: Event[] = [];
    const host = document.createElement("div");
    document.body.append(host);
    host.append(el);
    host.addEventListener("workbench-close", (event) => seen.push(event));
    await el.updateComplete;
    const close = shadow(el).querySelector<HTMLButtonElement>(".board-head .close-btn");
    expect(close?.getAttribute("aria-label")).toBe("收起全部会话");
    close?.click();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.bubbles).toBe(true);
    expect(seen[0]?.composed).toBe(true);
    host.remove();
  });
});
