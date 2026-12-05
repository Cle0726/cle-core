import { afterEach, beforeEach, describe as suite, expect, it, vi } from "vitest";
import { createMetreList, relTime, stamp, STATE } from "./metre-list.ts";
import type { MetreListDeps, PinApi, RowLike } from "./metre-list.ts";

function makeRow(opts: {
  key: string;
  withLink?: boolean;
  withAside?: boolean;
  withActions?: boolean;
  part?: boolean;
  existingDot?: boolean;
}): HTMLElement {
  const n = document.createElement("div");
  n.className = "session-row-host" + (opts.part ? " pinkie-session-part" : "");
  n.dataset.sessionKey = opts.key;
  if (opts.existingDot) {
    const d = document.createElement("span");
    d.className = "pk-ml-dot";
    n.append(d);
  }
  if (opts.withLink !== false) {
    const link = document.createElement("a");
    link.className = "sidebar-recent-session__link";
    n.append(link);
  }
  if (opts.withAside !== false) {
    const aside = document.createElement("div");
    aside.className = "session-row-aside";
    if (opts.withActions !== false) {
      const actions = document.createElement("div");
      actions.className = "laolao-row-actions";
      aside.append(actions);
    }
    n.append(aside);
  }
  return n;
}

function makeGroups(...children: Element[]): HTMLElement {
  const groups = document.createElement("div");
  groups.className = "groups";
  groups.append(...children);
  return groups;
}

function makeFlatGroup(opts: { withMore?: boolean; withFirst?: boolean }): HTMLElement {
  const g = document.createElement("div");
  g.className = "laolao-group";
  const head = document.createElement("div");
  head.className = "laolao-group__head";
  if (opts.withMore !== false) {
    const more = document.createElement("div");
    more.className = "pinkie-recent-menu";
    more.textContent = "⋯";
    head.append(more);
  }
  g.append(head);
  const list = document.createElement("div");
  list.className = "laolao-group__list";
  if (opts.withFirst !== false) {
    const first = document.createElement("div");
    first.className = "pinkie-session-date";
    first.textContent = "12/5";
    list.append(first);
  }
  g.append(list);
  return g;
}

function row(key: string, extra: Partial<RowLike> = {}): RowLike {
  return { key, ...extra };
}

function basicDeps(overrides: Partial<MetreListDeps> = {}): MetreListDeps {
  return {
    doc: document,
    win: window,
    now: () => 0,
    ...overrides,
  };
}

beforeEach(() => {
  document.body.innerHTML = "";
});

suite("relTime", () => {
  it("returns empty string for null/undefined value", () => {
    expect(relTime(null)).toBe("");
    expect(relTime(undefined)).toBe("");
  });

  it("returns empty string for an invalid date string", () => {
    expect(relTime("not-a-date")).toBe("");
  });

  it("returns 刚刚 for 59 seconds ago", () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);
    expect(relTime(now - 59_000, now)).toBe("刚刚");
  });

  it("returns 1 分钟前 for exactly 60 seconds ago", () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);
    expect(relTime(now - 60_000, now)).toBe("1 分钟前");
  });

  it("returns N 分钟前 for 59 minutes ago", () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);
    expect(relTime(now - 59 * 60_000, now)).toBe("59 分钟前");
  });

  it("returns zero-padded HH:MM for an earlier time the same local day", () => {
    const now = new Date(2026, 11, 5, 9, 5, 0).getTime();
    const t = new Date(2026, 11, 5, 1, 2, 0).getTime();
    expect(relTime(t, now)).toBe("01:02");
  });

  it("returns 昨天 for a time one calendar day earlier", () => {
    const now = new Date(2026, 11, 5, 9, 0, 0).getTime();
    const t = new Date(2026, 11, 4, 23, 0, 0).getTime();
    expect(relTime(t, now)).toBe("昨天");
  });

  it("returns the weekday label for 2-6 days ago", () => {
    const now = new Date(2026, 11, 5, 9, 0, 0);
    const t = new Date(2026, 11, 2, 9, 0, 0);
    const label = "周" + "日一二三四五六"[t.getDay()];
    expect(relTime(t.getTime(), now.getTime())).toBe(label);
  });

  it("returns M/D for 7 or more days ago", () => {
    const now = new Date(2026, 11, 5, 9, 0, 0).getTime();
    const t = new Date(2026, 10, 20, 9, 0, 0).getTime();
    expect(relTime(t, now)).toBe("11/20");
  });

  it("returns M/D ignoring the year across a year boundary", () => {
    const now = new Date(2027, 0, 3, 9, 0, 0).getTime();
    const t = new Date(2026, 11, 20, 9, 0, 0).getTime();
    expect(relTime(t, now)).toBe("12/20");
  });

  it("returns 刚刚 for a future timestamp (negative minute delta)", () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);
    expect(relTime(now + 5 * 60_000, now)).toBe("刚刚");
  });
});

suite("stamp", () => {
  it("passes a number through unchanged", () => {
    expect(stamp(12345)).toBe(12345);
  });

  it("parses an ISO date string", () => {
    const iso = "2026-12-05T00:00:00.000Z";
    expect(stamp(iso)).toBe(new Date(iso).getTime());
  });

  it("returns 0 for null/undefined/empty values", () => {
    expect(stamp(null)).toBe(0);
    expect(stamp(undefined)).toBe(0);
    expect(stamp("")).toBe(0);
  });
});

suite("decorate", () => {
  it("decorates a normal row with a status dot, unread class, and time", () => {
    const n = makeRow({ key: "a" });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps({ sessionStatus: () => "running" }));
    ml.decorate(groups, [row("a", { unread: true, updatedAt: 1000 })], {});
    const dot = n.querySelector(":scope > .pk-ml-dot") as HTMLElement | null;
    expect(dot).toBeTruthy();
    expect(dot?.dataset.state).toBe("running");
    expect(dot?.getAttribute("aria-label")).toBe(STATE.running);
    expect(n.classList.contains("pk-ml-unread")).toBe(true);
    const time = n.querySelector(".pinkie-session-time") as HTMLElement | null;
    expect(time?.dataset.at).toBe("1000");
  });

  it("marks the dot idle and aria-hidden when sessionStatus is not provided", () => {
    const n = makeRow({ key: "a" });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [row("a")], {});
    const dot = n.querySelector(":scope > .pk-ml-dot") as HTMLElement | null;
    expect(dot?.dataset.state).toBe("idle");
    expect(dot?.getAttribute("aria-hidden")).toBe("true");
    expect(dot?.hasAttribute("aria-label")).toBe(false);
  });

  it("skips a row missing the session link", () => {
    const n = makeRow({ key: "a", withLink: false });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [row("a")], {});
    expect(n.querySelector(":scope > .pk-ml-dot")).toBeNull();
  });

  it("skips a row missing the aside", () => {
    const n = makeRow({ key: "a", withAside: false });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [row("a")], {});
    expect(n.querySelector(":scope > .pk-ml-dot")).toBeNull();
  });

  it("does not add a second dot or toggle unread on a row that already has one", () => {
    const n = makeRow({ key: "a", existingDot: true });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [row("a", { unread: true })], {});
    expect(n.querySelectorAll(":scope > .pk-ml-dot").length).toBe(1);
    expect(n.classList.contains("pk-ml-unread")).toBe(false);
  });

  it("calls markWorktree and markPeek with the groups element and a key map", () => {
    const n = makeRow({ key: "a" });
    const groups = makeGroups(n);
    const markWorktree = vi.fn();
    const markPeek = vi.fn();
    const ml = createMetreList(basicDeps({ markWorktree, markPeek }));
    const rows = [row("a", { unread: false })];
    ml.decorate(groups, rows, {});
    expect(markWorktree).toHaveBeenCalledWith(groups);
    expect(markPeek).toHaveBeenCalledTimes(1);
    const [calledGroups, byKey] = markPeek.mock.calls[0] as [Element, Map<string, RowLike>];
    expect(calledGroups).toBe(groups);
    expect(byKey.get("a")).toEqual(rows[0]);
  });

  it("flattens a group's head menu into the first date row when both exist", () => {
    const g = makeFlatGroup({});
    const groups = makeGroups(g);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [], {});
    expect(g.classList.contains("pk-ml-flat")).toBe(true);
    const first = g.querySelector(".pinkie-session-date") as HTMLElement;
    expect(first.querySelector(".pinkie-recent-menu")).toBeTruthy();
  });

  it("does not flatten a group missing the recent menu", () => {
    const g = makeFlatGroup({ withMore: false });
    const groups = makeGroups(g);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [], {});
    expect(g.classList.contains("pk-ml-flat")).toBe(false);
  });

  it("does not flatten a group missing the first date row", () => {
    const g = makeFlatGroup({ withFirst: false });
    const groups = makeGroups(g);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [], {});
    expect(g.classList.contains("pk-ml-flat")).toBe(false);
  });
});

suite("row pin action", () => {
  function decorateOne(key: string, rowOpts: Partial<RowLike>, api: PinApi): HTMLElement {
    const n = makeRow({ key });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [row(key, rowOpts)], api);
    return n;
  }

  it("shows 置顶/⤒ when the session is not pinned", () => {
    const n = decorateOne("a", {}, { state: { pins: [] } });
    const btns = n.querySelectorAll<HTMLButtonElement>(".pk-ml-act");
    expect(btns[0].getAttribute("aria-label")).toBe("置顶");
    expect(btns[0].textContent).toBe("⤒");
  });

  it("shows 取消置顶/⤓ when the session is pinned", () => {
    const n = decorateOne("a", {}, { state: { pins: ["a"] } });
    const btns = n.querySelectorAll<HTMLButtonElement>(".pk-ml-act");
    expect(btns[0].getAttribute("aria-label")).toBe("取消置顶");
    expect(btns[0].textContent).toBe("⤓");
  });

  it("does not add action buttons to an archived row", () => {
    const n = decorateOne("a", { archived: true }, { state: { pins: [] } });
    expect(n.querySelectorAll(".pk-ml-act").length).toBe(0);
  });

  it("does not add action buttons to a pinkie-session-part row", () => {
    const n = makeRow({ key: "a", part: true });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [row("a")], { state: { pins: [] } });
    expect(n.querySelectorAll(".pk-ml-act").length).toBe(0);
  });
});

suite("row action button clicks", () => {
  function decorateWithApi(api: PinApi): HTMLElement {
    const n = makeRow({ key: "a" });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps());
    ml.decorate(groups, [row("a")], api);
    return n;
  }

  it("置顶 button calls preventDefault/stopPropagation and togglePin", () => {
    const togglePin = vi.fn();
    const n = decorateWithApi({ state: { pins: [] }, togglePin });
    const btn = n.querySelector<HTMLButtonElement>('[aria-label="置顶"]')!;
    const event = new MouseEvent("click", { cancelable: true, bubbles: true });
    const pd = vi.spyOn(event, "preventDefault");
    const sp = vi.spyOn(event, "stopPropagation");
    btn.dispatchEvent(event);
    expect(pd).toHaveBeenCalled();
    expect(sp).toHaveBeenCalled();
    expect(togglePin).toHaveBeenCalledWith("a");
  });

  it("重命名 button calls preventDefault/stopPropagation and beginRename", () => {
    const beginRename = vi.fn();
    const n = makeRow({ key: "a" });
    const groups = makeGroups(n);
    const ml = createMetreList(basicDeps({ beginRename }));
    ml.decorate(groups, [row("a")], { state: { pins: [] } });
    const btn = n.querySelector<HTMLButtonElement>('[aria-label="重命名"]')!;
    const event = new MouseEvent("click", { cancelable: true, bubbles: true });
    const pd = vi.spyOn(event, "preventDefault");
    const sp = vi.spyOn(event, "stopPropagation");
    btn.dispatchEvent(event);
    expect(pd).toHaveBeenCalled();
    expect(sp).toHaveBeenCalled();
    expect(beginRename).toHaveBeenCalledWith("a");
  });

  it("归档 button calls preventDefault/stopPropagation and archiveWithUndo", () => {
    const archiveWithUndo = vi.fn();
    const n = decorateWithApi({ state: { pins: [] }, archiveWithUndo });
    const btn = n.querySelector<HTMLButtonElement>('[aria-label="归档"]')!;
    const event = new MouseEvent("click", { cancelable: true, bubbles: true });
    const pd = vi.spyOn(event, "preventDefault");
    const sp = vi.spyOn(event, "stopPropagation");
    btn.dispatchEvent(event);
    expect(pd).toHaveBeenCalled();
    expect(sp).toHaveBeenCalled();
    expect(archiveWithUndo).toHaveBeenCalledWith("a");
  });
});

suite("refresh", () => {
  it("only rewrites the text of a time node whose relative label changed", () => {
    document.body.innerHTML = '<aside class="sidebar"></aside>';
    const aside = document.querySelector("aside.sidebar")!;
    const t = document.createElement("time");
    t.className = "pinkie-session-time";
    t.dataset.at = "1000";
    t.textContent = "原文案不变";
    aside.append(t);
    let now = 1000;
    const ml = createMetreList(basicDeps({ now: () => now }));
    now = 1000 + 59_000;
    ml.refresh();
    expect(t.textContent).toBe("刚刚");
    const prev = t.textContent;
    ml.refresh();
    expect(t.textContent).toBe(prev);
  });

  it("ignores nodes without a data-at attribute", () => {
    document.body.innerHTML = '<aside class="sidebar"></aside>';
    const aside = document.querySelector("aside.sidebar")!;
    const t = document.createElement("time");
    t.className = "pinkie-session-time";
    t.textContent = "保持原样";
    aside.append(t);
    const ml = createMetreList(basicDeps());
    expect(() => ml.refresh()).not.toThrow();
    expect(t.textContent).toBe("保持原样");
  });
});

suite("attach / detach", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  it("attach wires both listeners; detach removes them", () => {
    const win = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as Window;
    const doc = {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      querySelectorAll: () => [],
      documentElement: { getAttribute: () => null },
    } as unknown as Document;
    const ml = createMetreList({ doc, win, now: () => 0 });
    ml.attach();
    expect(win.addEventListener).toHaveBeenCalledWith("pinkie:run-view", expect.any(Function));
    expect(doc.addEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    ml.detach();
    expect(win.removeEventListener).toHaveBeenCalledWith("pinkie:run-view", expect.any(Function));
    expect(doc.removeEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });

  it("throttles pinkie:run-view refreshes to once every 20 seconds", () => {
    document.body.innerHTML = '<aside class="sidebar"></aside>';
    const aside = document.querySelector("aside.sidebar")!;
    const t = document.createElement("time");
    t.className = "pinkie-session-time";
    const base = 10_000_000;
    t.dataset.at = String(base);
    aside.append(t);
    let now = base;
    const ml = createMetreList(basicDeps({ now: () => now }));
    ml.attach();
    now = base + 59_000;
    window.dispatchEvent(new Event("pinkie:run-view"));
    expect(t.textContent).toBe("刚刚");
    t.textContent = "标记未刷新";
    now = base + 60_000;
    window.dispatchEvent(new Event("pinkie:run-view"));
    expect(t.textContent).toBe("标记未刷新");
    now = base + 59_000 + 20_001;
    window.dispatchEvent(new Event("pinkie:run-view"));
    expect(t.textContent).not.toBe("标记未刷新");
    ml.detach();
  });

  it("calls invalidate on attach when data-laolao-mode is metre", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const invalidate = vi.fn();
    const ml = createMetreList(basicDeps({ invalidate }));
    ml.attach();
    expect(invalidate).toHaveBeenCalledTimes(1);
    ml.detach();
  });

  it("does not call invalidate on attach when data-laolao-mode is not metre", () => {
    document.documentElement.setAttribute("data-laolao-mode", "classic");
    const invalidate = vi.fn();
    const ml = createMetreList(basicDeps({ invalidate }));
    ml.attach();
    expect(invalidate).not.toHaveBeenCalled();
    ml.detach();
  });
});
