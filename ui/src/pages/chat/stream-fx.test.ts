import { afterEach, describe, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../../lib/dom-watch/dom-watch-boot.ts";
import {
  STREAM_CURSOR_CLASS,
  STREAMING_ATTR,
  canAttachCursor,
  classChangeAction,
  cursorShouldPulse,
  isStreamingBubble,
  installStreamFx,
  shouldMoveCursor,
  shouldRescanChildList,
} from "./stream-fx.ts";

describe("K6-19c stream-fx pure predicates", () => {
  it("keeps the injection's class and attribute names", () => {
    expect(STREAM_CURSOR_CLASS).toBe("pinkie-stream-cursor");
    expect(STREAMING_ATTR).toBe("data-pinkie-streaming");
  });

  it("only treats a .chat-bubble.streaming as a valid host", () => {
    expect(isStreamingBubble({ hasChatBubbleClass: true, hasStreamingClass: true })).toBe(true);
    expect(isStreamingBubble({ hasChatBubbleClass: true, hasStreamingClass: false })).toBe(false);
    expect(isStreamingBubble({ hasChatBubbleClass: false, hasStreamingClass: true })).toBe(false);
  });

  it("refuses to attach to a detached bubble", () => {
    expect(
      canAttachCursor({ isConnected: true, hasChatBubbleClass: true, hasStreamingClass: true }),
    ).toBe(true);
    expect(
      canAttachCursor({ isConnected: false, hasChatBubbleClass: true, hasStreamingClass: true }),
    ).toBe(false);
    expect(
      canAttachCursor({ isConnected: true, hasChatBubbleClass: true, hasStreamingClass: false }),
    ).toBe(false);
  });

  it("rescans on removals and element additions, but not text-only additions", () => {
    expect(shouldRescanChildList(1, 0)).toBe(true);
    expect(shouldRescanChildList(0, 1)).toBe(true);
    expect(shouldRescanChildList(1, 2)).toBe(true);
    expect(shouldRescanChildList(0, 0)).toBe(false);
  });

  it("attaches when .streaming is added and detaches when it is dropped", () => {
    expect(
      classChangeAction({ isChatBubble: true, hasStreamingClass: true, hasStreamingMarker: false }),
    ).toBe("attach");
    expect(
      classChangeAction({ isChatBubble: true, hasStreamingClass: true, hasStreamingMarker: true }),
    ).toBe("attach");
    expect(
      classChangeAction({ isChatBubble: true, hasStreamingClass: false, hasStreamingMarker: true }),
    ).toBe("detach");
    expect(
      classChangeAction({
        isChatBubble: true,
        hasStreamingClass: false,
        hasStreamingMarker: false,
      }),
    ).toBe("none");
    expect(
      classChangeAction({ isChatBubble: false, hasStreamingClass: true, hasStreamingMarker: true }),
    ).toBe("none");
  });

  it("only moves an existing connected cursor that is not already last", () => {
    expect(
      shouldMoveCursor({ hasExistingCursor: true, cursorConnected: true, isLastChild: false }),
    ).toBe(true);
    expect(
      shouldMoveCursor({ hasExistingCursor: true, cursorConnected: true, isLastChild: true }),
    ).toBe(false);
    expect(
      shouldMoveCursor({ hasExistingCursor: true, cursorConnected: false, isLastChild: false }),
    ).toBe(false);
    expect(
      shouldMoveCursor({ hasExistingCursor: false, cursorConnected: false, isLastChild: false }),
    ).toBe(false);
  });

  it("keeps the cursor visible but static under reduced motion", () => {
    expect(cursorShouldPulse(false)).toBe(true);
    expect(cursorShouldPulse(true)).toBe(false);
  });
});

describe("stream-fx native boot fallback ownership", () => {
  const steps = import.meta.glob("../../boot/135-stream-fx.ts", { eager: true });
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
    document.head
      .querySelectorAll('script[src*="laolao-stream-fx.js"]')
      .forEach((script) => script.remove());
  });

  it("registers a live boot without relying on the legacy injection", () => {
    const step = steps["../../boot/135-stream-fx.ts"] as { install?: unknown } | undefined;
    expect(typeof step?.install).toBe("function");
  });

  it("decorates only fallback bubbles, coalesces cursor movement and disconnects detached/finished ones", async () => {
    document.body.innerHTML =
      '<div class="chat-thread-inner"><div id="fallback" class="chat-bubble streaming"><span>text</span></div><div id="native" class="chat-bubble streaming" data-pinkie-streaming="true"><span class="pinkie-stream-cursor" data-cle-cursor aria-hidden="true"></span></div></div>';
    const createObserver = vi.fn(DOM_WATCH_API.createObserver);
    dispose = installStreamFx({ document, Pinkie: { domWatch: { createObserver } } });
    const fallback = document.querySelector<HTMLElement>("#fallback")!;
    const native = document.querySelector<HTMLElement>("#native")!;
    const nativeCursor = native.lastElementChild;
    await vi.waitFor(() => expect(fallback.querySelector(".pinkie-stream-cursor")).not.toBeNull());
    expect(createObserver).toHaveBeenCalledTimes(2); // one root and one fallback; no native observer
    expect(fallback.getAttribute("data-pinkie-streaming")).toBe("true");
    expect(native.querySelectorAll(".pinkie-stream-cursor")).toHaveLength(1);
    expect(native.lastElementChild).toBe(nativeCursor);
    const cursor = fallback.querySelector(".pinkie-stream-cursor")!;
    const append = vi.spyOn(fallback, "appendChild");
    fallback.append(document.createTextNode("more"));
    fallback.append(document.createTextNode(" text"));
    await vi.waitFor(() => expect(fallback.lastChild).toBe(cursor));
    expect(append).toHaveBeenCalledTimes(1);
    const observer = createObserver.mock.results[1]!.value;
    const disconnect = vi.spyOn(observer, "disconnect");
    fallback.classList.remove("streaming");
    await vi.waitFor(() => expect(fallback.querySelector(".pinkie-stream-cursor")).toBeNull());
    expect(fallback.hasAttribute("data-pinkie-streaming")).toBe(false);
    expect(disconnect).toHaveBeenCalledOnce();
    fallback.classList.add("streaming");
    await vi.waitFor(() => expect(fallback.querySelector(".pinkie-stream-cursor")).not.toBeNull());
    const nextObserver = createObserver.mock.results[2]!.value;
    const nextDisconnect = vi.spyOn(nextObserver, "disconnect");
    fallback.remove();
    await vi.waitFor(() => expect(nextDisconnect).toHaveBeenCalledOnce());
    expect(fallback.querySelector(".pinkie-stream-cursor")).toBeNull();
    expect(native.lastElementChild).toBe(nativeCursor);
  });

  it("hands over a fallback to a later native cursor without removing the native marker", async () => {
    document.body.innerHTML =
      '<div class="chat-thread"><div class="chat-bubble streaming"></div></div>';
    const bubble = document.querySelector<HTMLElement>(".chat-bubble")!;
    dispose = installStreamFx({ document, Pinkie: { domWatch: DOM_WATCH_API } });
    await vi.waitFor(() =>
      expect(bubble.querySelectorAll(".pinkie-stream-cursor")).toHaveLength(1),
    );
    const canonical = document.createElement("span");
    canonical.className = "pinkie-stream-cursor";
    canonical.setAttribute("data-cle-cursor", "");
    bubble.append(canonical);
    await vi.waitFor(() =>
      expect(bubble.querySelectorAll(".pinkie-stream-cursor")).toHaveLength(1),
    );
    expect(bubble.lastChild).toBe(canonical);
    expect(bubble.getAttribute("data-pinkie-streaming")).toBe("true");
    dispose?.();
    expect(bubble.lastChild).toBe(canonical);
  });

  it("removes only its own cursor when a foreign renderer appends a second cursor", async () => {
    document.body.innerHTML =
      '<div class="chat-thread"><div class="chat-bubble streaming"></div></div>';
    const bubble = document.querySelector<HTMLElement>(".chat-bubble")!;
    dispose = installStreamFx({ document, Pinkie: { domWatch: DOM_WATCH_API } });
    await vi.waitFor(() =>
      expect(bubble.querySelectorAll(".pinkie-stream-cursor")).toHaveLength(1),
    );
    const foreign = document.createElement("span");
    foreign.className = "pinkie-stream-cursor";
    bubble.append(foreign);
    await vi.waitFor(() =>
      expect(bubble.querySelectorAll(".pinkie-stream-cursor")).toHaveLength(1),
    );
    expect(bubble.lastChild).toBe(foreign);
    expect(bubble.getAttribute("data-pinkie-streaming")).toBe("true");
  });

  it("yields to an executable Product script, not an inert marker", async () => {
    document.body.innerHTML =
      '<script src="/laolao-stream-fx.js"></script><div class="chat-thread"><div class="chat-bubble streaming"></div></div>';
    expect(installStreamFx({ document, Pinkie: { domWatch: DOM_WATCH_API } })).toBeUndefined();
    const script = document.querySelector("script")!;
    script.type = "application/x-pinkie-legacy";
    document.head.append(script);
    dispose = installStreamFx({ document, Pinkie: { domWatch: DOM_WATCH_API } });
    await vi.waitFor(() => expect(document.querySelector(".pinkie-stream-cursor")).not.toBeNull());
    script.type = "text/javascript";
    await vi.waitFor(() => expect(document.querySelector(".pinkie-stream-cursor")).toBeNull());
    script.remove();
  });
});
