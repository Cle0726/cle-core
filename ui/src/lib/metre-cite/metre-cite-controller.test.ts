/* @vitest-environment jsdom */

// K6 metre-cite controller: the DOM half of laolao-metre-cite.js (badges, sources row, hover card, open).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CITE_WATCH_SELECTOR,
  createMetreCite,
  type MetreCite,
  type MetreCiteDomWatch,
} from "./metre-cite-controller.ts";
import type { HistoryItem } from "./metre-cite.ts";

let cite: MetreCite | null = null;
let frames: FrameRequestCallback[] = [];
let bus: EventTarget;

function makeWin(extra: Record<string, unknown> = {}) {
  bus = new EventTarget();
  return {
    addEventListener: bus.addEventListener.bind(bus),
    removeEventListener: bus.removeEventListener.bind(bus),
    requestAnimationFrame: (cb: FrameRequestCallback) => frames.push(cb),
    cancelAnimationFrame: vi.fn(),
    innerWidth: 1000,
    innerHeight: 800,
    open: vi.fn(),
    ...extra,
  } as unknown as Window & { open: ReturnType<typeof vi.fn> };
}

function makeDomWatch() {
  const handlers: (() => void)[] = [];
  const disconnect = vi.fn();
  const watch = vi.fn<MetreCiteDomWatch["watch"]>((_selector, handler, options) => {
    handlers.push(handler);
    if (options?.immediate) {
      handler();
    }
    return { disconnect };
  });
  return { watch, disconnect, handlers };
}

function flush(): void {
  const queued = frames;
  frames = [];
  for (const cb of queued) {
    cb(0);
  }
}

const HISTORY: (HistoryItem & Record<string, unknown>)[] = [
  { role: "user", id: "u1", content: "q" },
  {
    role: "toolResult",
    toolName: "web_search",
    id: "t1",
    content: JSON.stringify([
      { url: "https://a.example/x", title: "Alpha", snippet: "alpha snippet" },
      { url: "https://www.b.example/y" },
    ]),
  },
  { role: "assistant", id: "a1", content: "answer [1]" },
];

function mountPane(history: unknown[] = HISTORY) {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state?: unknown;
  };
  pane.setAttribute("active", "");
  pane.state = { chatMessages: history };
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  group.dataset.pinkieSources = "shared-signature";
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  bubble.dataset.messageId = "msg:a1";
  const badge = document.createElement("a");
  badge.className = "pinkie-cite";
  badge.setAttribute("href", "https://old.example/");
  badge.setAttribute("aria-label", "旧标签");
  badge.textContent = "1";
  bubble.append(badge);
  const row = document.createElement("div");
  row.className = "pinkie-sources";
  row.textContent = "shared row";
  group.append(bubble, row);
  pane.append(group);
  document.body.append(pane);
  return { pane, group, badge, row };
}

function start(win = makeWin(), domWatch = makeDomWatch()) {
  cite = createMetreCite({ doc: document, win, domWatch });
  cite.start();
  flush();
  return { win, domWatch };
}

beforeEach(() => {
  frames = [];
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  delete document.documentElement.dataset.pinkiePlatform;
  document.body.innerHTML = "";
});

afterEach(() => {
  cite?.stop();
  cite = null;
});

describe("metre-cite controller: painting", () => {
  it("subscribes to the shared observer with the injection's selector, immediately", () => {
    const { domWatch } = start();
    expect(domWatch.watch).toHaveBeenCalledWith(CITE_WATCH_SELECTOR, expect.any(Function), {
      immediate: true,
    });
    expect(CITE_WATCH_SELECTOR).toBe(
      ".pinkie-sources, .pinkie-cite, .pk-mcite-row, #pk-mcite-card",
    );
  });

  it("renumbers badges to this turn's sources and rebuilds the sources row", () => {
    const { badge, row } = mountPane();
    start();
    expect(badge.getAttribute("href")).toBe("https://a.example/x");
    expect(badge.getAttribute("aria-label")).toBe("来源 1：Alpha，a.example");
    expect(badge.dataset.pkCiteN).toBe("1");
    expect(badge.dataset.pkCiteHref).toBe("https://old.example/");
    expect(badge.dataset.pkCiteLabel).toBe("旧标签");

    expect(row.classList.contains("pk-mcite-row")).toBe(true);
    expect(row.getAttribute("role")).toBe("list");
    expect(row.getAttribute("aria-label")).toBe("来源，共 2 处");
    expect(row.querySelector(".pk-mcite-row__label")?.textContent).toBe("Sources");
    const chips = [...row.querySelectorAll<HTMLAnchorElement>(".pk-mcite-chip")];
    expect(chips.map((chip) => chip.href)).toEqual([
      "https://a.example/x",
      "https://www.b.example/y",
    ]);
    expect(chips[0].getAttribute("role")).toBe("listitem");
    expect(chips[0].querySelector(".pk-mcite-chip__title")?.textContent).toBe("Alpha");
    expect(chips[0].querySelector(".pk-mcite-chip__host")?.textContent).toBe("a.example");
    // No title: the host stands in as the title and there is no separate host span.
    expect(chips[1].querySelector(".pk-mcite-chip__title")?.textContent).toBe("b.example");
    expect(chips[1].querySelector(".pk-mcite-chip__host")).toBeNull();
    expect(chips[1].getAttribute("aria-label")).toBe("来源 2：b.example");
  });

  it("does not rebuild the row or rewrite badges when nothing changed", () => {
    const { badge, row } = mountPane();
    start();
    const firstChip = row.querySelector(".pk-mcite-chip");
    const setAttribute = vi.spyOn(badge, "setAttribute");
    cite?.paint();
    flush();
    expect(row.querySelector(".pk-mcite-chip")).toBe(firstChip);
    expect(setAttribute).not.toHaveBeenCalled();
  });

  it("coalesces repeated paint() calls into one frame", () => {
    mountPane();
    start();
    cite?.paint();
    cite?.paint();
    expect(frames).toHaveLength(1);
  });

  it("leaves other modes untouched", () => {
    document.documentElement.setAttribute("data-laolao-mode", "classic");
    const { badge, row } = mountPane();
    start();
    expect(badge.getAttribute("href")).toBe("https://old.example/");
    expect(row.textContent).toBe("shared row");
  });

  it("skips a group whose bubble does not match a history entry", () => {
    const { badge, group } = mountPane();
    group.querySelector<HTMLElement>(".chat-bubble")!.dataset.messageId = "msg:nope";
    start();
    expect(badge.getAttribute("href")).toBe("https://old.example/");
  });

  it("restores badges and drops the row when leaving Metre", () => {
    const { badge, group, row } = mountPane();
    start();
    document.documentElement.setAttribute("data-laolao-mode", "classic");
    bus.dispatchEvent(new Event("laolao:modechange"));
    flush();
    expect(badge.getAttribute("href")).toBe("https://old.example/");
    expect(badge.getAttribute("aria-label")).toBe("旧标签");
    expect(badge.hasAttribute("data-pk-cite-href")).toBe(false);
    expect(badge.hasAttribute("data-pk-cite-n")).toBe(false);
    expect(row.isConnected).toBe(false);
    // The shared module's signature is cleared so it rebuilds its own row.
    expect(group.dataset.pinkieSources).toBeUndefined();
  });

  it("removes the aria-label on restore when the badge had none", () => {
    const { badge } = mountPane();
    badge.removeAttribute("aria-label");
    start();
    document.documentElement.setAttribute("data-laolao-mode", "classic");
    cite?.paint();
    flush();
    expect(badge.hasAttribute("aria-label")).toBe(false);
  });

  it("publishes sourcesFor with the parse cache", () => {
    start();
    expect(cite?.sourcesFor(HISTORY, 2).map((s) => s.host)).toEqual(["a.example", "b.example"]);
  });
});

describe("metre-cite controller: hover card", () => {
  it("shows a card for a hovered badge and hides it on Escape", () => {
    const { badge } = mountPane();
    start();
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    const card = cite?.card;
    expect(card?.id).toBe("pk-mcite-card");
    expect(card?.parentElement).toBe(document.body);
    expect(card?.hasAttribute("role")).toBe(false);
    expect(card?.querySelector(".pk-mcite-card__n")?.textContent).toBe("1");
    expect(card?.querySelector(".pk-mcite-card__host")?.textContent).toBe("a.example");
    expect(card?.querySelector(".pk-mcite-card__title")?.textContent).toBe("Alpha");
    expect(card?.querySelector(".pk-mcite-card__snippet")?.textContent).toBe("alpha snippet");
    expect(card?.querySelector(".pk-mcite-card__foot")?.textContent).toBe("点一下打开原网页");
    expect(card?.dataset.side).toBe("below");
    expect(card?.style.left).toBe("8px");
    expect(badge.getAttribute("aria-describedby")).toBe("pk-mcite-card");

    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
    document.body.dispatchEvent(escape);
    expect(cite?.card).toBeNull();
    expect(card?.isConnected).toBe(false);
    expect(badge.hasAttribute("aria-describedby")).toBe(false);
  });

  it("hides the card when the pointer leaves the anchor", () => {
    const { badge } = mountPane();
    start();
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    badge.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: null }));
    expect(cite?.card).toBeNull();
  });

  it("marks the card still under reduced motion", () => {
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    const { badge } = mountPane();
    start();
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(cite?.card?.dataset.still).toBe("1");
  });

  it("follows keyboard focus onto a chip and away from it", () => {
    const { row } = mountPane();
    start();
    const chip = row.querySelectorAll<HTMLElement>(".pk-mcite-chip")[1];
    chip.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(cite?.card?.querySelector(".pk-mcite-card__host")?.textContent).toBe("b.example");
    expect(cite?.card?.querySelector(".pk-mcite-card__title")).toBeNull();
    document.body.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(cite?.card).toBeNull();
  });

  it("hides the card on scroll, resize and session switch", () => {
    const { badge } = mountPane();
    start();
    for (const fire of [
      () => document.dispatchEvent(new Event("scroll")),
      () => bus.dispatchEvent(new Event("resize")),
      () => bus.dispatchEvent(new Event("pinkie:session-selected")),
    ]) {
      badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
      expect(cite?.card).not.toBeNull();
      fire();
      expect(cite?.card).toBeNull();
    }
  });

  it("shows nothing outside Metre", () => {
    const { badge } = mountPane();
    start();
    document.documentElement.setAttribute("data-laolao-mode", "classic");
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(cite?.card).toBeNull();
  });
});

describe("metre-cite controller: active card during repaint", () => {
  function replaceSources(
    pane: ReturnType<typeof mountPane>["pane"],
    sources: { url: string; title?: string; snippet?: string }[],
  ) {
    pane.state = {
      chatMessages: [HISTORY[0], { ...HISTORY[1], content: JSON.stringify(sources) }, HISTORY[2]],
    };
    cite?.paint();
    flush();
  }

  it("keeps existing and concurrent descriptions when Escape dismisses the badge card", () => {
    const { badge } = mountPane();
    badge.setAttribute("aria-describedby", "manual note");
    start();
    badge.focus();
    expect(badge.getAttribute("aria-describedby")).toBe("manual note pk-mcite-card");
    badge.setAttribute("aria-describedby", "manual note pk-mcite-card later");
    badge.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(badge.getAttribute("aria-describedby")).toBe("manual note later");
    expect(document.activeElement).toBe(badge);
    expect(cite?.card).toBeNull();
  });

  it("does not duplicate or own an inherited card ID", () => {
    const { badge } = mountPane();
    badge.setAttribute("aria-describedby", "other pk-mcite-card");
    start();
    badge.focus();
    expect(badge.getAttribute("aria-describedby")).toBe("other pk-mcite-card");
    cite?.stop();
    expect(badge.getAttribute("aria-describedby")).toBe("other pk-mcite-card");
  });

  it("updates the same badge and snippet without rewriting subsequent stable frames", () => {
    const { pane, badge } = mountPane();
    start();
    badge.focus();
    const source = { url: "https://a.example/x", title: "Revised" };
    replaceSources(pane, [{ ...source, snippet: "first" }]);
    expect(cite?.card?.querySelector(".pk-mcite-card__title")?.textContent).toBe("Revised");
    replaceSources(pane, [{ ...source, snippet: "second" }]);
    expect(cite?.card?.querySelector(".pk-mcite-card__snippet")?.textContent).toBe("second");
    const card = cite?.card;
    const set = vi.spyOn(badge, "setAttribute");
    replaceSources(pane, [{ ...source, snippet: "second" }]);
    expect(cite?.card).toBe(card);
    expect(set).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(badge);
  });

  it("keeps keyboard focus on the same URL after reordering but not after removal", () => {
    const { pane, row } = mountPane();
    start();
    row.querySelector<HTMLElement>(".pk-mcite-chip")!.focus();
    const first = { url: "https://www.b.example/y" };
    replaceSources(pane, [first, { url: "https://a.example/x", title: "Revised" }]);
    expect(document.activeElement).toBe(row.querySelectorAll(".pk-mcite-chip")[1]);
    expect(cite?.card?.querySelector(".pk-mcite-card__n")?.textContent).toBe("2");
    expect(cite?.card?.querySelector(".pk-mcite-card__title")?.textContent).toBe("Revised");
    replaceSources(pane, [first]);
    expect(row.contains(document.activeElement)).toBe(false);
    expect(cite?.card).toBeNull();
  });

  it("keeps a dismissed card closed while restoring the focused chip", () => {
    const { pane, row } = mountPane();
    start();
    const chip = row.querySelector<HTMLElement>(".pk-mcite-chip")!;
    chip.focus();
    chip.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(cite?.card).toBeNull();
    replaceSources(pane, [{ url: "https://a.example/x", title: "Revised" }]);
    expect(document.activeElement).toBe(row.querySelector(".pk-mcite-chip"));
    expect(cite?.card).toBeNull();
  });

  it("does not steal focus from elsewhere when a hovered chip is detached", () => {
    const { pane, row, badge } = mountPane();
    start();
    badge.focus();
    const chip = row.querySelector<HTMLElement>(".pk-mcite-chip")!;
    chip.dispatchEvent(new Event("pointerover", { bubbles: true }));
    replaceSources(pane, [{ url: "https://a.example/x", title: "Revised" }]);
    expect(chip.isConnected).toBe(false);
    expect(document.activeElement).toBe(badge);
    expect(cite?.card).toBeNull();
    expect(chip.hasAttribute("aria-describedby")).toBe(false);
  });

  it("does not reopen a stale card when the source disappears from the same group", () => {
    const { pane, badge } = mountPane();
    start();
    badge.focus();
    replaceSources(pane, []);
    expect(cite?.card).toBeNull();
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(cite?.card).toBeNull();
  });

  it("still schedules cleanup when the orphan card is the last watched element", () => {
    const { pane, badge } = mountPane();
    const { domWatch } = start();
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(cite?.card).not.toBeNull();
    pane.remove();
    if (document.querySelector(CITE_WATCH_SELECTOR)) {
      domWatch.handlers[0]!();
    }
    flush();
    expect(cite?.card).toBeNull();
    expect(badge.hasAttribute("aria-describedby")).toBe(false);
    expect(document.querySelector(CITE_WATCH_SELECTOR)).toBeNull();
  });
});

describe("metre-cite controller: opening sources", () => {
  it("opens a clicked chip instead of navigating the page", () => {
    const { row } = mountPane();
    const { win } = start();
    const chip = row.querySelector<HTMLElement>(".pk-mcite-chip")!;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    chip.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(win.open).toHaveBeenCalledWith("https://a.example/x", "_blank", "noopener");
  });

  it("leaves modified clicks to the browser", () => {
    const { row } = mountPane();
    const { win } = start();
    const chip = row.querySelector<HTMLElement>(".pk-mcite-chip")!;
    chip.addEventListener("click", (event) => event.preventDefault());
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    chip.dispatchEvent(click);
    expect(win.open).not.toHaveBeenCalled();
  });

  it("routes to the Mac in-app browser first", () => {
    const postMessage = vi.fn();
    start(makeWin({ webkit: { messageHandlers: { laolaoBrowserWorkspace: { postMessage } } } }));
    expect(cite?.openUrl("https://a.example/")).toBe("app-browser");
    expect(postMessage).toHaveBeenCalledWith({ action: "open", url: "https://a.example/" });
  });

  it("routes to the Windows in-app browser, then the system browser", () => {
    document.documentElement.dataset.pinkiePlatform = "windows";
    const browser_workspace = vi.fn();
    const open_external = vi.fn();
    start(makeWin({ pywebview: { api: { browser_workspace, open_external } } }));
    expect(cite?.openUrl("https://a.example/")).toBe("app-browser");
    expect(browser_workspace).toHaveBeenCalledWith({ action: "open", url: "https://a.example/" });
    cite?.stop();

    start(makeWin({ pywebview: { api: { open_external } } }));
    expect(cite?.openUrl("https://b.example/")).toBe("system-browser");
    expect(open_external).toHaveBeenCalledWith("https://b.example/");
  });

  it("ignores the pywebview bridge off Windows and opens a tab", () => {
    const browser_workspace = vi.fn();
    const { win } = start(makeWin({ pywebview: { api: { browser_workspace } } }));
    expect(cite?.openUrl("https://a.example/")).toBe("tab");
    expect(browser_workspace).not.toHaveBeenCalled();
    expect(win.open).toHaveBeenCalledWith("https://a.example/", "_blank", "noopener");
  });
});

describe("metre-cite controller: lifecycle", () => {
  it("has no side effects until start()", () => {
    const domWatch = makeDomWatch();
    const { badge } = mountPane();
    cite = createMetreCite({ doc: document, win: makeWin(), domWatch });
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(domWatch.watch).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it("stop() detaches listeners and the observer", () => {
    const { badge } = mountPane();
    const { domWatch } = start();
    cite?.stop();
    expect(domWatch.disconnect).toHaveBeenCalledTimes(1);
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(cite?.card).toBeNull();
    bus.dispatchEvent(new Event("laolao:modechange"));
    expect(frames).toHaveLength(0);
  });

  it("works without a shared observer", () => {
    const { badge } = mountPane();
    cite = createMetreCite({ doc: document, win: makeWin() });
    cite.start();
    cite.paint();
    flush();
    expect(badge.getAttribute("href")).toBe("https://a.example/x");
  });
});

describe("metre-cite controller: reusing a group after its match disappears", () => {
  const first = { role: "assistant", timestamp: 23, __openclaw: { idempotencyKey: "retry" } };
  const sameSend = { ...first };
  const unrelated = { ...first, __openclaw: { idempotencyKey: "other" } };
  const historyWith = (items: unknown[], url = "https://a.example/x") => [
    HISTORY[0],
    { ...HISTORY[1], content: JSON.stringify([{ url, title: "Source" }]) },
    ...items,
  ];

  it("withdraws stale links without moving outside focus and can paint a recovered source", () => {
    const { pane, group, badge, row } = mountPane(historyWith([first, sameSend]));
    badge.removeAttribute("href");
    group.querySelector<HTMLElement>(".chat-bubble")!.dataset.messageId = "msg:assistant:23:1";
    const { win } = start();
    const stale = row.querySelector<HTMLAnchorElement>(".pk-mcite-chip")!;
    const note = document.createElement("span");
    row.append(note);
    const external = document.createElement("button");
    document.body.append(external);
    external.focus();
    badge.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(cite?.card).not.toBeNull();

    pane.state = { chatMessages: historyWith([first, unrelated]) };
    cite?.paint();
    flush();

    expect(badge.hasAttribute("href")).toBe(false);
    expect(badge.getAttribute("aria-label")).toBe("旧标签");
    expect(row.querySelector(".pk-mcite-chip")).toBeNull();
    expect(stale.hasAttribute("href")).toBe(false);
    expect(row.contains(note)).toBe(true);
    expect(cite?.card).toBeNull();
    expect(document.activeElement).toBe(external);
    stale.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(win.open).not.toHaveBeenCalled();
    const untouchedBadge = vi.spyOn(badge, "setAttribute");
    const untouchedRow = vi.spyOn(row, "setAttribute");
    const untouchedClasses = vi.spyOn(row.classList, "remove");
    cite?.paint();
    flush();
    expect(untouchedBadge).not.toHaveBeenCalled();
    expect(untouchedRow).not.toHaveBeenCalled();
    expect(untouchedClasses).not.toHaveBeenCalled();

    pane.state = { chatMessages: historyWith([sameSend], "https://new.example/y") };
    cite?.paint();
    flush();
    expect(badge.getAttribute("href")).toBe("https://new.example/y");
    expect(row.contains(note)).toBe(true);
    const fresh = row.querySelector<HTMLAnchorElement>(".pk-mcite-chip")!;
    expect(fresh.href).toBe("https://new.example/y");
    expect(document.activeElement).toBe(external);
    fresh.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(win.open).toHaveBeenCalledExactlyOnceWith("https://new.example/y", "_blank", "noopener");
  });

  it("does not roll back a host edit when the group becomes unmatched", () => {
    const { pane, badge, row } = mountPane();
    start();
    badge.setAttribute("href", "https://host-edited.example/");
    badge.setAttribute("aria-label", "host-edited badge");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "host-edited row");

    pane.state = { chatMessages: [] };
    cite?.paint();
    flush();

    expect(badge.getAttribute("href")).toBe("https://host-edited.example/");
    expect(badge.getAttribute("aria-label")).toBe("host-edited badge");
    expect(badge.dataset.pkCiteN).toBeUndefined();
    expect(row.querySelector(".pk-mcite-chip")).toBeNull();
    expect(row.getAttribute("role")).toBe("group");
    expect(row.getAttribute("aria-label")).toBe("host-edited row");
  });
  it("leaves a foreign decorated row intact during paint, invalidation, and mode exit", () => {
    const { pane, group, row } = mountPane();
    row.classList.add("pk-mcite-row");
    row.textContent = "";
    row.setAttribute("aria-label", "owned elsewhere");
    start();
    expect(row.childNodes).toHaveLength(0);

    pane.state = { chatMessages: [] };
    cite?.paint();
    flush();
    expect(row.classList.contains("pk-mcite-row")).toBe(true);
    document.documentElement.setAttribute("data-laolao-mode", "classic");
    bus.dispatchEvent(new Event("laolao:modechange"));
    flush();
    expect(row.isConnected).toBe(true);
    expect(row.classList.contains("pk-mcite-row")).toBe(true);
    expect(row.getAttribute("aria-label")).toBe("owned elsewhere");
    expect(group.dataset.pinkieSources).toBe("shared-signature");
  });
});

it("returns an empty withdrawn row to the shared painter on leaving Metre", () => {
  const { pane, group, badge, row } = mountPane();
  badge.remove(); // Source rows do not always have inline references to signal cleanup.
  start();
  expect(row.classList.contains("pk-mcite-row")).toBe(true);
  const other = document.createElement("button");
  document.body.append(other);
  other.focus();

  pane.state = { chatMessages: [] };
  cite?.paint();
  flush();
  expect(row.isConnected).toBe(true);
  expect(row.hasChildNodes()).toBe(false);
  expect(row.classList.contains("pk-mcite-row")).toBe(false);
  expect(group.dataset.pinkieSources).toBe("shared-signature");

  document.documentElement.setAttribute("data-laolao-mode", "classic");
  bus.dispatchEvent(new Event("laolao:modechange"));
  flush();
  expect(row.isConnected).toBe(false);
  expect(group.dataset.pinkieSources).toBeUndefined();
  expect(document.activeElement).toBe(other);
});

it("leaves a foreign successor row and its shared signature intact at mode exit", () => {
  const { pane, group, row } = mountPane();
  start();
  pane.state = { chatMessages: [] };
  cite?.paint();
  flush();

  const successor = document.createElement("div");
  successor.className = "pinkie-sources";
  successor.textContent = "new shared row";
  group.append(successor);
  group.dataset.pinkieSources = "another-owner-signature";
  document.documentElement.setAttribute("data-laolao-mode", "classic");
  bus.dispatchEvent(new Event("laolao:modechange"));
  flush();
  expect(row.isConnected).toBe(false);
  expect(successor.isConnected).toBe(true);
  expect(successor.textContent).toBe("new shared row");
  expect(group.dataset.pinkieSources).toBe("another-owner-signature");
});
