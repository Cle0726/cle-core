import { describe, expect, it, vi } from "vitest";
import { createMessageActionsRuntime, focusMessageActionEntry } from "./message-actions-runtime.ts";

describe("message actions runtime", () => {
  it("loads variants and feedback, switches a version and refreshes history", async () => {
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.chat.variants") {
        return { ok: true, items: [{ entryId: "a", index: 1, total: 2, siblings: ["a", "b"] }] };
      }
      if (method === "pinkie.feedback.get") {
        return { ok: true, ratings: { reply: "up" } };
      }
      return { ok: true };
    });
    const reload = vi.fn(async () => {});
    const runtime = createMessageActionsRuntime({
      request,
      reload,
      sessionKey: () => "agent:main:x",
      busy: () => false,
      changed: () => {},
    });
    await runtime.refresh();
    expect(runtime.variant("a")?.siblings).toEqual(["a", "b"]);
    expect(runtime.rating("reply")).toBe("up");
    await runtime.act("pinkie.chat.switch", { entryId: "b" });
    expect(request).toHaveBeenCalledWith("pinkie.chat.switch", {
      key: "agent:main:x",
      entryId: "b",
    });
    expect(reload).toHaveBeenCalledWith("agent:main:x");
  });

  it("focuses the acted-on entry only after its own history and metadata reload", async () => {
    let key = "agent:main:x";
    const focus = vi.fn<(key: string, entryId: string, isCurrent: () => boolean) => void>();
    const request = vi.fn(async () => ({ ok: true }));
    const reload = vi.fn(async () => {});
    const runtime = createMessageActionsRuntime({
      request,
      reload,
      focus,
      sessionKey: () => key,
      busy: () => false,
      changed: () => {},
    });
    await runtime.act("pinkie.chat.regenerate", { entryId: "a" });
    expect(focus).toHaveBeenCalledOnce();
    expect(focus.mock.calls[0]?.slice(0, 2)).toEqual(["agent:main:x", "a"]);
    expect(focus.mock.calls[0]?.[2]()).toBe(true);
    key = "agent:main:y";
    expect(focus.mock.calls[0]?.[2]()).toBe(false);
  });

  it("uses its own pane busy predicate, not another pane's global comparison owner", async () => {
    const request = vi.fn(async () => ({ ok: true }));
    const host = globalThis as { Pinkie?: unknown };
    const previous = host.Pinkie;
    let busy = true;
    try {
      host.Pinkie = { sideBySide: { active: () => true } };
      const runtime = createMessageActionsRuntime({
        request,
        reload: async () => {},
        sessionKey: () => "agent:main:x",
        busy: () => busy,
        changed: () => {},
      });
      expect(await runtime.act("pinkie.chat.regenerate", { entryId: "a" })).toBe(false);
      expect(request).not.toHaveBeenCalled();
      busy = false;
      expect(await runtime.act("pinkie.chat.regenerate", { entryId: "a" })).toBe(true);
      expect(request).toHaveBeenCalledWith("pinkie.chat.regenerate", {
        key: "agent:main:x",
        entryId: "a",
      });
    } finally {
      if (previous === undefined) {
        delete host.Pinkie;
      } else {
        host.Pinkie = previous;
      }
    }
  });

  it("prevents writes while busy or in read-only sessions", async () => {
    const request = vi.fn();
    let key = "agent:main:x";
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => key,
      busy: () => true,
      changed: () => {},
    });
    expect(await runtime.act("pinkie.chat.regenerate", { entryId: "a" })).toBe(false);
    key = "agent:main:subagent:x";
    expect(await runtime.act("pinkie.chat.switch", { entryId: "a" })).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("rolls back a failed rating and preserves a newer pending choice", async () => {
    const calls: Array<{ resolve: (value: unknown) => void; reject: (error: Error) => void }> = [];
    const request = vi.fn(
      () =>
        new Promise<unknown>((resolve, reject) => {
          calls.push({ resolve, reject });
        }),
    );
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => "agent:main:x",
      busy: () => false,
      changed: () => {},
    });
    const first = runtime.rate("reply", "up");
    const second = runtime.rate("reply", "down");
    calls[0].reject(new Error("offline"));
    await expect(first).rejects.toThrow("offline");
    expect(runtime.rating("reply")).toBe("down");
    calls[1].resolve({ ok: true });
    await second;
    expect(runtime.rating("reply")).toBe("down");
  });

  it("ignores old metadata after switching sessions", async () => {
    let key = "agent:main:a";
    const calls: Array<(value: unknown) => void> = [];
    const request = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          calls.push(resolve);
        }),
    );
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => key,
      busy: () => false,
      changed: () => {},
    });
    const old = runtime.refresh();
    key = "agent:main:b";
    const next = runtime.refresh();
    calls[2]({ ok: true, items: [] });
    calls[3]({ ok: true, ratings: { reply: "down" } });
    await next;
    calls[0]({ ok: true, items: [] });
    calls[1]({ ok: true, ratings: { reply: "up" } });
    await old;
    expect(runtime.rating("reply")).toBe("down");
  });

  it("rolls back to the confirmed rating if consecutive writes both fail", async () => {
    const pending: Array<(error: Error) => void> = [];
    const request = vi.fn(
      () =>
        new Promise<unknown>((_resolve, reject) => {
          pending.push(reject);
        }),
    );
    const runtime = createMessageActionsRuntime({
      request,
      reload: async () => {},
      sessionKey: () => "agent:main:x",
      busy: () => false,
      changed: () => {},
    });
    const first = runtime.rate("reply", "up");
    const second = runtime.rate("reply", "down");
    pending[0](new Error("offline"));
    await expect(first).rejects.toThrow();
    pending[1](new Error("offline"));
    await expect(second).rejects.toThrow();
    expect(runtime.rating("reply")).toBeUndefined();
  });
});

describe("native message-action scroll", () => {
  it("scrolls only the acted-on pane and entry after paint; stale generations never move it", () => {
    const calls: FrameRequestCallback[] = [];
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => calls.push(callback));
    const root = document.createElement("section");
    root.innerHTML = '<div class="chat-bubble" data-message-id="msg:user:1000:0"></div>';
    const other = root.cloneNode(true) as HTMLElement;
    document.body.append(other, root);
    const user = root.querySelector<HTMLElement>(".chat-bubble")!;
    const otherUser = other.querySelector<HTMLElement>(".chat-bubble")!;
    user.scrollIntoView = vi.fn();
    otherUser.scrollIntoView = vi.fn();
    const state = {
      sessionKey: "agent:main:x",
      chatMessages: [
        {
          role: "user",
          timestamp: 1000,
          content: "synthetic",
          __openclaw: { id: "e" },
        },
      ],
    };
    let current = true;
    try {
      focusMessageActionEntry(
        root,
        () => state,
        state.sessionKey,
        "e",
        () => current,
      );
      expect(user.scrollIntoView).not.toHaveBeenCalled();
      calls.shift()?.(0);
      expect(user.scrollIntoView).not.toHaveBeenCalled();
      calls.shift()?.(0);
      expect(user.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "smooth" });
      expect(otherUser.scrollIntoView).not.toHaveBeenCalled();

      focusMessageActionEntry(
        root,
        () => state,
        state.sessionKey,
        "e",
        () => current,
      );
      current = false;
      while (calls.length) {
        calls.shift()?.(0);
      }
      expect(user.scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      root.remove();
      other.remove();
      raf.mockRestore();
    }
  });
});
