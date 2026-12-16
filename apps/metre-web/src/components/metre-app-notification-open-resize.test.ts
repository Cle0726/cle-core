/* @vitest-environment jsdom */
// Private proposal for post-#794 + #796; not yet repository CI or browser evidence.
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../a11y/keyboard-guard.js";
import "./metre-app.js";
import {
  EMPTY_NOTIFICATION_STATE,
  enqueueNotification,
} from "./notifications/notification-store.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const BELL_RECT = {
  390: () => new DOMRect(301.015625, 10.5, 52.125, 27),
  820: () => new DOMRect(640.640625, 10.5, 52.125, 27),
};
type Width = keyof typeof BELL_RECT;

async function mountAt820() {
  vi.stubGlobal("innerWidth", 820);
  vi.stubGlobal("innerHeight", 900);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => Object.assign(new EventTarget(), { matches: true })),
  );
  const host = document.createElement("metre-app");
  const notices = enqueueNotification(EMPTY_NOTIFICATION_STATE, {
    id: "fixture-resize-notice",
    kind: "task_complete",
    threadId: "agent:demo:synthetic",
    title: "合成通知",
    summary: "不含真实工作",
    createdAt: 1,
  });
  host.model = { ...host.model, notifications: notices.items };
  document.body.append(host);
  await host.updateComplete;
  const topbar = host.shadowRoot!.querySelector("metre-topbar")!;
  await topbar.updateComplete;
  const bell = topbar.shadowRoot!.querySelector<HTMLButtonElement>(".notifications-button")!;
  let width: Width = 820;
  const measure = vi
    .spyOn(bell, "getBoundingClientRect")
    .mockImplementation(() => BELL_RECT[width]());
  const tray = () => host.shadowRoot!.querySelector("metre-notification-center");

  function resize(next: Width) {
    width = next;
    vi.stubGlobal("innerWidth", next);
    window.dispatchEvent(new Event("resize"));
  }

  return { host, bell, tray, resize, measure };
}

function holdFrames() {
  const pending = new Map<number, FrameRequestCallback>();
  let key = 0;
  const request = vi.fn((callback: FrameRequestCallback) => {
    pending.set(++key, callback);
    return key;
  });
  const cancel = vi.fn((id: number) => {
    pending.delete(id);
  });
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  return {
    pending,
    request,
    cancel,
    flush() {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) {
        callback(performance.now());
      }
    },
  };
}

describe("open native notification tray responds to live viewport resizing", () => {
  it("coalesces resize, reanchors both ways, preserves the same mounted tray and focused action", async () => {
    const { host, bell, tray, resize, measure } = await mountAt820();
    bell.focus();
    bell.click();
    await host.updateComplete;
    const original = tray()!;
    await original.updateComplete;
    const control = original.shadowRoot!.querySelector<HTMLButtonElement>(".toolbar button")!;
    control.focus();
    expect(deepActiveElement()).toBe(control);
    expect(original.style.right).toBe("127px");

    const frames = holdFrames();
    const before = measure.mock.calls.length;
    resize(390);
    resize(390);
    expect(measure.mock.calls.length).toBe(before);
    expect(frames.pending.size).toBe(1);
    frames.flush();
    await host.updateComplete;
    expect(measure.mock.calls.length).toBe(before + 1);
    expect(tray()).toBe(original);
    expect(original.style.right).toBe("16px");
    expect(original.style.top).toBe("44px");
    expect(deepActiveElement()).toBe(control);
    expect(host.model.notifications).toHaveLength(1);

    resize(820);
    frames.flush();
    await host.updateComplete;
    expect(measure.mock.calls.length).toBe(before + 2);
    expect(tray()).toBe(original);
    expect(original.style.right).toBe("127px");
    expect(deepActiveElement()).toBe(control);
  });

  it("does not schedule layout reads while closed and cancels pending work on detach", async () => {
    const { host, bell, tray, resize, measure } = await mountAt820();
    const frames = holdFrames();
    resize(390);
    expect(frames.request).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();

    bell.click();
    await host.updateComplete;
    expect(tray()?.style.right).toBe("16px");
    const onOpen = measure.mock.calls.length;
    resize(820);
    const [queued] = [...frames.pending];
    assert.isDefined(queued, "resize must queue a frame before detach");
    host.remove();
    expect(frames.cancel).toHaveBeenCalledWith(queued[0]);
    expect(frames.pending.size).toBe(0);
    expect(measure.mock.calls.length).toBe(onOpen);

    // Even a callback already copied by the browser cannot read a detached view.
    queued[1](performance.now());
    expect(measure.mock.calls.length).toBe(onOpen);
    frames.request.mockClear();
    resize(390);
    expect(frames.request).not.toHaveBeenCalled();
  });
});
