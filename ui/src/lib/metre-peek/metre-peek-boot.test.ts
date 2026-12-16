/* @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetrePeek, type MetrePeekBridge } from "./metre-peek-boot.ts";

type FakeWin = EventTarget & Record<string, unknown> & { document: Document };

const KEY = "agent:metre:dashboard:a";
let bridges: MetrePeekBridge[] = [];

function makeWin(): FakeWin {
  return Object.assign(new EventTarget(), {
    document,
    innerWidth: 1440,
    innerHeight: 900,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: number) => clearTimeout(id),
  }) as unknown as FakeWin;
}

function drawRow(key = KEY): HTMLElement {
  const old = document.querySelector("aside.sidebar");
  const aside = document.createElement("aside");
  aside.className = "sidebar";
  aside.innerHTML = `
    <div class="session-row-host" data-session-key="${key}">
      <a class="sidebar-recent-session__link" href="#s"><span class="sidebar-recent-session__name">重连退避</span></a>
    </div>`;
  if (old) {
    old.replaceWith(aside);
  } else {
    document.body.append(aside);
  }
  const row = aside.querySelector<HTMLElement>(".session-row-host")!;
  row.getBoundingClientRect = () =>
    ({ top: 120, left: 0, right: 240, bottom: 150, width: 240, height: 30 }) as DOMRect;
  aside.getBoundingClientRect = () =>
    ({ top: 0, left: 0, right: 260, bottom: 900, width: 260, height: 900 }) as DOMRect;
  return row;
}

function install(win: FakeWin): MetrePeekBridge {
  const b = installMetrePeek(win as unknown as Window)!;
  bridges.push(b);
  return b;
}

const rows = (over: Record<string, unknown> = {}) =>
  new Map([
    [
      KEY,
      {
        key: KEY,
        lastMessagePreview: "  抖动已经加在\n\n上限之前。 ",
        model: "openai/gpt-5.5",
        updatedAt: Date.now() - 3 * 60_000,
        ...over,
      },
    ],
  ]);

const hover = (node: Element) =>
  node.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
  document.documentElement.setAttribute("data-laolao-mode", "metre");
});

afterEach(() => {
  for (const b of bridges) {
    b.dispose();
  }
  bridges = [];
  vi.useRealTimers();
});

describe("installMetrePeek", () => {
  it("publishes a frozen Pinkie.metrePeek with the injection's shape plus dispose", () => {
    const win = makeWin();
    win.Pinkie = { other: 1 };
    const b = install(win);
    expect((win.Pinkie as Record<string, unknown>).metrePeek).toBe(b);
    expect((win.Pinkie as Record<string, unknown>).other).toBe(1);
    expect(Object.keys(b).toSorted()).toEqual(["DELAY", "dispose", "hide", "info", "mark", "open"]);
    expect(Object.isFrozen(b)).toBe(true);
    expect(b.DELAY).toBe(450);
    expect(b.open).toBe(false);
  });

  it("creates the Pinkie namespace when missing and adds no other global", () => {
    const win = makeWin();
    const before = Object.keys(win).toSorted();
    install(win);
    expect(Object.keys(win).toSorted()).toEqual([...before, "Pinkie"].toSorted());
  });

  it("is inert when Pinkie.metrePeek (the legacy injection) is already there", () => {
    const win = makeWin();
    const legacy = Object.freeze({ mark() {} });
    win.Pinkie = { metrePeek: legacy };
    expect(installMetrePeek(win as unknown as Window)).toBeNull();
    expect((win.Pinkie as Record<string, unknown>).metrePeek).toBe(legacy);
    const row = drawRow();
    hover(row);
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".pk-mpeek")).toBeNull();
  });

  it("pops the card after DELAY on hover, reading relTime / sessionStatus lazily", () => {
    const win = makeWin();
    const b = install(win);
    win.PinkieMetreList = { relTime: () => "3 分钟前" };
    win.PinkieSessionList = { sessionStatus: () => "running" };
    const row = drawRow();
    b.mark(document.querySelector("aside"), rows());
    hover(row);
    vi.advanceTimersByTime(449);
    expect(document.querySelector(".pk-mpeek")).toBeNull();
    vi.advanceTimersByTime(1);
    const card = document.getElementById("pk-mpeek")!;
    expect(b.open).toBe(true);
    expect(card.getAttribute("role")).toBeNull();
    expect(card.querySelector(".pk-mpeek__title")?.textContent).toBe("重连退避");
    expect(card.querySelector(".pk-mpeek__text")?.textContent).toBe("抖动已经加在 上限之前。");
    expect(card.querySelector(".pk-mpeek__state")?.textContent).toBe("在跑");
    expect(card.querySelector(".pk-mpeek__model")?.textContent).toBe("gpt-5.5");
    expect(card.querySelector(".pk-mpeek__time")?.textContent).toBe("3 分钟前");
    expect(card.style.left).toBe("268px");
    expect(card.style.top).toBe("120px");
    expect(row.querySelector("a")?.getAttribute("aria-describedby")).toBe("pk-mpeek");
  });

  it("adds the preview to existing descriptions and removes only its own ID on Escape", () => {
    const win = makeWin();
    const b = install(win);
    const row = drawRow();
    const link = row.querySelector("a")!;
    link.setAttribute("aria-describedby", "hint status");
    b.mark(null, rows());
    link.focus();
    hover(row);
    vi.advanceTimersByTime(b.DELAY);
    expect(link.getAttribute("aria-describedby")).toBe("hint status pk-mpeek");

    link.setAttribute("aria-describedby", "status\tpk-mpeek changed");
    win.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(b.open).toBe(false);
    expect(document.activeElement).toBe(link);
    expect(link.getAttribute("aria-describedby")).toBe("status changed");
  });

  it("leaves a pre-existing preview ID alone, including on disposal", () => {
    const b = install(makeWin());
    const row = drawRow();
    const link = row.querySelector("a")!;
    link.setAttribute("aria-describedby", "hint pk-mpeek");
    b.mark(null, rows());
    hover(row);
    vi.advanceTimersByTime(b.DELAY);
    expect(b.open).toBe(true);
    expect(link.getAttribute("aria-describedby")).toBe("hint pk-mpeek");
    b.dispose();
    expect(link.getAttribute("aria-describedby")).toBe("hint pk-mpeek");
  });

  it("cleans up the original link without clearing a replacement link's description", () => {
    const b = install(makeWin());
    const row = drawRow();
    const link = row.querySelector("a")!;
    b.mark(null, rows());
    hover(row);
    vi.advanceTimersByTime(b.DELAY);
    expect(link.getAttribute("aria-describedby")).toBe("pk-mpeek");
    const next = link.cloneNode(true) as HTMLAnchorElement;
    next.setAttribute("aria-describedby", "replacement");
    link.replaceWith(next);
    b.hide();
    expect(next.getAttribute("aria-describedby")).toBe("replacement");
    expect(link.hasAttribute("aria-describedby")).toBe(false);
  });

  it("shows 还没有消息 for an empty preview and no meta line without state/model/time", () => {
    const b = install(makeWin());
    const row = drawRow();
    b.mark(null, rows({ lastMessagePreview: "", model: "", updatedAt: null }));
    hover(row);
    vi.advanceTimersByTime(450);
    const text = document.querySelector(".pk-mpeek__text")!;
    expect(text.textContent).toBe("还没有消息");
    expect(text.classList.contains("is-empty")).toBe(true);
    expect(document.querySelector(".pk-mpeek__meta")).toBeNull();
  });

  it("does nothing outside Metre, for touch, for unknown sessions, or for an off-screen row", () => {
    const b = install(makeWin());
    let row = drawRow();
    b.mark(null, rows());

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    hover(row);
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".pk-mpeek")).toBeNull();
    document.documentElement.setAttribute("data-laolao-mode", "metre");

    const touch = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(touch, "pointerType", { value: "touch" });
    row.dispatchEvent(touch);
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".pk-mpeek")).toBeNull();

    row = drawRow("agent:metre:dashboard:unknown");
    hover(row);
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".pk-mpeek")).toBeNull();

    row = drawRow();
    row.getBoundingClientRect = () =>
      ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
    hover(row);
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".pk-mpeek")).toBeNull();
  });

  it("closes on pointer leaving the row, pointerdown, scroll, resize, blur and mode change", () => {
    const win = makeWin();
    const b = install(win);
    const open = () => {
      const row = drawRow();
      b.mark(null, rows());
      hover(row);
      vi.advanceTimersByTime(450);
      expect(b.open).toBe(true);
      return row;
    };
    const row = open();
    row.dispatchEvent(
      new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
    );
    expect(b.open).toBe(false);
    expect(row.querySelector("a")?.hasAttribute("aria-describedby")).toBe(false);

    open();
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(b.open).toBe(false);
    open();
    document.dispatchEvent(new Event("scroll"));
    expect(b.open).toBe(false);
    for (const type of ["resize", "blur", "laolao:modechange"]) {
      open();
      win.dispatchEvent(new Event(type));
      expect(b.open).toBe(false);
    }
  });

  it("Esc closes; it is swallowed only when focus is on the row", () => {
    const win = makeWin();
    const b = install(win);
    const row = drawRow();
    b.mark(null, rows());
    hover(row);
    vi.advanceTimersByTime(450);
    const passing = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    win.dispatchEvent(passing);
    expect(b.open).toBe(false);
    expect(passing.defaultPrevented).toBe(false);

    hover(drawRow());
    vi.advanceTimersByTime(450);
    document.querySelector<HTMLAnchorElement>(".sidebar-recent-session__link")!.focus();
    expect(b.open).toBe(true);
    const own = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    win.dispatchEvent(own);
    expect(b.open).toBe(false);
    expect(own.defaultPrevented).toBe(true);
  });

  it("after a redraw follows the same session onto the new row while the pointer is on it, else closes", async () => {
    const b = install(makeWin());
    hover(drawRow());
    b.mark(null, rows());
    vi.advanceTimersByTime(450);
    expect(b.open).toBe(true);
    // jsdom has no :hover; the pointer stays over the redrawn row.
    const fresh = drawRow();
    const own = fresh.matches.bind(fresh);
    fresh.matches = (selector: string) => selector === ":hover" || own(selector);
    b.mark(null, rows());
    await Promise.resolve();
    expect(b.open).toBe(true);
    expect(fresh.querySelector("a")?.getAttribute("aria-describedby")).toBe("pk-mpeek");

    // Redraw while the focused link goes away with the old row: no blur, so
    // only follow() can close it.
    drawRow();
    expect(b.open).toBe(true);
    b.mark(null, rows());
    await Promise.resolve();
    expect(b.open).toBe(false);
    expect(document.querySelector(".pk-mpeek")).toBeNull();
  });

  it("dispose removes the card, the listeners and Pinkie.metrePeek", () => {
    const win = makeWin();
    const b = installMetrePeek(win as unknown as Window)!;
    const row = drawRow();
    b.mark(null, rows());
    hover(row);
    vi.advanceTimersByTime(450);
    b.dispose();
    expect(document.querySelector(".pk-mpeek")).toBeNull();
    expect("metrePeek" in (win.Pinkie as object)).toBe(false);
    hover(row);
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".pk-mpeek")).toBeNull();
  });
});
