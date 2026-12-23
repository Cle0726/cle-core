// K6 ask-user card placement: the native card must float over the composer like
// the legacy laolao-ask-user.js did. `.laolao-ask` is position: fixed with no
// offsets, so an unplaced card sits below the pane, off screen.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AskUserCardView } from "./ask-user-controller.ts";
import { findAskCardAnchor, placeAskCard, type AskCardViewport } from "./ask-user-position.ts";
import "./components/ask-user-card.ts";

const WIDE: AskCardViewport = { left: 0, top: 0, width: 1440, height: 900 };

function fakeCard(height: number): HTMLElement {
  const card = document.createElement("section");
  Object.defineProperty(card, "scrollHeight", { configurable: true, value: height });
  card.getBoundingClientRect = () => ({ height }) as DOMRect;
  return card;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("placeAskCard", () => {
  it("floats the card 10px above the composer, as wide as it", () => {
    const card = fakeCard(260);
    placeAskCard(card, rect(300, 700, 600, 80), WIDE);
    expect(card.style.left).toBe("300px");
    expect(card.style.width).toBe("600px");
    expect(card.style.top).toBe("430px");
    expect(card.style.bottom).toBe("auto");
    expect(card.dataset.side).toBe("up");
    expect(card.style.visibility).toBe("");
  });

  it("caps the width at 720 and keeps a 12px viewport margin", () => {
    const card = fakeCard(200);
    placeAskCard(card, rect(10, 600, 800, 80), { left: 0, top: 0, width: 820, height: 900 });
    expect(card.style.width).toBe("720px");
    expect(card.style.left).toBe("12px");
  });

  it("flips below the composer when it does not fit above and below has more room", () => {
    const card = fakeCard(300);
    placeAskCard(card, rect(300, 100, 600, 60), WIDE);
    expect(card.dataset.side).toBe("down");
    expect(card.style.top).toBe("170px");
  });

  it("hides the card when there is no composer to anchor to", () => {
    const card = fakeCard(200);
    placeAskCard(card, null, WIDE);
    expect(card.style.visibility).toBe("hidden");
  });
});

describe("findAskCardAnchor", () => {
  it("prefers the composer of the card's own pane", () => {
    // A detached document has no custom-element registry, so <openclaw-chat-pane>
    // stays inert even when the real ChatPane is registered in the same worker
    // (vitest isolate: false).
    const doc = document.implementation.createHTMLDocument("anchor");
    doc.body.innerHTML =
      '<div class="agent-chat__input" id="other"></div>' +
      '<openclaw-chat-pane><div class="agent-chat__input" id="own"></div><i id="card"></i></openclaw-chat-pane>';
    expect(findAskCardAnchor(doc.getElementById("card")!)?.id).toBe("own");
  });
});

describe("laolao-ask-card placement", () => {
  const view: AskUserCardView = {
    record: {
      id: "q1",
      question: "用哪个配色？",
      options: [{ label: "暖粉" }, { label: "冷蓝" }],
    },
    sessionKey: "agent:main:main",
    fromHistory: true,
    metre: false,
  };

  it("places a shown card over the composer and polls only while it is shown", async () => {
    vi.useFakeTimers();
    // Plain div, not <openclaw-chat-pane>: the real ChatPane may already be
    // registered in this worker and would upgrade it. The anchor falls back to
    // ownerDocument; own-pane preference is covered by findAskCardAnchor above.
    const pane = document.createElement("div");
    const composer = document.createElement("div");
    composer.className = "agent-chat__input";
    composer.getBoundingClientRect = () => rect(300, 700, 600, 80);
    const host = document.createElement("laolao-ask-card") as HTMLElement & {
      view: AskUserCardView | null;
      updateComplete: Promise<boolean>;
    };
    pane.append(composer, host);
    document.body.append(pane);

    host.view = view;
    await host.updateComplete;
    const card = host.querySelector<HTMLElement>(".laolao-ask")!;
    expect(card.style.left).toBe("300px");
    expect(card.style.width).toBe("600px");
    expect(card.style.top).toBe("690px");
    expect(card.style.visibility).toBe("");
    expect(vi.getTimerCount()).toBe(1);

    composer.getBoundingClientRect = () => rect(200, 500, 500, 80);
    vi.advanceTimersByTime(400);
    expect(card.style.left).toBe("200px");
    expect(card.style.top).toBe("490px");

    host.view = null;
    await host.updateComplete;
    expect(vi.getTimerCount()).toBe(0);

    host.view = view;
    await host.updateComplete;
    host.remove();
    expect(vi.getTimerCount()).toBe(0);
  });
});
