/* @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreList } from "./metre-list-boot.ts";
import { relTime } from "./metre-list.ts";

type FakeWin = EventTarget & Record<string, unknown> & { document: Document };

function setup(mode = "metre"): { win: FakeWin; doc: Document } {
  const doc = document.implementation.createHTMLDocument("t");
  doc.documentElement.setAttribute("data-laolao-mode", mode);
  const win = Object.assign(new EventTarget(), { document: doc }) as FakeWin;
  return { win, doc };
}

function groupsWithRow(doc: Document, key = "agent:metre:a"): Element {
  const groups = doc.createElement("div");
  groups.innerHTML = `
    <section class="laolao-group">
      <div class="laolao-group__head"><button class="pinkie-recent-menu">⋯</button></div>
      <div class="laolao-group__list">
        <div class="pinkie-session-date">今天</div>
        <div class="session-row-host" data-session-key="${key}">
          <a class="sidebar-recent-session__link">会话</a>
          <div class="session-row-aside"><span class="laolao-row-actions"><button>⋯</button></span></div>
        </div>
      </div>
    </section>`;
  doc.body.append(groups);
  return groups;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("installMetreList", () => {
  it("installs a frozen, non-configurable window.PinkieMetreList with the injection's shape", () => {
    const { win, doc } = setup();
    const bridge = installMetreList(win as unknown as Window, doc);
    expect(bridge).not.toBeNull();
    expect(win.PinkieMetreList).toBe(bridge);
    expect(Object.keys(bridge!).toSorted()).toEqual(["decorate", "refresh", "relTime"]);
    expect(Object.isFrozen(bridge)).toBe(true);
    const desc = Object.getOwnPropertyDescriptor(win, "PinkieMetreList");
    expect(desc?.configurable).toBe(false);
    expect(desc?.writable).toBe(false);
    expect(bridge!.relTime(Date.now() - 3 * 60_000)).toBe(relTime(Date.now() - 3 * 60_000));
  });

  it("adds no other global and does not touch the globals it reads", () => {
    const { win, doc } = setup();
    const sessionList = { sessionStatus: () => "" };
    win.PinkieSessionList = sessionList;
    const before = Object.keys(win).toSorted();
    installMetreList(win as unknown as Window, doc);
    expect(Object.keys(win).toSorted()).toEqual([...before, "PinkieMetreList"].toSorted());
    expect(win.PinkieSessionList).toBe(sessionList);
    expect(Object.keys(sessionList)).toEqual(["sessionStatus"]);
  });

  it("is inert when a PinkieMetreList (the legacy injection) is already there", () => {
    const { win, doc } = setup();
    const legacy = Object.freeze({ decorate: () => {}, relTime: () => "", refresh: () => {} });
    const invalidate = vi.fn();
    win.PinkieMetreList = legacy;
    win.PinkieSessionList = { invalidate };
    expect(installMetreList(win as unknown as Window, doc)).toBeNull();
    expect(win.PinkieMetreList).toBe(legacy);
    expect(invalidate).not.toHaveBeenCalled();
    expect(() => win.dispatchEvent(new Event("pinkie:run-view"))).not.toThrow();
  });

  it("asks the session list to redraw once in Metre mode, not in other modes", () => {
    const metre = setup("metre");
    const inMetre = vi.fn();
    metre.win.PinkieSessionList = { invalidate: inMetre };
    installMetreList(metre.win as unknown as Window, metre.doc);
    expect(inMetre).toHaveBeenCalledTimes(1);

    const pinkie = setup("pinkie");
    const inPinkie = vi.fn();
    pinkie.win.PinkieSessionList = { invalidate: inPinkie };
    installMetreList(pinkie.win as unknown as Window, pinkie.doc);
    expect(inPinkie).not.toHaveBeenCalled();
  });

  it("reads PinkieSessionList lazily: status dot, unread and rename work when it arrives later", () => {
    const { win, doc } = setup();
    const bridge = installMetreList(win as unknown as Window, doc)!;
    const beginRename = vi.fn();
    win.PinkieSessionList = { sessionStatus: () => "running", beginRename };
    const groups = groupsWithRow(doc);
    const togglePin = vi.fn();
    bridge.decorate(groups, [{ key: "agent:metre:a", unread: true, updatedAt: Date.now() }], {
      state: { pins: [] },
      togglePin,
    });
    const host = groups.querySelector(".session-row-host")!;
    const dot = host.querySelector(":scope > .pk-ml-dot") as HTMLElement;
    expect(dot.dataset.state).toBe("running");
    expect(dot.getAttribute("aria-label")).toBe("在跑");
    expect(host.classList.contains("pk-ml-unread")).toBe(true);
    expect(host.querySelector(".pinkie-session-time")?.textContent).toBe("刚刚");
    const [pin, rename] = host.querySelectorAll<HTMLButtonElement>(".pk-ml-act");
    pin.click();
    rename.click();
    expect(togglePin).toHaveBeenCalledWith("agent:metre:a");
    expect(beginRename).toHaveBeenCalledWith("agent:metre:a");
    expect(groups.querySelector(".laolao-group")?.classList.contains("pk-ml-flat")).toBe(true);
  });

  it("shows an idle dot when no session list is present", () => {
    const { win, doc } = setup();
    const bridge = installMetreList(win as unknown as Window, doc)!;
    const groups = groupsWithRow(doc);
    expect(() => bridge.decorate(groups, [{ key: "agent:metre:a" }], {})).not.toThrow();
    const dot = groups.querySelector(".pk-ml-dot") as HTMLElement;
    expect(dot.dataset.state).toBe("idle");
    expect(dot.getAttribute("aria-hidden")).toBe("true");
  });

  it("names each row action after its displayed session without changing the tooltip or glyph", () => {
    const { win, doc } = setup();
    const bridge = installMetreList(win as unknown as Window, doc)!;
    const groups = groupsWithRow(doc, "a");
    const first = groups.querySelector<HTMLElement>(".session-row-host")!;
    const second = first.cloneNode(true) as HTMLElement;
    second.dataset.sessionKey = "b";
    first.after(second);
    first.querySelector(".sidebar-recent-session__link")!.innerHTML = `
      <span class="pinkie-session-origin">来源</span>
      <span class="sidebar-recent-session__name"> Alpha </span>`;
    second.querySelector(".sidebar-recent-session__link")!.innerHTML =
      '<span class="sidebar-recent-session__name">Beta</span>';
    bridge.decorate(groups, [{ key: "a" }, { key: "b" }], { state: { pins: ["b"] } });
    const actions = groups.querySelectorAll<HTMLButtonElement>(".pk-ml-act");
    expect(
      Array.from(actions, (b) => [
        b.getAttribute("aria-label"),
        b.dataset.pinkieTooltip,
        b.textContent,
      ]),
    ).toEqual([
      ["置顶会话：Alpha", "置顶", "⤒"],
      ["重命名会话：Alpha", "重命名", "✎"],
      ["归档会话：Alpha", "归档", "⌫"],
      ["取消置顶会话：Beta", "取消置顶", "⤓"],
      ["重命名会话：Beta", "重命名", "✎"],
      ["归档会话：Beta", "归档", "⌫"],
    ]);
  });

  it.each([
    "",
    '<span class="sidebar-recent-session__name">   </span>',
    '<span class="sidebar-recent-session__name" hidden>Hidden</span>',
    '<span class="sidebar-recent-session__name" aria-hidden="true">Hidden</span>',
  ])("keeps bare action names without a displayed title: %s", (markup) => {
    const { win, doc } = setup();
    const bridge = installMetreList(win as unknown as Window, doc)!;
    const groups = groupsWithRow(doc, "a");
    const link = groups.querySelector<HTMLElement>(".sidebar-recent-session__link")!;
    link.dataset.pinkieTooltip = "Tooltip only";
    link.innerHTML = '<span class="pinkie-session-origin">来源</span>' + markup;
    bridge.decorate(groups, [{ key: "a" }], {});
    const actions = groups.querySelectorAll(".pk-ml-act");
    expect(Array.from(actions, (b) => b.getAttribute("aria-label"))).toEqual([
      "置顶",
      "重命名",
      "归档",
    ]);
  });

  it("hands the groups to PinkieMetreWorktree.mark and Pinkie.metrePeek.mark, read on each call", () => {
    const { win, doc } = setup();
    const bridge = installMetreList(win as unknown as Window, doc)!;
    const groups = groupsWithRow(doc);
    bridge.decorate(groups, [{ key: "agent:metre:a" }], {});
    const mark = vi.fn();
    const peek = vi.fn();
    win.PinkieMetreWorktree = { mark };
    win.Pinkie = { metrePeek: { mark: peek } };
    const again = groupsWithRow(doc, "agent:metre:b");
    bridge.decorate(again, [{ key: "agent:metre:b" }], {});
    expect(mark).toHaveBeenCalledWith(again);
    expect(peek).toHaveBeenCalledTimes(1);
    expect(peek.mock.calls[0][0]).toBe(again);
    expect((peek.mock.calls[0][1] as Map<string, unknown>).has("agent:metre:b")).toBe(true);
  });

  it("refreshes sidebar relative times on pinkie:run-view, at most every 20 s", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 8, 10, 0, 0));
    const { win, doc } = setup();
    installMetreList(win as unknown as Window, doc);
    doc.body.innerHTML = `<aside class="sidebar"><time class="pinkie-session-time" data-at="${
      Date.now() - 5 * 60_000 + 5_000
    }">旧</time></aside>`;
    const time = doc.querySelector(".pinkie-session-time")!;
    win.dispatchEvent(new Event("pinkie:run-view"));
    expect(time.textContent).toBe("4 分钟前");
    // 10 s later the label would read 5, but the 20 s throttle holds it.
    vi.setSystemTime(Date.now() + 10_000);
    win.dispatchEvent(new Event("pinkie:run-view"));
    expect(time.textContent).toBe("4 分钟前");
    vi.setSystemTime(Date.now() + 10_001);
    win.dispatchEvent(new Event("pinkie:run-view"));
    expect(time.textContent).toBe("5 分钟前");
  });
});
