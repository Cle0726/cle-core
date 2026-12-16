// Thread-event notices redraw once when their [data-pinkie-compaction] host mounts.
import { nothing, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installThreadEvents } from "../../lib/thread-events/thread-events-boot.ts";
import { redrawThreadNoticesOnHostMount, renderThreadNoticesHost } from "./thread-notices-host.ts";

type PinkieWindow = Window & { Pinkie?: Record<string, unknown> };

const flush = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

function hostTemplate(sessionKey: string, show = true) {
  return show ? renderThreadNoticesHost(sessionKey) : nothing;
}

describe("redrawThreadNoticesOnHostMount", () => {
  let container: HTMLElement;
  let renderChatNotices: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    renderChatNotices = vi.fn();
    (window as PinkieWindow).Pinkie = { threadEvents: { renderChatNotices } };
  });

  afterEach(() => {
    render(nothing, container);
    container.remove();
    delete (window as PinkieWindow).Pinkie;
  });

  it("asks for one render once the host is in the document", async () => {
    render(hostTemplate("s1"), container);
    expect(renderChatNotices).not.toHaveBeenCalled();
    await flush();
    expect(renderChatNotices).toHaveBeenCalledTimes(1);
    expect(renderChatNotices).toHaveBeenCalledWith("s1");
  });

  it("does not redraw on re-renders that keep the same host", async () => {
    render(hostTemplate("s1"), container);
    await flush();
    render(hostTemplate("s1"), container);
    render(hostTemplate("s1"), container);
    await flush();
    expect(renderChatNotices).toHaveBeenCalledTimes(1);
  });

  it("redraws again when the host is unmounted and mounted anew", async () => {
    render(hostTemplate("s1"), container);
    await flush();
    render(hostTemplate("s1", false), container);
    render(hostTemplate("s2"), container);
    await flush();
    expect(renderChatNotices).toHaveBeenCalledTimes(2);
    expect(renderChatNotices).toHaveBeenLastCalledWith("s2");
  });

  it("replaces the previous session's notice when the same pane switches without a replay", async () => {
    const win = window as PinkieWindow;
    const previousUrl = window.location.href;
    delete win.Pinkie;
    window.history.replaceState(null, "", "/?session=s1");
    const bridge = installThreadEvents(window)!;
    try {
      render(hostTemplate("s1"), container);
      await flush();
      const emit = (threadId: string, reason: string) =>
        window.dispatchEvent(
          new CustomEvent("pinkie:gateway-event", {
            detail: {
              event: "thread.event",
              payload: { threadId, sequence: 1, kind: "session_replaced", payload: { reason } },
            },
          }),
        );
      emit("s1", "compaction");
      emit("s2", "new_session");
      expect(
        container.querySelector(".pk-thread-notice")?.getAttribute("data-replace-reason"),
      ).toBe("compaction");

      // Selection precedes Lit's route update, and no later gateway event can repair the slot.
      window.history.replaceState(null, "", "/?session=s2");
      window.dispatchEvent(new Event("pinkie:session-selected"));
      render(hostTemplate("s2"), container);
      await flush();
      const host = container.querySelector('[data-pinkie-compaction="s2"]')!;
      expect(host.querySelector(".pk-thread-notices")?.getAttribute("data-thread-id")).toBe("s2");
      expect(host.querySelector(".pk-thread-notice")?.getAttribute("data-replace-reason")).toBe(
        "new_session",
      );
    } finally {
      bridge.dispose();
      window.history.replaceState(null, "", previousUrl);
    }
  });

  it("calls the renderer with Pinkie.threadEvents as this", async () => {
    const threadEvents = { renderChatNotices };
    (window as PinkieWindow).Pinkie = { threadEvents };
    render(hostTemplate("s1"), container);
    await flush();
    expect(renderChatNotices.mock.contexts[0]).toBe(threadEvents);
  });

  it("is a no-op without Pinkie.threadEvents", async () => {
    delete (window as PinkieWindow).Pinkie;
    render(hostTemplate("s1"), container);
    await expect(flush()).resolves.toBeUndefined();
    (window as PinkieWindow).Pinkie = { threadEvents: {} };
    render(hostTemplate("s1", false), container);
    render(hostTemplate("s1"), container);
    await flush();
    expect(renderChatNotices).not.toHaveBeenCalled();
  });

  it("skips hosts without a session key or already detached", async () => {
    render(hostTemplate("  "), container);
    await flush();
    const detached = document.createElement("div");
    detached.dataset.pinkieCompaction = "s1";
    redrawThreadNoticesOnHostMount(detached);
    redrawThreadNoticesOnHostMount(undefined);
    await flush();
    expect(renderChatNotices).not.toHaveBeenCalled();
  });

  it("swallows a throwing renderer", async () => {
    renderChatNotices.mockImplementation(() => {
      throw new Error("boom");
    });
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      render(hostTemplate("s1"), container);
      await flush();
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(renderChatNotices).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([]);
  });
});
