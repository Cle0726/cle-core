// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorageMock } from "../../test-helpers/storage.ts";
import { installMetreBoard, METRE_BOARD_HOST_KEY, METRE_BRAND_KEY } from "./metre-board-boot.ts";
import {
  createMetreBoard,
  METRE_BOARD_SLOTS,
  METRE_BOARD_WIDTH_KEY,
  metreBoardPlacement,
  runningParts,
  type MetreBoardApi,
} from "./metre-board.ts";

const root = document.documentElement;

function resetDom() {
  document.body.replaceChildren();
  for (const name of [
    "data-laolao-mode",
    "data-metre-board",
    "data-pinkie-reduce-motion",
    "data-laolao-startup-home",
    "data-pinkie-sidebar-auto",
  ]) {
    root.removeAttribute(name);
  }
  root.style.removeProperty("--metre-board-w");
}

// vitest runs with isolate: false: every board is disposed in afterEach, even when an
// assertion fails, so no observer or listener outlives its test on the shared window.
const disposers: Array<() => void> = [];

function board(): MetreBoardApi {
  const created = createMetreBoard({ doc: document, win: window });
  disposers.push(created.dispose);
  return created.api;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", createStorageMock());
  resetDom();
});

afterEach(() => {
  while (disposers.length) {
    try {
      disposers.pop()?.();
    } catch {
      // best-effort cleanup
    }
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>)[METRE_BOARD_HOST_KEY];
  resetDom();
});

describe("metreBoardPlacement", () => {
  it("falls back to an overlay when chat 520 + panel 400 do not fit", () => {
    expect(metreBoardPlacement({ innerWidth: 919, navRect: null, savedWidth: 0 })).toEqual({
      mode: "overlay",
      left: 0,
    });
    expect(
      metreBoardPlacement({
        innerWidth: 1100,
        navRect: { width: 260, right: 260 },
        savedWidth: 0,
      }),
    ).toEqual({ mode: "overlay", left: 260 });
  });

  it("docks at 42% of the room, clamped to [400, room - 520, 900]", () => {
    expect(metreBoardPlacement({ innerWidth: 1440, navRect: null, savedWidth: 0 })).toEqual({
      mode: "dock",
      width: 605,
    });
    expect(metreBoardPlacement({ innerWidth: 3000, navRect: null, savedWidth: 0 })).toEqual({
      mode: "dock",
      width: 900,
    });
    expect(metreBoardPlacement({ innerWidth: 1440, navRect: null, savedWidth: 100 })).toEqual({
      mode: "dock",
      width: 400,
    });
    expect(metreBoardPlacement({ innerWidth: 1440, navRect: null, savedWidth: 1300 })).toEqual({
      mode: "dock",
      width: 900,
    });
  });

  it("takes the docked sidebar off the room, but ignores tiny or right-side rects", () => {
    expect(
      metreBoardPlacement({
        innerWidth: 1440,
        navRect: { width: 260, right: 260 },
        savedWidth: 0,
      }),
    ).toEqual({ mode: "dock", width: 496 });
    for (const navRect of [
      { width: 30, right: 30 },
      { width: 260, right: 1000 },
    ]) {
      expect(metreBoardPlacement({ innerWidth: 1440, navRect, savedWidth: 0 })).toEqual({
        mode: "dock",
        width: 605,
      });
    }
  });
});

describe("runningParts", () => {
  it("splits a signature and falls back to the em dash", () => {
    expect(runningParts("3/24")).toEqual(["3", "24"]);
    expect(runningParts(" 3 / 24 ")).toEqual(["3", "24"]);
    expect(runningParts("5")).toEqual(["5", "—"]);
    expect(runningParts("")).toEqual(["—", "—"]);
    expect(runningParts(null)).toEqual(["—", "—"]);
    expect(runningParts("/8")).toEqual(["—", "8"]);
  });
});

describe("createMetreBoard api", () => {
  it("keeps the injection's slot list", () => {
    expect(board().slots).toEqual([
      "plan",
      "sessions",
      "pending",
      "timeline",
      "changes",
      "runtime",
      "memory",
      "raw",
      "all",
    ]);
  });

  it("does not open outside Metre and builds nothing", () => {
    const api = board();
    expect(api.open()).toBe(false);
    expect(api.isOpen).toBe(false);
    expect(document.getElementById("pk-metre-board")).toBeNull();
  });

  it("reserves the resized dock width before resize dispatch returns", () => {
    vi.useFakeTimers();
    vi.stubGlobal("innerWidth", 1440);
    root.setAttribute("data-laolao-mode", "metre");
    const created = createMetreBoard({ doc: document, win: window });
    disposers.push(created.dispose);
    created.start();
    expect(created.api.open()).toBe(true);
    const panel = document.getElementById("pk-metre-board")!;
    expect(panel.style.width).toBe("605px");
    vi.stubGlobal("innerWidth", 1200);
    window.dispatchEvent(new Event("resize"));
    expect(panel.style.width).toBe("504px");
    expect(root.style.getPropertyValue("--metre-board-w")).toBe(panel.style.width);
  });

  it("counts a pinned sidebar but ignores the same sidebar while it becomes a fixed drawer", () => {
    vi.useFakeTimers();
    vi.stubGlobal("innerWidth", 1440);
    root.setAttribute("data-laolao-mode", "metre");
    const sidebar = document.createElement("aside");
    sidebar.className = "shell-nav";
    document.body.append(sidebar);
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 800));

    const created = createMetreBoard({ doc: document, win: window });
    disposers.push(created.dispose);
    created.start();
    expect(created.api.open()).toBe(true);
    const panel = document.getElementById("pk-metre-board")!;
    expect(panel.style.width).toBe("470px");

    // When the drawer detaches, its transition can still report the old visible rect.
    sidebar.style.position = "fixed";
    vi.stubGlobal("innerWidth", 1100);
    window.dispatchEvent(new Event("resize"));
    expect(root.getAttribute("data-metre-board")).toBe("dock");
    expect(panel.style.width).toBe("462px");
    expect(root.style.getPropertyValue("--metre-board-w")).toBe("462px");
  });

  it("still opens a focused overlay when the window is too narrow without the fixed drawer", () => {
    vi.stubGlobal("innerWidth", 850);
    root.setAttribute("data-laolao-mode", "metre");
    const drawer = document.createElement("aside");
    drawer.className = "shell-nav";
    drawer.style.position = "fixed";
    document.body.append(drawer);
    vi.spyOn(drawer, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 800));

    expect(board().open()).toBe(true);
    const panel = document.getElementById("pk-metre-board")!;
    expect(root.getAttribute("data-metre-board")).toBe("overlay");
    expect(panel.style.left).toBe("0px");
    expect(root.style.getPropertyValue("--metre-board-w")).toBe("");
    expect(document.activeElement).toBe(panel);
  });

  it("opens docked in Metre with nine placeholder cards and four stats", () => {
    root.setAttribute("data-laolao-mode", "metre");
    const opened = vi.fn();
    window.addEventListener("pinkie:metre-board-open", opened, { once: true });
    const api = board();
    expect(api.open()).toBe(true);
    const page = document.getElementById("pk-metre-board")!;
    expect(page.hidden).toBe(false);
    expect(page.getAttribute("aria-label")).toBe("总谱");
    expect(page.classList.contains("is-docked")).toBe(true);
    expect(root.getAttribute("data-metre-board")).toBe("dock");
    expect(root.style.getPropertyValue("--metre-board-w")).toBe(page.style.width);
    const cards = page.querySelectorAll<HTMLElement>(".pk-metre-board__card");
    expect([...cards].map((c) => c.dataset.metreSlot)).toEqual(METRE_BOARD_SLOTS.map((s) => s.id));
    expect([...cards].every((c) => c.dataset.metreState === "placeholder")).toBe(true);
    expect(page.querySelectorAll(".pk-mb-empty")).toHaveLength(9);
    expect(page.querySelectorAll("[data-metre-stat]")).toHaveLength(4);
    expect(
      [...page.querySelectorAll<HTMLButtonElement>("[data-metre-action]")].map((b) => [
        b.dataset.metreAction,
        b.disabled,
      ]),
    ).toEqual([
      ["pause", true],
      ["stop", true],
    ]);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(api.isOpen).toBe(true);
  });

  it("uses the Metre brand mark when one is provided", () => {
    root.setAttribute("data-laolao-mode", "metre");
    const created = createMetreBoard({
      doc: document,
      win: window,
      brandMark: () => '<svg class="brand-test"></svg>',
    });
    disposers.push(created.dispose);
    created.api.open();
    expect(document.querySelector(".pk-metre-board__title .brand-test")).not.toBeNull();
  });

  it("reuses unchanged stat nodes and only pulses changed valid non-elapsed values", () => {
    root.setAttribute("data-laolao-mode", "metre");
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const api = board();
    expect(api.open()).toBe(true);
    const running = document.querySelector<HTMLElement>('[data-metre-stat="running"]')!;
    const state = document.querySelector<HTMLElement>('[data-metre-stat="state"]')!;
    const elapsed = document.querySelector<HTMLElement>('[data-metre-stat="elapsed"]')!;
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel, addEventListener: vi.fn() }) as unknown as Animation);
    running.animate = animate;
    state.animate = animate;
    elapsed.animate = animate;

    expect(api.setStat("running", "1/4")).toBe(true);
    const first = running.firstElementChild;
    expect(api.setStat("running", "1/4")).toBe(true);
    expect(running.firstElementChild).toBe(first);
    expect(running.dataset.metreValue).toBe("1/4");
    expect(animate).not.toHaveBeenCalled();
    api.setStat("running", "2/4");
    expect([...running.children].map((child) => child.textContent)).toEqual(["2", "4"]);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenLastCalledWith(
      [
        { opacity: 0.68, translate: "0 3px" },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 200, easing: "cubic-bezier(.2,.75,.2,1)" },
    );
    api.setStat("running", "2/4");
    api.setStat("elapsed", "0:01");
    api.setStat("elapsed", "0:02");
    api.setStat("running", null);
    api.setStat("running", "");
    expect(running.dataset.metreValue).toBe("—");
    expect([...running.children].map((child) => child.textContent)).toEqual(["—", "—"]);
    api.setStat("running", "3/4");
    expect(animate).toHaveBeenCalledTimes(1);

    api.setStat("state", "进行中");
    api.setStat("state", "暂停");
    expect(animate).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    api.setStat("running", "4/4");
    hidden.mockReturnValue(false);
    root.setAttribute("data-pinkie-reduce-motion", "");
    window.dispatchEvent(new Event("pinkie:motion-change"));
    expect(cancel).toHaveBeenCalledTimes(2);
    api.setStat("running", "5/4");
    root.removeAttribute("data-pinkie-reduce-motion");
    api.close();
    expect(api.isOpen).toBe(false);
    api.setStat("running", "6/4");
    expect(animate).toHaveBeenCalledTimes(2);
    expect(api.setStat("unknown", "ignored")).toBe(false);
  });

  it("fill / reset / setStat / enableActions follow the injection", () => {
    root.setAttribute("data-laolao-mode", "metre");
    const api = board();
    const node = document.createElement("p");
    node.textContent = "live";
    expect(api.fill("all", node)).toBe(true);
    const card = document.getElementById("pk-metre-board-all")!;
    expect(card.dataset.metreState).toBe("live");
    expect(card.querySelector(".pk-metre-board__body")?.firstChild).toBe(node);
    expect(api.fill("nope", node)).toBe(false);
    expect(api.fill("plan", null)).toBe(false);

    expect(api.reset("all")).toBe(true);
    expect(card.dataset.metreState).toBe("placeholder");
    expect(card.querySelector(".pk-mb-empty")?.textContent).toBe("正在读取…");
    expect(api.reset("nope")).toBe(false);

    expect(api.setStat("running", "3/24")).toBe(true);
    const running = document.querySelector('[data-metre-stat="running"]')!;
    expect([...running.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["3", "24"]);
    api.setStat("state", "在奏");
    expect(document.querySelector('[data-metre-stat="state"]')?.textContent).toBe("在奏");
    api.setStat("state", "");
    expect(document.querySelector('[data-metre-stat="state"]')?.textContent).toBe("—");
    expect(api.setStat("nope", "x")).toBe(false);

    const stop = vi.fn();
    api.enableActions({ stop });
    const pause = document.querySelector<HTMLButtonElement>('[data-metre-action="pause"]')!;
    const stopBtn = document.querySelector<HTMLButtonElement>('[data-metre-action="stop"]')!;
    expect(pause.disabled).toBe(true);
    expect(stopBtn.disabled).toBe(false);
    stopBtn.click();
    expect(stop).toHaveBeenCalledWith(stopBtn);

    // A second call replaces the handlers (like assigning onclick), it does not stack them.
    const stop2 = vi.fn();
    const pauseFn = vi.fn();
    api.enableActions({ stop: stop2, pause: pauseFn });
    stopBtn.click();
    pause.click();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop2).toHaveBeenCalledTimes(1);
    expect(pauseFn).toHaveBeenCalledWith(pause);
    api.enableActions({});
    expect(stopBtn.disabled).toBe(true);
    expect(pause.disabled).toBe(true);
  });

  it("closes after the 300ms leave slide and gives the width back", () => {
    vi.useFakeTimers();
    root.setAttribute("data-laolao-mode", "metre");
    const closed = vi.fn();
    window.addEventListener("pinkie:metre-board-closed", closed, { once: true });
    const api = board();
    api.open();
    const page = document.getElementById("pk-metre-board")!;
    api.close();
    expect(page.classList.contains("is-leaving")).toBe(true);
    expect(api.isOpen).toBe(false);
    expect(page.hidden).toBe(false);
    vi.advanceTimersByTime(300);
    expect(page.hidden).toBe(true);
    expect(page.classList.contains("is-leaving")).toBe(false);
    expect(root.hasAttribute("data-metre-board")).toBe(false);
    expect(root.style.getPropertyValue("--metre-board-w")).toBe("");
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("releases interaction immediately and only its own leave animation can close", () => {
    vi.useFakeTimers();
    vi.stubGlobal("innerWidth", 1440);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    root.setAttribute("data-laolao-mode", "metre");
    document.body.innerHTML =
      '<aside class="sidebar"><div class="laolao-session-controls"></div></aside>';
    const created = createMetreBoard({ doc: document, win: window });
    disposers.push(created.dispose);
    created.start();
    const opener = document.querySelector<HTMLButtonElement>(".pk-metre-nav--board")!;
    opener.click();
    const panel = document.getElementById("pk-metre-board")!;
    expect(panel.inert).toBe(false);
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    const closed = vi.fn();
    window.addEventListener("pinkie:metre-board-closed", closed, { once: true });
    created.api.close();
    expect(panel.inert).toBe(true);
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    const end = (el: Element, name: string) => {
      const event = new Event("animationend", { bubbles: true });
      Object.defineProperty(event, "animationName", { value: name });
      el.dispatchEvent(event);
    };
    end(panel.firstElementChild!, "pk-metre-board-out");
    end(panel, "pk-metre-board-in");
    expect(panel.hidden).toBe(false);
    end(panel, "pk-metre-board-out");
    expect(panel.hidden).toBe(true);
    expect(closed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(210);
    expect(closed).toHaveBeenCalledTimes(1);
    opener.click();
    expect(panel.inert).toBe(false);
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    vi.restoreAllMocks();
  });

  it("finishes a pending leave immediately when reduced motion is enabled", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    root.setAttribute("data-laolao-mode", "metre");
    const created = createMetreBoard({ doc: document, win: window });
    disposers.push(created.dispose);
    created.start();
    const closed = vi.fn();
    window.addEventListener("pinkie:metre-board-closed", closed);
    try {
      created.api.open();
      const panel = document.getElementById("pk-metre-board")!;
      created.api.close();
      expect(panel.hidden).toBe(false);
      expect(panel.classList.contains("is-leaving")).toBe(true);
      window.dispatchEvent(new Event("pinkie:motion-change"));
      expect(panel.hidden).toBe(false);
      expect(closed).not.toHaveBeenCalled();

      root.setAttribute("data-pinkie-reduce-motion", "");
      window.dispatchEvent(new Event("pinkie:motion-change"));
      expect(panel.hidden).toBe(true);
      expect(panel.classList.contains("is-leaving")).toBe(false);
      expect(root.hasAttribute("data-metre-board")).toBe(false);
      expect(closed).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(210);
      expect(closed).toHaveBeenCalledTimes(1);

      created.api.open();
      window.dispatchEvent(new Event("pinkie:motion-change"));
      expect(panel.hidden).toBe(false);
      expect(created.api.isOpen).toBe(true);
      expect(closed).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("pinkie:metre-board-closed", closed);
    }
  });

  it("falls back after 210ms, cancels a stale close and closes immediately offscreen", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    root.setAttribute("data-laolao-mode", "metre");
    const api = board();
    api.open();
    const panel = document.getElementById("pk-metre-board")!;
    api.close();
    vi.advanceTimersByTime(209);
    expect(panel.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(panel.hidden).toBe(true);
    api.open();
    api.close();
    api.open();
    vi.advanceTimersByTime(210);
    expect(panel.hidden).toBe(false);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    api.close();
    expect(panel.hidden).toBe(true);
    vi.restoreAllMocks();
  });

  it("Escape cancels a splitter drag without closing or persisting the board", () => {
    vi.useFakeTimers();
    vi.stubGlobal("innerWidth", 1440);
    root.setAttribute("data-laolao-mode", "metre");
    localStorage.setItem(METRE_BOARD_WIDTH_KEY, "450");
    const created = createMetreBoard({ doc: document, win: window });
    disposers.push(created.dispose);
    created.start();
    created.api.open();
    const panel = document.getElementById("pk-metre-board")!;
    const grip = panel.querySelector<HTMLElement>(".pk-metre-board__grip")!;
    let captured = false;
    grip.setPointerCapture = () => {
      captured = true;
    };
    grip.hasPointerCapture = () => captured;
    grip.releasePointerCapture = () => {
      captured = false;
    };
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX });
      Object.defineProperty(event, "pointerId", { value: 1 });
      grip.dispatchEvent(event);
    };
    grip.focus();
    pointer("pointerdown", 990);
    pointer("pointermove", 890);
    vi.advanceTimersByTime(20);
    expect(panel.style.width).toBe("550px");
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    grip.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(panel.style.width).toBe("450px");
    expect(panel.classList.contains("is-resizing")).toBe(false);
    expect(captured).toBe(false);
    expect(created.api.isOpen).toBe(true);
    expect(localStorage.getItem(METRE_BOARD_WIDTH_KEY)).toBe("450");
    pointer("pointerup", 890);
    expect(panel.style.width).toBe("450px");
  });

  it("closes at once under reduced motion; toggle flips", () => {
    root.setAttribute("data-laolao-mode", "metre");
    root.setAttribute("data-pinkie-reduce-motion", "");
    const api = board();
    expect(api.toggle()).toBe(true);
    expect(api.toggle()).toBe(false);
    expect(document.getElementById("pk-metre-board")!.hidden).toBe(true);
  });

  it("remembers the dragged width only through localStorage", () => {
    localStorage.setItem(METRE_BOARD_WIDTH_KEY, "450");
    root.setAttribute("data-laolao-mode", "metre");
    const api = board();
    api.open();
    expect(document.getElementById("pk-metre-board")!.style.width).toBe("450px");
  });

  it("keepPlace returns the callback result", () => {
    expect(board().keepPlace(() => 7)).toBe(7);
  });
});

describe("entries", () => {
  it.each([820, 1440])(
    "restores the rebuilt sidebar opener after Escape at %ipx",
    async (width) => {
      vi.useFakeTimers();
      vi.stubGlobal("innerWidth", width);
      root.setAttribute("data-laolao-mode", "metre");
      root.setAttribute("data-pinkie-reduce-motion", "");
      document.body.innerHTML =
        '<div class="shell"><aside class="sidebar"><div class="laolao-session-controls"></div></aside><input></div>';
      const { api, start, dispose } = createMetreBoard({
        doc: document,
        win: window,
        createObserver(handler) {
          const observer = new MutationObserver(handler);
          return {
            watch: (node, options) => observer.observe(node, { ...options, subtree: true }),
            disconnect: () => observer.disconnect(),
          };
        },
      });
      disposers.push(dispose);
      start();
      const controls = document.querySelector(".laolao-session-controls")!;
      const opener = () => controls.querySelector<HTMLButtonElement>(".pk-metre-nav--board")!;
      const original = opener();
      original.focus();
      original.click();
      const close = document.querySelector<HTMLButtonElement>(".pk-metre-board__close")!;
      close.focus();
      controls.replaceChildren();
      await vi.advanceTimersByTimeAsync(150);
      expect(opener()).not.toBe(original);
      expect(document.activeElement).toBe(close);
      close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(api.isOpen).toBe(false);
      expect(document.activeElement).toBe(opener());

      opener().click();
      controls.replaceChildren();
      await vi.advanceTimersByTimeAsync(150);
      const outside = document.querySelector("input")!;
      outside.focus();
      api.close();
      expect(document.activeElement).toBe(outside);

      // A synchronous closed listener can move focus before close() returns.
      opener().focus();
      opener().click();
      close.focus();
      controls.replaceChildren();
      await vi.advanceTimersByTimeAsync(150);
      const onClosed = vi.fn(() => outside.focus());
      window.addEventListener("pinkie:metre-board-closed", onClosed, { once: true });
      api.close();
      expect(onClosed).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(outside);
    },
  );

  it.each([820, 1440])(
    "keeps the new opener when reopening during the leave slide at %ipx",
    async (width) => {
      vi.useFakeTimers();
      vi.stubGlobal("innerWidth", width);
      root.setAttribute("data-laolao-mode", "metre");
      root.setAttribute("data-laolao-startup-home", "");
      document.body.innerHTML =
        '<div class="shell"><aside class="sidebar"><div class="laolao-session-controls"></div></aside>' +
        '<div class="laolao-startup-home"></div></div>';
      const { api, start, dispose } = createMetreBoard({ doc: document, win: window });
      disposers.push(dispose);
      start();
      const nav = document.querySelector<HTMLButtonElement>(".pk-metre-nav--board")!;
      nav.focus();
      nav.click();
      const close = document.querySelector<HTMLButtonElement>(".pk-metre-board__close")!;
      close.focus();
      close.click();
      await vi.advanceTimersByTimeAsync(80);
      expect(document.querySelector(".pk-metre-board")?.classList.contains("is-leaving")).toBe(
        true,
      );

      const quick = document.querySelector<HTMLButtonElement>(".pk-metre-quick__all")!;
      quick.focus();
      quick.click();
      close.focus();
      nav.remove();
      window.dispatchEvent(new Event("resize"));
      await vi.advanceTimersByTimeAsync(150);
      expect(document.querySelector(".pk-metre-nav--board")).not.toBeNull();
      expect(api.isOpen).toBe(true);
      close.click();
      expect(document.activeElement).toBe(quick);
      await vi.advanceTimersByTimeAsync(300);
      expect(document.activeElement).toBe(quick);
    },
  );

  it("adds the sidebar row and the home quick cards in Metre", async () => {
    vi.useFakeTimers();
    root.setAttribute("data-laolao-mode", "metre");
    root.setAttribute("data-laolao-startup-home", "");
    root.setAttribute("data-pinkie-reduce-motion", "");
    document.body.innerHTML =
      '<div class="shell"><aside class="sidebar"><div class="laolao-session-controls"></div></aside>' +
      '<div class="laolao-startup-home"><div class="laolao-startup-home__recent"></div></div></div>';
    const { api, start, dispose } = createMetreBoard({ doc: document, win: window });
    disposers.push(dispose);
    start();
    const nav = document.querySelector<HTMLButtonElement>(".pk-metre-nav--board")!;
    expect(nav.textContent).toBe("总谱");
    const quick = document.querySelector(".pk-metre-quick")!;
    expect(quick.nextElementSibling?.classList.contains("laolao-startup-home__recent")).toBe(true);
    expect([...quick.querySelectorAll(".pk-metre-quick__title")].map((n) => n.textContent)).toEqual(
      ["总谱", "项目记忆", "调音"],
    );
    nav.click();
    expect(api.isOpen).toBe(true);
    nav.click();
    expect(api.isOpen).toBe(false);

    // Leaving Metre closes the board on the next debounced sync.
    api.open();
    root.setAttribute("data-laolao-mode", "chat");
    await vi.advanceTimersByTimeAsync(150);
    expect(api.isOpen).toBe(false);
  });

  it("dispose disconnects both observers, drops listeners and cancels the pending sync", async () => {
    vi.useFakeTimers();
    root.setAttribute("data-laolao-mode", "metre");
    document.body.innerHTML =
      '<div class="shell"><aside class="sidebar"><div class="laolao-session-controls"></div></aside></div>';
    const disconnect = vi.fn();
    const created = createMetreBoard({
      doc: document,
      win: window,
      createObserver: () => ({ watch: vi.fn(), disconnect }),
    });
    disposers.push(created.dispose);
    created.start();
    created.api.open();
    expect(created.api.isOpen).toBe(true);
    // Leaving Metre queues a sync that would close the board; dispose cancels it.
    root.setAttribute("data-laolao-mode", "chat");
    await Promise.resolve();
    created.dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(created.api.isOpen).toBe(true);
    // Neither the root observer nor the resize listener queues another sync.
    root.setAttribute("data-laolao-startup-home", "");
    window.dispatchEvent(new Event("resize"));
    await vi.advanceTimersByTimeAsync(500);
    expect(created.api.isOpen).toBe(true);
  });
});

describe("installMetreBoard", () => {
  it("stays inert when the legacy injection owns the slot", () => {
    const legacy = { legacy: true };
    const target: Record<string, unknown> = { document, [METRE_BOARD_HOST_KEY]: legacy };
    expect(installMetreBoard(target)).toBeNull();
    expect(target[METRE_BOARD_HOST_KEY]).toBe(legacy);
  });

  it("returns null without a document", () => {
    expect(installMetreBoard({})).toBeNull();
  });

  it("publishes the host synchronously so a later injection stays inert", () => {
    const target = window as unknown as Record<string, unknown>;
    const installed = installMetreBoard(target);
    disposers.push(() => installed?.dispose());
    expect(installed).not.toBeNull();
    const host = target[METRE_BOARD_HOST_KEY] as MetreBoardApi;
    expect(host).toBe(installed!.api);
    for (const key of ["open", "close", "toggle", "keepPlace", "fill", "reset", "setStat"]) {
      expect(typeof (host as unknown as Record<string, unknown>)[key]).toBe("function");
    }
    expect(installMetreBoard(target)).toBeNull();
  });

  it("reads the shared domWatch observer and the brand mark lazily", () => {
    root.setAttribute("data-laolao-mode", "metre");
    const watch = vi.fn();
    const createObserver = vi.fn(() => ({ watch }));
    const mark = vi.fn(() => '<svg class="brand-lazy"></svg>');
    const target: Record<string, unknown> = {
      document,
      innerWidth: 1440,
      localStorage,
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      addEventListener: window.addEventListener.bind(window),
      dispatchEvent: window.dispatchEvent.bind(window),
      MutationObserver: window.MutationObserver,
      Pinkie: { domWatch: { createObserver } },
    };
    const installed = installMetreBoard(target)!;
    disposers.push(() => installed.dispose());
    expect(createObserver).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledWith(document.body, { childList: true });
    expect(mark).not.toHaveBeenCalled();
    target[METRE_BRAND_KEY] = { mark };
    installed.api.open();
    expect(mark).toHaveBeenCalledWith({ title: "" });
    expect(document.querySelector(".brand-lazy")).not.toBeNull();
  });
});
