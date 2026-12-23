import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { createNativeQueueSteer } from "../../pages/chat/queue-steer-native.ts";
import { createMetreQueue, type MetreQueuePaneLike } from "./metre-queue.ts";

it.each(["native", "legacy"] as const)(
  "real Metre row click delegates once to the %s queue owner",
  async (owner) => {
    const root = document.documentElement;
    const previousMode = root.getAttribute("data-laolao-mode");
    const key = "__laolaoQueueSteer";
    const previous = Reflect.get(window, key);
    const hadPrevious = Reflect.has(window, key);
    const pane = document.createElement("openclaw-chat-pane") as unknown as MetreQueuePaneLike;
    const host = document.createElement("div");
    host.className = "chat-queue";
    const composer = document.createElement("div");
    composer.className = "agent-chat__composer-combobox";
    composer.append(document.createElement("textarea"));
    pane.append(host, composer);
    pane.active = true;
    const sessionKey = "agent:metre:synthetic";
    const calls: Array<{ method: string; sessionKey: string; id: string }> = [];
    let finish!: (value: { status: string; runId: string }) => void;
    const receipt = new Promise<{ status: string; runId: string }>((resolve) => {
      finish = resolve;
    });
    const steer = vi.fn((id: string) => {
      calls.push({ method: "steerQueuedChatMessage", sessionKey, id });
      return receipt;
    });
    const legacy = vi.fn((target: MetreQueuePaneLike, id: string, _options: unknown) => {
      calls.push({ method: "legacy.steerQueued", sessionKey: target.state!.sessionKey!, id });
      return receipt;
    });
    const abort = vi.fn();
    const retry = vi.fn();
    pane.state = {
      sessionKey,
      chatQueue: [{ id: "q1", sessionKey, text: "合成排队正文" }],
    };
    Object.assign(pane.state, {
      connected: true,
      chatRunId: "synthetic-run",
      steerQueuedChatMessage: steer,
      handleAbortChat: abort,
      retryQueuedChatMessage: retry,
    });
    let native: ReturnType<typeof createNativeQueueSteer> | undefined;
    const queue = createMetreQueue();
    try {
      root.setAttribute("data-laolao-mode", "metre");
      Reflect.deleteProperty(window, key);
      if (owner === "legacy") {
        Reflect.set(window, key, { steerQueued: legacy });
      }
      document.body.append(pane);
      native = createNativeQueueSteer(pane);
      queue.attach();
      queue.render();
      await page.getByRole("button", { name: "展开", exact: true }).click();
      const action = page.getByRole("button", { name: "现在插话发出去", exact: true });
      await action.click();
      await action.click();
      expect(calls).toEqual([
        {
          method: owner === "native" ? "steerQueuedChatMessage" : "legacy.steerQueued",
          sessionKey,
          id: "q1",
        },
      ]);
      expect(abort).not.toHaveBeenCalled();
      expect(retry).not.toHaveBeenCalled();
      if (owner === "legacy") {
        expect(legacy).toHaveBeenCalledWith(pane, "q1", { automatic: false });
        expect(steer).not.toHaveBeenCalled();
      } else {
        expect(legacy).not.toHaveBeenCalled();
        expect(Reflect.has(window, key)).toBe(false);
      }
      finish({ status: "accepted", runId: "synthetic-run" });
      if (owner === "native") {
        await vi.waitFor(() => expect(pane.state?.chatQueue?.[0].kind).toBe("steered"));
      }
      expect(calls).toHaveLength(1);
      expect(pane.state?.chatQueue).toHaveLength(1);
    } finally {
      finish({ status: "accepted", runId: "synthetic-run" });
      native?.dispose();
      queue.dispose();
      pane.remove();
      if (hadPrevious) {
        Reflect.set(window, key, previous);
      } else {
        Reflect.deleteProperty(window, key);
      }
      if (previousMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", previousMode);
      }
    }
  },
);
