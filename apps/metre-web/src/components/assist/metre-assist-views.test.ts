/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-quote-reply-pill.ts";
import "./metre-scroll-anchor-view.ts";
import "./metre-side-ask-card.ts";
import "./metre-slash-menu-view.ts";
import type { MetreQuoteReplyPill } from "./metre-quote-reply-pill.ts";
import type { MetreScrollAnchorView } from "./metre-scroll-anchor-view.ts";
import type { MetreSideAskCard } from "./metre-side-ask-card.ts";
import type { MetreSlashMenuView } from "./metre-slash-menu-view.ts";
import type { QuoteReplyState } from "./quote-reply-store.ts";
import type { SideAskState } from "./side-ask-store.ts";
import type { SlashCommand, SlashMenuState } from "./slash-menu-state.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

async function mountPill(state: QuoteReplyState): Promise<{ container: HTMLDivElement; el: MetreQuoteReplyPill }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-quote-reply-pill .state=${state}></metre-quote-reply-pill>`, container);
  const el = container.querySelector("metre-quote-reply-pill") as MetreQuoteReplyPill;
  await el.updateComplete;
  return { container, el };
}

describe("metre-quote-reply-pill", () => {
  it("renders nothing when there is no quoted message", async () => {
    const { el } = await mountPill(null);
    expect(el.shadowRoot!.querySelector(".pill")).toBeNull();
  });

  it("renders the author label and excerpt when quoting a message", async () => {
    const { el } = await mountPill({ messageId: "m1", excerpt: "你好世界", authorLabel: "小明" });
    const pill = el.shadowRoot!.querySelector(".pill") as HTMLElement;
    expect(pill).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".author")!.textContent).toBe("小明");
    expect(el.shadowRoot!.querySelector(".excerpt")!.textContent).toBe("你好世界");
  });

  it("omits the author element entirely when no author label is given", async () => {
    const { el } = await mountPill({ messageId: "m2", excerpt: "无作者引用" });
    expect(el.shadowRoot!.querySelector(".author")).toBeNull();
    expect(el.shadowRoot!.querySelector(".excerpt")!.textContent).toBe("无作者引用");
  });

  it("renders a script-shaped excerpt as plain escaped text, never as markup", async () => {
    const malicious = '<script>window.pwnedMarker = true;</script>';
    const { el } = await mountPill({ messageId: "m3", excerpt: malicious });
    const excerpt = el.shadowRoot!.querySelector(".excerpt") as HTMLElement;
    expect(excerpt.textContent).toBe(malicious);
    expect(excerpt.querySelector("script")).toBeNull();
    expect((globalThis as Record<string, unknown>).pwnedMarker).toBeUndefined();
  });

  it("dispatches quote-dismiss on dismiss click, bubbling and composed", async () => {
    const { container, el } = await mountPill({ messageId: "m4", excerpt: "待取消" });
    const handler = vi.fn();
    container.addEventListener("quote-dismiss", handler);
    const dismiss = el.shadowRoot!.querySelector(".dismiss") as HTMLButtonElement;
    expect(dismiss.getAttribute("aria-label")).toBe("取消引用");
    dismiss.click();
    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

function setScrollGeometry(
  el: HTMLElement,
  geometry: { scrollTop: number; scrollHeight: number; clientHeight: number },
): void {
  Object.defineProperty(el, "scrollTop", { value: geometry.scrollTop, writable: true, configurable: true });
  Object.defineProperty(el, "scrollHeight", { value: geometry.scrollHeight, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: geometry.clientHeight, configurable: true });
}

async function mountScrollAnchor(): Promise<{
  container: HTMLDivElement;
  el: MetreScrollAnchorView;
  scrollEl: HTMLDivElement;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-scroll-anchor-view><div>内容</div></metre-scroll-anchor-view>`, container);
  const el = container.querySelector("metre-scroll-anchor-view") as MetreScrollAnchorView;
  await el.updateComplete;
  const scrollEl = el.shadowRoot!.querySelector(".scroll") as HTMLDivElement;
  return { container, el, scrollEl };
}

describe("metre-scroll-anchor-view", () => {
  it("starts stuck to the bottom with no back-to-bottom button rendered", async () => {
    const { el } = await mountScrollAnchor();
    expect(el.stickDecision).toBe("stick");
    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
  });

  it("stays stuck and hides the button when a scroll event lands near the bottom", async () => {
    const { el, scrollEl } = await mountScrollAnchor();
    setScrollGeometry(scrollEl, { scrollTop: 460, scrollHeight: 1000, clientHeight: 500 });
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    expect(el.stickDecision).toBe("stick");
    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
  });

  it("locks and shows the back-to-bottom button when scrolled away from the bottom", async () => {
    const { el, scrollEl } = await mountScrollAnchor();
    setScrollGeometry(scrollEl, { scrollTop: 100, scrollHeight: 1000, clientHeight: 500 });
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    expect(el.stickDecision).toBe("lock");
    const button = el.shadowRoot!.querySelector(".back-to-bottom") as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.textContent).toContain("回到底部");
  });

  it("clicking back-to-bottom scrolls to the bottom and re-engages stick", async () => {
    const { el, scrollEl } = await mountScrollAnchor();
    setScrollGeometry(scrollEl, { scrollTop: 100, scrollHeight: 1000, clientHeight: 500 });
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;

    const button = el.shadowRoot!.querySelector(".back-to-bottom") as HTMLButtonElement;
    button.click();
    await el.updateComplete;

    expect(scrollEl.scrollTop).toBe(1000);
    expect(el.stickDecision).toBe("stick");
    expect(el.shadowRoot!.querySelector(".back-to-bottom")).toBeNull();
  });

  it("followIfStuck scrolls to the bottom only while still stuck", async () => {
    const { el, scrollEl } = await mountScrollAnchor();
    setScrollGeometry(scrollEl, { scrollTop: 0, scrollHeight: 2000, clientHeight: 500 });

    el.followIfStuck();
    expect(scrollEl.scrollTop).toBe(2000);

    setScrollGeometry(scrollEl, { scrollTop: 100, scrollHeight: 2000, clientHeight: 500 });
    scrollEl.dispatchEvent(new Event("scroll"));
    await el.updateComplete;
    expect(el.stickDecision).toBe("lock");

    Object.defineProperty(scrollEl, "scrollHeight", { value: 3000, configurable: true });
    el.followIfStuck();
    expect(scrollEl.scrollTop).toBe(100);
  });

  it("compensateHistoryPrepend shifts scrollTop by the anchor's offsetTop delta", async () => {
    const { el, scrollEl } = await mountScrollAnchor();
    setScrollGeometry(scrollEl, { scrollTop: 200, scrollHeight: 3000, clientHeight: 500 });
    const anchorEl = document.createElement("div");
    Object.defineProperty(anchorEl, "offsetTop", { value: 500, configurable: true });

    el.compensateHistoryPrepend(100, anchorEl);

    expect(scrollEl.scrollTop).toBe(600);
  });

  it("compensateBlockRerender shifts scrollTop by the block's offsetTop delta", async () => {
    const { el, scrollEl } = await mountScrollAnchor();
    setScrollGeometry(scrollEl, { scrollTop: 300, scrollHeight: 3000, clientHeight: 500 });
    const blockEl = document.createElement("div");
    Object.defineProperty(blockEl, "offsetTop", { value: 240, configurable: true });

    el.compensateBlockRerender(250, blockEl);

    expect(scrollEl.scrollTop).toBe(290);
  });
});

async function mountSideAsk(state: SideAskState): Promise<{ container: HTMLDivElement; el: MetreSideAskCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-side-ask-card .state=${state}></metre-side-ask-card>`, container);
  const el = container.querySelector("metre-side-ask-card") as MetreSideAskCard;
  await el.updateComplete;
  return { container, el };
}

describe("metre-side-ask-card", () => {
  it("renders nothing while idle", async () => {
    const { el } = await mountSideAsk({ status: "idle" });
    expect(el.shadowRoot!.querySelector(".card")).toBeNull();
  });

  it("shows the question and a pending indicator while pending", async () => {
    const { el } = await mountSideAsk({ status: "pending", question: "今天天气如何？" });
    expect(el.shadowRoot!.querySelector(".question")!.textContent).toBe("今天天气如何？");
    expect(el.shadowRoot!.querySelector(".pending")!.textContent).toBe("思考中…");
    expect(el.shadowRoot!.querySelector(".answer")).toBeNull();
    expect(el.shadowRoot!.querySelector(".error")).toBeNull();
  });

  it("shows the answer text when answered, escaping any markup in it", async () => {
    const malicious = '<img src=x onerror="window.pwnedMarker2 = true">';
    const { el } = await mountSideAsk({ status: "answered", question: "q", answer: malicious });
    const answer = el.shadowRoot!.querySelector(".answer") as HTMLElement;
    expect(answer.textContent).toBe(malicious);
    expect(answer.querySelector("img")).toBeNull();
    expect((globalThis as Record<string, unknown>).pwnedMarker2).toBeUndefined();
  });

  it("shows the error message when failed", async () => {
    const { el } = await mountSideAsk({ status: "failed", question: "q", errorMessage: "网络错误" });
    expect(el.shadowRoot!.querySelector(".error")!.textContent).toBe("网络错误");
    expect(el.shadowRoot!.querySelector(".answer")).toBeNull();
  });

  it("dispatches side-ask-dismiss on dismiss click for an answered card", async () => {
    const { container, el } = await mountSideAsk({ status: "answered", question: "q", answer: "a" });
    const handler = vi.fn();
    container.addEventListener("side-ask-dismiss", handler);
    const dismiss = el.shadowRoot!.querySelector(".dismiss") as HTMLButtonElement;
    expect(dismiss.getAttribute("aria-label")).toBe("关闭旁问结果");
    dismiss.click();
    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });

  it("renders no dismiss button while idle (nothing to dismiss)", async () => {
    const { el } = await mountSideAsk({ status: "idle" });
    expect(el.shadowRoot!.querySelector(".dismiss")).toBeNull();
  });
});

const COMMANDS: readonly SlashCommand[] = [
  { id: "summarize", label: "总结", hint: "总结当前会话" },
  { id: "translate", label: "翻译" },
];

function openState(overrides: Partial<SlashMenuState> = {}): SlashMenuState {
  return { isOpen: true, query: "", highlightedIndex: 0, ...overrides };
}

async function mountSlashMenu(
  state: SlashMenuState,
  commands: readonly SlashCommand[] = COMMANDS,
): Promise<{ container: HTMLDivElement; el: MetreSlashMenuView }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-slash-menu-view .state=${state} .commands=${commands}></metre-slash-menu-view>`,
    container,
  );
  const el = container.querySelector("metre-slash-menu-view") as MetreSlashMenuView;
  await el.updateComplete;
  return { container, el };
}

describe("metre-slash-menu-view", () => {
  it("renders nothing while closed", async () => {
    const { el } = await mountSlashMenu({ isOpen: false, query: "", highlightedIndex: 0 });
    expect(el.shadowRoot!.querySelector(".menu")).toBeNull();
  });

  it("lists every command with an empty query, highlighting the resolved index", async () => {
    const { el } = await mountSlashMenu(openState());
    const rows = el.shadowRoot!.querySelectorAll(".row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.classList.contains("highlighted")).toBe(true);
    expect(rows[0]!.querySelector(".label")!.textContent).toBe("总结");
    expect(rows[0]!.querySelector(".hint")!.textContent).toBe("总结当前会话");
    expect(rows[1]!.classList.contains("highlighted")).toBe(false);
  });

  it("omits the hint element for a command without one", async () => {
    const { el } = await mountSlashMenu(openState());
    const rows = el.shadowRoot!.querySelectorAll(".row");
    expect(rows[1]!.querySelector(".hint")).toBeNull();
  });

  it("shows the empty-match message when the query filters out every command", async () => {
    const { el } = await mountSlashMenu(openState({ query: "zzz-no-match" }));
    expect(el.shadowRoot!.querySelector(".menu")!.textContent).toContain("无匹配命令");
    expect(el.shadowRoot!.querySelectorAll(".row")).toHaveLength(0);
  });

  it("filters to matching commands only, by label or hint token", async () => {
    const { el } = await mountSlashMenu(openState({ query: "翻译" }));
    const rows = el.shadowRoot!.querySelectorAll(".row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector(".label")!.textContent).toBe("翻译");
  });

  it("dispatches slash-select with the clicked command, bubbling and composed", async () => {
    const { container, el } = await mountSlashMenu(openState());
    const handler = vi.fn();
    container.addEventListener("slash-select", handler);
    const rows = el.shadowRoot!.querySelectorAll(".row");
    (rows[1] as HTMLElement).click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent<{ command: SlashCommand }>;
    expect(event.detail.command.id).toBe("translate");
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});

it.each(["quote-dismiss", "side-ask-dismiss"])("owns Escape on the %s control", async (name) => {
  const { container, el } = name === "quote-dismiss"
    ? await mountPill({ messageId: "m", excerpt: "hello" })
    : await mountSideAsk({ status: "answered", question: "q", answer: "a" });
  const button = el.shadowRoot!.querySelector<HTMLButtonElement>(".dismiss")!;
  const dismiss = vi.fn();
  container.addEventListener(name, dismiss);
  button.focus();
  const press = (init: KeyboardEventInit = {}, handled = false) => {
    const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true, ...init });
    if (handled) {
      key.preventDefault();
    }
    button.dispatchEvent(key);
    return key;
  };
  expect(press({ isComposing: true }).defaultPrevented).toBe(false);
  expect(press({ keyCode: 229 }).defaultPrevented).toBe(false);
  press({}, true);
  expect(dismiss).not.toHaveBeenCalled();
  const outer = vi.fn();
  container.addEventListener("keydown", outer);
  expect(press().defaultPrevented).toBe(true);
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(outer).not.toHaveBeenCalled();
});
