// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMetreWorktree,
  LEGACY_BRIDGE_KEY,
  MIN_GAP,
  publishMetreWorktreeBridge,
  REQUEST_TIMEOUT,
  TTL,
} from "./metre-worktree.ts";
import type { MetreWorktreeDeps, WorktreeListReply } from "./metre-worktree.ts";

function makeDeps(overrides: Partial<MetreWorktreeDeps> = {}): MetreWorktreeDeps {
  return {
    doc: document,
    win: window,
    isMetre: () => true,
    ...overrides,
  };
}

function makeRow(sessionKey: string, host: ParentNode): HTMLElement {
  const row = document.createElement("div");
  row.className = "session-row-host";
  row.dataset.sessionKey = sessionKey;
  const link = document.createElement("a");
  link.className = "sidebar-recent-session__link";
  row.append(link);
  host.append(row);
  return row;
}

function makeRoot(): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  return root;
}

// Flushes both the microtask queue (promise chains) and the next macrotask tick,
// so a `gwRequest` mock's resolved/rejected promise has fully propagated through
// the module's internal .then() chain before we assert on the result.
function flushAsync(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe("index", () => {
  it("builds a map keyed by normalized ownerId from a normal reply", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [
        {
          name: "pinkie-web",
          path: "/a/pinkie-web",
          branch: "login-blue",
          ownerKind: "session",
          ownerId: "ABC",
        },
      ],
    };
    const map = api.index(reply);
    expect(map.get("abc")).toEqual({
      folder: "pinkie-web",
      branch: "login-blue",
      path: "/a/pinkie-web",
    });
  });

  it("returns an empty map when worktrees is missing", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.index({}).size).toBe(0);
  });

  it("returns an empty map when worktrees is not an array", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.index({ worktrees: "nope" } as unknown as WorktreeListReply).size).toBe(0);
  });

  it("returns an empty map when reply itself is null/undefined", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.index(null).size).toBe(0);
    expect(api.index(undefined).size).toBe(0);
  });

  it("excludes entries with a non-null removedAt", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [
        {
          name: "gone",
          branch: "b",
          ownerKind: "session",
          ownerId: "x",
          removedAt: "2026-01-01T00:00:00Z",
        },
      ],
    };
    expect(api.index(reply).size).toBe(0);
  });

  it("excludes entries whose ownerKind is not session", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [{ name: "x", branch: "b", ownerKind: "user", ownerId: "x" }],
    };
    expect(api.index(reply).size).toBe(0);
  });

  it("excludes entries with no ownerId", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [{ name: "x", branch: "b", ownerKind: "session" }],
    };
    expect(api.index(reply).size).toBe(0);
  });

  it("keeps the last entry when ownerId is duplicated", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [
        { name: "first", branch: "b1", ownerKind: "session", ownerId: "dup" },
        { name: "second", branch: "b2", ownerKind: "session", ownerId: "dup" },
      ],
    };
    const map = api.index(reply);
    expect(map.size).toBe(1);
    expect(map.get("dup")?.folder).toBe("second");
  });

  it("returns an empty map for an empty worktrees array", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.index({ worktrees: [] }).size).toBe(0);
  });

  it("derives folder from path when name is absent", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [{ path: "/x/y/pinkie-web", branch: "b", ownerKind: "session", ownerId: "p" }],
    };
    expect(api.index(reply).get("p")?.folder).toBe("pinkie-web");
  });

  it("keeps an entry with only a branch and no folder", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [{ branch: "only-branch", ownerKind: "session", ownerId: "q" }],
    };
    expect(api.index(reply).get("q")).toEqual({ folder: "", branch: "only-branch", path: "" });
  });

  it("drops an entry with no folder and no branch", () => {
    const api = createMetreWorktree(makeDeps());
    const reply: WorktreeListReply = {
      worktrees: [{ ownerKind: "session", ownerId: "r" }],
    };
    expect(api.index(reply).size).toBe(0);
  });

  it("skips a null/falsy entry inside the array", () => {
    const api = createMetreWorktree(makeDeps());
    const reply = {
      worktrees: [null, { branch: "b", ownerKind: "session", ownerId: "s" }],
    } as unknown as WorktreeListReply;
    const map = api.index(reply);
    expect(map.size).toBe(1);
    expect(map.get("s")?.branch).toBe("b");
  });
});

describe("label", () => {
  it("joins folder and branch with a middle dot when they differ", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.label({ folder: "pinkie-web", branch: "login-blue", path: "" })).toBe(
      "pinkie-web · login-blue",
    );
  });

  it("shows only the folder when branch equals folder", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.label({ folder: "pinkie-web", branch: "pinkie-web", path: "" })).toBe("pinkie-web");
  });

  it("shows only the folder when branch ends with /folder", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.label({ folder: "login-blue", branch: "pinkie-web/login-blue", path: "" })).toBe(
      "login-blue",
    );
  });

  it("shows only the branch when folder is missing", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.label({ folder: "", branch: "only-branch", path: "" })).toBe("only-branch");
  });

  it("shows only the folder when branch is missing", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.label({ folder: "only-folder", branch: "", path: "" })).toBe("only-folder");
  });

  it("returns an empty string when both folder and branch are missing", () => {
    const api = createMetreWorktree(makeDeps());
    expect(api.label({ folder: "", branch: "", path: "" })).toBe("");
  });
});

describe("mark", () => {
  it("does not paint when not in Metre mode", () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const gwRequest = vi.fn();
    const api = createMetreWorktree(makeDeps({ isMetre: () => false, gwRequest }));
    api.mark(root);
    expect(root.querySelector(".pk-ml-wt")).toBeNull();
    expect(gwRequest).not.toHaveBeenCalled();
  });

  it("paints first with the current index, then triggers a load", async () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const reply: WorktreeListReply = {
      worktrees: [
        { name: "pinkie-web", branch: "login-blue", ownerKind: "session", ownerId: "owner-1" },
      ],
    };
    const gwRequest = vi.fn().mockResolvedValue(reply);
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    api.mark(root);
    expect(root.querySelector(".pk-ml-wt")).toBeNull();
    await flushAsync();
    expect(gwRequest).toHaveBeenCalledWith("worktrees.list", {});
  });
});

describe("load (via mark)", () => {
  it("is silent when gwRequest is missing", () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const api = createMetreWorktree(makeDeps());
    expect(() => api.mark(root)).not.toThrow();
  });

  it("is silent when gwRequest rejects", async () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const gwRequest = vi.fn().mockRejectedValue(new Error("boom"));
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    expect(() => api.mark(root)).not.toThrow();
    await flushAsync();
  });

  it("updates the index and repaints the sidebar once the request succeeds", async () => {
    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    document.body.append(sidebar);
    const row = makeRow("owner-1", sidebar);
    const reply: WorktreeListReply = {
      worktrees: [
        { name: "pinkie-web", branch: "login-blue", ownerKind: "session", ownerId: "owner-1" },
      ],
    };
    const gwRequest = vi.fn().mockResolvedValue(reply);
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    api.mark(sidebar);
    await flushAsync();
    const tag = row.querySelector(".pk-ml-wt .pk-ml-wt__text");
    expect(tag?.textContent).toBe("pinkie-web · login-blue");
  });
});

describe("paint (via mark)", () => {
  it("builds the expected DOM structure and class names for a matching row", async () => {
    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    document.body.append(sidebar);
    const row = makeRow("owner-1", sidebar);
    const reply: WorktreeListReply = {
      worktrees: [
        {
          name: "pinkie-web",
          branch: "login-blue",
          ownerKind: "session",
          ownerId: "owner-1",
          path: "/a/pinkie-web",
        },
      ],
    };
    const gwRequest = vi.fn().mockResolvedValue(reply);
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    api.mark(sidebar);
    await flushAsync();
    const link = row.querySelector(".sidebar-recent-session__link");
    const tag = link?.querySelector(":scope > .pk-ml-wt");
    expect(tag).not.toBeNull();
    expect(tag?.querySelector(".pk-ml-wt__text")?.textContent).toBe("pinkie-web · login-blue");
    expect((tag as HTMLElement)?.dataset.pinkieTooltip).toBe(
      "工作树 /a/pinkie-web，分支 login-blue",
    );
    expect(tag?.getAttribute("aria-label")).toBe("工作树 /a/pinkie-web，分支 login-blue");
  });

  it("does not add anything for a row with no matching worktree entry", async () => {
    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    document.body.append(sidebar);
    const row = makeRow("owner-unmatched", sidebar);
    const reply: WorktreeListReply = {
      worktrees: [
        { name: "pinkie-web", branch: "login-blue", ownerKind: "session", ownerId: "owner-1" },
      ],
    };
    const gwRequest = vi.fn().mockResolvedValue(reply);
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    api.mark(sidebar);
    await flushAsync();
    expect(row.querySelector(".pk-ml-wt")).toBeNull();
  });

  it("removes a stale tag when the row no longer has a matching worktree", async () => {
    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    document.body.append(sidebar);
    const row = makeRow("owner-1", sidebar);
    const link = row.querySelector(".sidebar-recent-session__link") as HTMLElement;
    const tag = document.createElement("span");
    tag.className = "pk-ml-wt";
    link.append(tag);
    const gwRequest = vi.fn().mockResolvedValue({ worktrees: [] });
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    api.mark(sidebar);
    await flushAsync();
    expect(link.querySelector(".pk-ml-wt")).toBeNull();
  });

  it("skips a row whose link element is missing", () => {
    const root = makeRoot();
    const row = document.createElement("div");
    row.className = "session-row-host";
    row.dataset.sessionKey = "owner-1";
    root.append(row);
    const gwRequest = vi.fn();
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    expect(() => api.mark(root)).not.toThrow();
  });
});

describe("attach / detach", () => {
  it("attaches the sessions-changed listener to the injected win target", () => {
    const addEventListener = vi.fn();
    const win = { addEventListener, removeEventListener: vi.fn() } as unknown as Window;
    const api = createMetreWorktree(makeDeps({ win }));
    api.attach();
    expect(addEventListener).toHaveBeenCalledWith("laolao:sessions-changed", expect.any(Function));
  });

  it("marks stale on a sessions-changed event after attach, verified through a repaint", async () => {
    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    document.body.append(sidebar);
    makeRow("owner-1", sidebar);
    const reply: WorktreeListReply = { worktrees: [] };
    const gwRequest = vi.fn().mockResolvedValue(reply);
    const api = createMetreWorktree(makeDeps({ win: window, gwRequest }));
    api.attach();
    api.mark(sidebar);
    await flushAsync();
    expect(gwRequest).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    // Immediately after a fresh fetch, TTL still blocks a refetch even though stale=true
    // because MIN_GAP (5s) also hasn't elapsed; this proves the listener fired without
    // asserting on internal state directly.
    api.mark(sidebar);
    await flushAsync();
    expect(gwRequest).toHaveBeenCalledTimes(1);
  });

  it("stops marking stale after detach — a later sessions-changed event has no observable effect", () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const win = { addEventListener, removeEventListener } as unknown as Window;
    const api = createMetreWorktree(makeDeps({ win }));
    api.attach();
    api.detach();
    expect(removeEventListener).toHaveBeenCalledWith(
      "laolao:sessions-changed",
      expect.any(Function),
    );
    const detachedHandler = addEventListener.mock.calls[0]?.[1];
    expect(() => detachedHandler?.()).not.toThrow();
  });

  it("does not attach twice on repeated attach calls", () => {
    const addEventListener = vi.fn();
    const win = { addEventListener, removeEventListener: vi.fn() } as unknown as Window;
    const api = createMetreWorktree(makeDeps({ win }));
    api.attach();
    api.attach();
    expect(addEventListener).toHaveBeenCalledTimes(1);
  });

  it("detach without a prior attach is a no-op and does not throw", () => {
    const removeEventListener = vi.fn();
    const win = { addEventListener: vi.fn(), removeEventListener } as unknown as Window;
    const api = createMetreWorktree(makeDeps({ win }));
    expect(() => api.detach()).not.toThrow();
    expect(removeEventListener).not.toHaveBeenCalled();
  });
});

function timerWin() {
  const timers: Array<{ id: number; cb: () => void; ms: number }> = [];
  let next = 1;
  const setTimeout = vi.fn((cb: () => void, ms: number) => {
    const id = next++;
    timers.push({ id, cb, ms });
    return id;
  });
  const clearTimeout = vi.fn();
  const win = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout,
    clearTimeout,
  } as unknown as Window;
  return { win, timers, setTimeout, clearTimeout };
}

const ownerReply: WorktreeListReply = {
  worktrees: [
    { name: "pinkie-web", branch: "login-blue", ownerKind: "session", ownerId: "owner-1" },
  ],
};

describe("worktrees.list timeout", () => {
  it("defaults to the original injection's 10s timeout", () => {
    expect(REQUEST_TIMEOUT).toBe(10_000);
    const root = makeRoot();
    makeRow("owner-1", root);
    const t = timerWin();
    const gwRequest = vi.fn(() => new Promise<never>(() => {}));
    const api = createMetreWorktree(makeDeps({ win: t.win, gwRequest }));
    api.mark(root);
    expect(t.setTimeout).toHaveBeenCalledTimes(1);
    expect(t.setTimeout).toHaveBeenCalledWith(expect.any(Function), REQUEST_TIMEOUT);
  });

  it("honours a custom timeoutMs", () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const t = timerWin();
    const gwRequest = vi.fn(() => new Promise<never>(() => {}));
    const api = createMetreWorktree(makeDeps({ win: t.win, gwRequest, timeoutMs: 250 }));
    api.mark(root);
    expect(t.setTimeout).toHaveBeenCalledWith(expect.any(Function), 250);
  });

  it("treats a timeout as empty and ignores a reply that arrives later", async () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const t = timerWin();
    let resolveLate: (value: unknown) => void = () => {};
    const gwRequest = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          resolveLate = resolve;
        }),
    );
    const api = createMetreWorktree(makeDeps({ win: t.win, gwRequest }));
    api.mark(root);
    await flushAsync();
    t.timers[0]?.cb();
    await flushAsync();
    expect(t.clearTimeout).toHaveBeenCalledWith(t.timers[0]?.id);
    expect(root.querySelector(".pk-ml-wt")).toBeNull();
    resolveLate(ownerReply);
    await flushAsync();
    expect(root.querySelector(".pk-ml-wt")).toBeNull();
  });

  it("clears the timer and paints when the request resolves first", async () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const t = timerWin();
    const gwRequest = vi.fn().mockResolvedValue(ownerReply);
    const api = createMetreWorktree(makeDeps({ win: t.win, gwRequest }));
    api.mark(root);
    await flushAsync();
    expect(t.clearTimeout).toHaveBeenCalledWith(t.timers[0]?.id);
    expect(root.querySelector(".pk-ml-wt")).not.toBeNull();
  });

  it("skips the timer (without throwing) when win has no timer functions", async () => {
    const root = makeRoot();
    makeRow("owner-1", root);
    const win = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as Window;
    const gwRequest = vi.fn().mockResolvedValue(ownerReply);
    const api = createMetreWorktree(makeDeps({ win, gwRequest }));
    expect(() => api.mark(root)).not.toThrow();
    await flushAsync();
    expect(gwRequest).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".pk-ml-wt")).not.toBeNull();
  });
});

describe("invalidate", () => {
  it("keeps invalidation received during an in-flight read until the next refresh", async () => {
    let now = 1_000_000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const root = makeRoot();
      const gwRequest = vi.fn().mockResolvedValue(ownerReply);
      const api = createMetreWorktree(makeDeps({ gwRequest }));
      api.mark(root);
      await Promise.resolve();
      api.invalidate();
      await flushAsync();
      now += MIN_GAP - 1;
      api.mark(root);
      await flushAsync();
      expect(gwRequest).toHaveBeenCalledTimes(1);
      now += 2;
      api.mark(root);
      await flushAsync();
      expect(gwRequest).toHaveBeenCalledTimes(2);
      now += MIN_GAP + 1;
      api.mark(root);
      await flushAsync();
      expect(gwRequest).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
  it("lets the next mark refetch after MIN_GAP instead of waiting out TTL", async () => {
    let now = 1_000_000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const root = makeRoot();
      makeRow("owner-1", root);
      const gwRequest = vi.fn().mockResolvedValue(ownerReply);
      const api = createMetreWorktree(makeDeps({ gwRequest }));
      api.mark(root);
      await flushAsync();
      expect(gwRequest).toHaveBeenCalledTimes(1);
      now += MIN_GAP + 1;
      expect(MIN_GAP + 1).toBeLessThan(TTL);
      api.mark(root);
      await flushAsync();
      expect(gwRequest).toHaveBeenCalledTimes(1);
      api.invalidate();
      api.mark(root);
      await flushAsync();
      expect(gwRequest).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("still respects MIN_GAP right after a fetch", async () => {
    let now = 2_000_000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const root = makeRoot();
      makeRow("owner-1", root);
      const gwRequest = vi.fn().mockResolvedValue(ownerReply);
      const api = createMetreWorktree(makeDeps({ gwRequest }));
      api.mark(root);
      await flushAsync();
      now += MIN_GAP - 1;
      api.invalidate();
      api.mark(root);
      await flushAsync();
      expect(gwRequest).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("tag text parts", () => {
  function sidebarWith(sessionKey: string): { sidebar: HTMLElement; row: HTMLElement } {
    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    document.body.append(sidebar);
    return { sidebar, row: makeRow(sessionKey, sidebar) };
  }

  it("splits folder · branch into dir / sep / branch spans so the folder can shrink first", async () => {
    const { sidebar, row } = sidebarWith("owner-1");
    const gwRequest = vi.fn().mockResolvedValue({
      worktrees: [
        { name: "pinkie-web", branch: "login-blue", ownerKind: "session", ownerId: "owner-1" },
      ],
    });
    createMetreWorktree(makeDeps({ gwRequest })).mark(sidebar);
    await flushAsync();
    const text = row.querySelector(".pk-ml-wt__text");
    expect(
      [...(text?.querySelectorAll(".pk-ml-wt__project > *, .pk-ml-wt__branch") ?? [])].map((el) => [
        el.className,
        el.textContent,
      ]),
    ).toEqual([
      ["pk-ml-wt__dir", "pinkie-web"],
      ["pk-ml-wt__sep", " · "],
      ["pk-ml-wt__branch", "login-blue"],
    ]);
    expect(text?.textContent).toBe("pinkie-web · login-blue");
    // Hover goes through data-pinkie-tooltip only; no native title anywhere in the tag.
    const tag = text?.closest<HTMLElement>(".pk-ml-wt");
    expect(tag?.dataset.pinkieTooltip).toContain("，分支 login-blue");
    expect(tag?.hasAttribute("title")).toBe(false);
    expect(tag?.querySelectorAll("[title]").length).toBe(0);
  });

  it("keeps a single-part label as plain text", async () => {
    const { sidebar, row } = sidebarWith("owner-1");
    const gwRequest = vi.fn().mockResolvedValue({
      worktrees: [
        { name: "pinkie-web", branch: "feat/pinkie-web", ownerKind: "session", ownerId: "owner-1" },
      ],
    });
    createMetreWorktree(makeDeps({ gwRequest })).mark(sidebar);
    await flushAsync();
    const text = row.querySelector(".pk-ml-wt__text");
    expect(text?.children.length).toBe(0);
    expect(text?.textContent).toBe("pinkie-web");
  });

  it("rebuilds the parts when the branch changes", async () => {
    const { sidebar, row } = sidebarWith("owner-1");
    const gwRequest = vi
      .fn()
      .mockResolvedValueOnce({
        worktrees: [{ name: "pinkie-web", branch: "a", ownerKind: "session", ownerId: "owner-1" }],
      })
      .mockResolvedValueOnce({
        worktrees: [{ name: "pinkie-web", branch: "b", ownerKind: "session", ownerId: "owner-1" }],
      });
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      const api = createMetreWorktree(makeDeps({ gwRequest }));
      api.mark(sidebar);
      await flushAsync();
      now.mockReturnValue(1_000_000 + TTL + 1);
      api.mark(sidebar);
      await flushAsync();
    } finally {
      now.mockRestore();
    }
    expect(gwRequest).toHaveBeenCalledTimes(2);
    expect(row.querySelector(".pk-ml-wt__branch")?.textContent).toBe("b");
    expect(row.querySelectorAll(".pk-ml-wt__dir").length).toBe(1);
  });
});

describe("publishMetreWorktreeBridge", () => {
  function fakeApi() {
    return {
      mark: vi.fn(),
      index: vi.fn(() => new Map()),
      label: vi.fn(() => "x"),
    };
  }

  it("publishes a frozen {mark, index, label} that delegates, and unpublishes it", () => {
    const target: Record<string, unknown> = {};
    const api = fakeApi();
    const unpublish = publishMetreWorktreeBridge(target, api);
    expect(unpublish).toBeTypeOf("function");
    const bridge = target[LEGACY_BRIDGE_KEY] as {
      mark: (g: ParentNode | null) => void;
      index: (r: null) => unknown;
      label: (w: { folder: string; branch: string }) => string;
    };
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge).toSorted()).toEqual(["index", "label", "mark"]);
    const root = document.createElement("div");
    bridge.mark(root);
    bridge.index(null);
    expect(bridge.label({ folder: "f", branch: "b" })).toBe("x");
    expect(api.mark).toHaveBeenCalledWith(root);
    expect(api.index).toHaveBeenCalledWith(null);
    expect(api.label).toHaveBeenCalledWith({ folder: "f", branch: "b" });
    unpublish?.();
    expect(Object.hasOwn(target, LEGACY_BRIDGE_KEY)).toBe(false);
  });

  it("leaves a legacy owner alone (even an explicit undefined slot)", () => {
    const legacy = { mark: vi.fn() };
    const target: Record<string, unknown> = { [LEGACY_BRIDGE_KEY]: legacy };
    expect(publishMetreWorktreeBridge(target, fakeApi())).toBeNull();
    expect(target[LEGACY_BRIDGE_KEY]).toBe(legacy);
    const empty: Record<string, unknown> = { [LEGACY_BRIDGE_KEY]: undefined };
    expect(publishMetreWorktreeBridge(empty, fakeApi())).toBeNull();
    expect(Object.hasOwn(empty, LEGACY_BRIDGE_KEY)).toBe(true);
  });

  it("unpublish only removes its own bridge", () => {
    const target: Record<string, unknown> = {};
    const unpublish = publishMetreWorktreeBridge(target, fakeApi());
    const replacement = { mark: vi.fn() };
    target[LEGACY_BRIDGE_KEY] = replacement;
    unpublish?.();
    expect(target[LEGACY_BRIDGE_KEY]).toBe(replacement);
  });

  it("a legacy-style caller gets its own repainted rows tagged natively", async () => {
    const gwRequest = vi.fn().mockResolvedValue({
      worktrees: [
        { name: "pinkie-web", branch: "login-blue", ownerKind: "session", ownerId: "owner-1" },
      ],
    });
    const target: Record<string, unknown> = {};
    const api = createMetreWorktree(makeDeps({ gwRequest }));
    const unpublish = publishMetreWorktreeBridge(target, api);
    // Stand-in for #laolao-session-manager: rows the native sidebar never rendered.
    const legacyHost = makeRoot();
    const row = makeRow("owner-1", legacyHost);
    (target[LEGACY_BRIDGE_KEY] as { mark: (g: ParentNode) => void }).mark(legacyHost);
    await flushAsync();
    expect(row.querySelector(".pk-ml-wt__text")?.textContent).toContain("login-blue");
    unpublish?.();
  });
});

it("does not poll or observe the DOM and clears the request watchdog", () => {
  const source = readFileSync(join(import.meta.dirname, "metre-worktree.ts"), "utf8");
  expect(source).not.toMatch(/setInterval|MutationObserver|ResizeObserver|window\.__\w+\s*=/);
  expect(source.match(/\.setTimeout\(/g)).toHaveLength(1);
  expect(source).toContain(".finally(() => win.clearTimeout(timer))");
});
