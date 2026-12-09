// Thread-event notices redraw once when their [data-pinkie-compaction] host mounts.
import { html, nothing, render } from "lit";
import { ref } from "lit/directives/ref.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { redrawThreadNoticesOnHostMount } from "./thread-notices-host.ts";

type PinkieWindow = Window & { Pinkie?: Record<string, unknown> };

const flush = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

function hostTemplate(sessionKey: string, show = true) {
  return show
    ? html`<div
        class="pinkie-chat-compaction"
        data-pinkie-compaction=${sessionKey}
        ${ref(redrawThreadNoticesOnHostMount)}
      ></div>`
    : nothing;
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
