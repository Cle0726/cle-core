/* @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatSessionReplaced,
  installThreadEvents,
  type ThreadEventsBridge,
} from "./thread-events-boot.ts";

type AnyRecord = Record<string, unknown>;
const w = window as unknown as AnyRecord;
const SIDEBAR = "__laolaoSidebar";
const RUN_STATUS = "__pinkieRunStatus";

function replaced(sequence: number, reason: string, threadId = "s1") {
  return {
    id: `ev-${sequence}`,
    sequence,
    threadId,
    kind: "session_replaced",
    at: 1_700_000_000_000 + sequence,
    payload: { reason, previousSessionKey: "old", newSessionKey: "new" },
  };
}

const flush = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

let bridge: ThreadEventsBridge | null = null;

beforeEach(() => {
  window.history.replaceState(null, "", "/?session=s1");
  document.body.innerHTML =
    '<div class="chat-thread"><div data-pinkie-compaction="s1"></div></div>';
});

afterEach(() => {
  bridge?.dispose();
  bridge = null;
  delete w.Pinkie;
  delete w[SIDEBAR];
  delete w[RUN_STATUS];
  document.body.innerHTML = "";
  // The UI suite runs with isolate: false; leaving ?session= behind changes
  // sessionNow() for later files (metre-library compares it to the bench key).
  window.history.replaceState(null, "", "/");
});

describe("formatSessionReplaced (legacy shape)", () => {
  it("maps the three known reasons and keeps the session keys", () => {
    expect(
      formatSessionReplaced({ reason: "compaction", previousSessionKey: "a", newSessionKey: "b" }),
    ).toEqual({
      reason: "compaction",
      label: "压缩换记录",
      text: "上下文已压缩，已切换到新记录",
      previousSessionKey: "a",
      newSessionKey: "b",
    });
    expect(formatSessionReplaced({ reason: "midnight_rollover" })?.label).toBe("跨天换记录");
    expect(formatSessionReplaced({ reason: "new_session" })?.label).toBe("新会话记录");
  });

  it("returns null for unknown reasons or bad payloads, as the injection did", () => {
    expect(formatSessionReplaced({ reason: "weird" })).toBeNull();
    expect(formatSessionReplaced(null)).toBeNull();
    expect(formatSessionReplaced("compaction")).toBeNull();
  });
});

describe("installThreadEvents", () => {
  it("publishes a frozen Pinkie.threadEvents with the injection's members", () => {
    bridge = installThreadEvents(window);
    expect(bridge).not.toBeNull();
    expect((w.Pinkie as AnyRecord).threadEvents).toBe(bridge);
    expect(Object.isFrozen(bridge)).toBe(true);
    for (const name of [
      "formatSessionReplaced",
      "getState",
      "timelineEntries",
      "ingest",
      "sync",
      "renderChatNotices",
    ]) {
      expect(typeof (bridge as AnyRecord)[name]).toBe("function");
    }
  });

  it("stays inert when the legacy injection already owns Pinkie.threadEvents", () => {
    const legacy = { legacy: true };
    w.Pinkie = { threadEvents: legacy };
    expect(installThreadEvents(window)).toBeNull();
    expect((w.Pinkie as AnyRecord).threadEvents).toBe(legacy);
  });

  it("keeps other Pinkie members and does not install twice", () => {
    const domWatch = {};
    w.Pinkie = { domWatch };
    bridge = installThreadEvents(window);
    expect((w.Pinkie as AnyRecord).domWatch).toBe(domWatch);
    expect(installThreadEvents(window)).toBeNull();
  });

  it("ingests live envelopes, dedupes by sequence and renders the chat notice", () => {
    bridge = installThreadEvents(window);
    const updates: AnyRecord[] = [];
    const onUpdated = (event: Event) => updates.push((event as CustomEvent).detail);
    window.addEventListener("pinkie:thread-events-updated", onUpdated);
    try {
      expect(bridge!.ingest(replaced(3, "compaction"))).toBe(true);
      expect(bridge!.ingest(replaced(3, "compaction"))).toBe(false);
    } finally {
      window.removeEventListener("pinkie:thread-events-updated", onUpdated);
    }
    expect(updates).toEqual([{ threadId: "s1", mode: "live", cursor: 3, count: 1 }]);

    expect(bridge!.timelineEntries("s1")).toEqual([
      {
        id: "ev-3",
        sequence: 3,
        at: 1_700_000_000_003,
        kind: "session_replaced",
        reason: "compaction",
        label: "压缩换记录",
        text: "上下文已压缩，已切换到新记录",
        previousSessionKey: "old",
        newSessionKey: "new",
      },
    ]);

    const row = document.querySelector<HTMLElement>(
      "[data-pinkie-compaction='s1'] .pk-thread-notices .pk-thread-notice",
    );
    expect(row).not.toBeNull();
    expect(row!.getAttribute("role")).toBe("status");
    expect(row!.dataset.threadSeq).toBe("3");
    expect(row!.dataset.replaceReason).toBe("compaction");
    expect(row!.querySelector("b")?.textContent).toBe("压缩换记录");
    expect(row!.querySelector("span")?.textContent).toBe("上下文已压缩，已切换到新记录");
  });

  it("gives no entry and no notice for an unknown reason", () => {
    bridge = installThreadEvents(window);
    bridge!.ingest(replaced(1, "weird"));
    expect(bridge!.getState("s1").events).toHaveLength(1);
    expect(bridge!.timelineEntries("s1")).toEqual([]);
    expect(document.querySelector(".pk-thread-notices")).toBeNull();
  });

  it("does not render notices for a thread that is not on screen", () => {
    bridge = installThreadEvents(window);
    bridge!.ingest(replaced(1, "compaction", "other"));
    expect(bridge!.timelineEntries("other")).toHaveLength(1);
    expect(document.querySelector(".pk-thread-notices")).toBeNull();
  });

  it("preserves the previous session's notice until the selected session's host mounts", () => {
    bridge = installThreadEvents(window);
    bridge!.ingest(replaced(1, "compaction"));
    const oldHost = document.querySelector<HTMLElement>('[data-pinkie-compaction="s1"]')!;
    const oldNotice = oldHost.querySelector(".pk-thread-notice");
    expect(oldNotice).not.toBeNull();

    window.history.replaceState(null, "", "/?session=s2");
    bridge!.renderChatNotices("s2");
    expect(oldHost.querySelector(".pk-thread-notice")).toBe(oldNotice);

    bridge!.ingest(replaced(1, "new_session", "s2"));
    expect(oldHost.querySelector(".pk-thread-notice")).toBe(oldNotice);
    expect(document.querySelector('[data-thread-id="s2"]')).toBeNull();

    const newHost = document.createElement("div");
    newHost.dataset.pinkieCompaction = "s2";
    oldHost.after(newHost);
    bridge!.renderChatNotices("s2");
    expect(newHost.querySelector<HTMLElement>(".pk-thread-notice")?.dataset.replaceReason).toBe(
      "new_session",
    );
    expect(oldHost.querySelector(".pk-thread-notice")).toBe(oldNotice);
  });

  it.each([
    [
      "unkeyed compaction slot",
      '<div class="chat-thread"><div data-pinkie-compaction></div></div>',
      "[data-pinkie-compaction]",
    ],
    ["unmarked legacy thread", '<div class="chat-thread"></div>', ".chat-thread"],
  ])("keeps rendering in an %s", (_name, html, selector) => {
    document.body.innerHTML = html;
    bridge = installThreadEvents(window);
    bridge!.ingest(replaced(1, "compaction"));
    expect(document.querySelector(selector)?.querySelector(".pk-thread-notice")).not.toBeNull();
  });

  it("ingests thread.event from pinkie:gateway-event", () => {
    bridge = installThreadEvents(window);
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { event: "thread.event", payload: replaced(2, "new_session") },
      }),
    );
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { event: "chat", payload: replaced(9, "compaction") },
      }),
    );
    expect(bridge!.getState("s1").cursor).toBe(2);
    expect(bridge!.timelineEntries("s1").map((entry) => entry.reason)).toEqual(["new_session"]);
  });

  it("syncs once at install through __laolaoSidebar.gwRequest and reports synchronized", async () => {
    const gwRequest = vi.fn(async () => ({
      synchronized: true,
      mode: "delta",
      lastSequence: 4,
      events: [replaced(4, "midnight_rollover")],
    }));
    w[SIDEBAR] = { gwRequest };
    bridge = installThreadEvents(window);
    await flush();
    expect(gwRequest).toHaveBeenCalledTimes(1);
    expect(gwRequest.mock.calls[0]?.[1]).toEqual({ threadId: "s1" });
    const state = bridge!.getState();
    expect(state).toMatchObject({
      threadId: "s1",
      cursor: 4,
      synchronized: true,
      online: true,
      lastMode: "delta",
    });
    expect(state.sessionReplacements.map((entry) => entry.reason)).toEqual(["midnight_rollover"]);
    expect(document.querySelector(".pk-thread-notice")?.getAttribute("data-replace-reason")).toBe(
      "midnight_rollover",
    );
  });

  it("does not sync at install while the run status says offline", async () => {
    const gwRequest = vi.fn(async () => ({ synchronized: true, mode: "delta", events: [] }));
    w[SIDEBAR] = { gwRequest };
    w[RUN_STATUS] = { state: { conn: { online: false } } };
    bridge = installThreadEvents(window);
    await flush();
    expect(gwRequest).not.toHaveBeenCalled();
    expect(bridge!.getState().online).toBe(false);
  });

  it("drops synchronized on gateway-lost and replays from the cursor on gateway-ready", async () => {
    const gwRequest = vi.fn(async (_method: string, params: unknown) => {
      const after = (params as AnyRecord).afterSequence;
      return after
        ? {
            synchronized: true,
            mode: "delta",
            lastSequence: 5,
            events: [replaced(5, "compaction")],
          }
        : {
            synchronized: true,
            mode: "snapshot",
            snapshotSequence: 2,
            events: [replaced(2, "new_session")],
          };
    });
    w[SIDEBAR] = { gwRequest };
    bridge = installThreadEvents(window);
    await flush();
    expect(bridge!.getState()).toMatchObject({
      synchronized: true,
      lastMode: "snapshot",
      cursor: 2,
    });

    window.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
    expect(bridge!.getState()).toMatchObject({ synchronized: false, online: false });

    window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
    await flush();
    expect(gwRequest.mock.calls[1]?.[1]).toEqual({ threadId: "s1", afterSequence: 2 });
    expect(bridge!.getState()).toMatchObject({
      synchronized: true,
      online: true,
      lastMode: "delta",
      cursor: 5,
    });
    expect(bridge!.timelineEntries().map((entry) => entry.sequence)).toEqual([2, 5]);
  });

  it("follows run-view connectivity changes", async () => {
    const gwRequest = vi.fn(async () => ({ synchronized: true, mode: "delta", events: [] }));
    w[SIDEBAR] = { gwRequest };
    const status = { state: { conn: { online: true } } };
    w[RUN_STATUS] = status;
    bridge = installThreadEvents(window);
    await flush();
    status.state.conn.online = false;
    window.dispatchEvent(new Event("pinkie:run-view"));
    expect(bridge!.getState().online).toBe(false);
    status.state.conn.online = true;
    window.dispatchEvent(new Event("pinkie:run-view"));
    await flush();
    expect(bridge!.getState().online).toBe(true);
    expect(gwRequest).toHaveBeenCalledTimes(2);
  });

  it("re-syncs the new session on pinkie:session-selected", async () => {
    const gwRequest = vi.fn(async () => ({ synchronized: true, mode: "delta", events: [] }));
    bridge = installThreadEvents(window);
    w[SIDEBAR] = { gwRequest };
    window.history.replaceState(null, "", "/?session=s2");
    window.dispatchEvent(new Event("pinkie:session-selected"));
    await flush();
    expect(gwRequest.mock.calls[0]?.[1]).toEqual({ threadId: "s2" });
  });

  it("keeps late replay notices on their owning route while the next nav host mounts", async () => {
    const pending = new Map<string, (result: unknown) => void>();
    w[SIDEBAR] = {
      gwRequest: (_method: string, params: { threadId: string }) =>
        new Promise((resolve) => {
          pending.set(params.threadId, resolve);
        }),
    };
    bridge = installThreadEvents(window);
    expect(pending.has("s1")).toBe(true);
    window.history.replaceState(null, "", "/?session=s2");
    window.dispatchEvent(new Event("pinkie:session-selected"));
    const oldHost = document.querySelector("[data-pinkie-compaction]")!;
    pending.get("s2")!({
      synchronized: true,
      mode: "delta",
      lastSequence: 2,
      events: [replaced(2, "new_session", "s2")],
    });
    await flush();
    expect(oldHost.querySelector(".pk-thread-notices")).toBeNull();

    const newHost = document.createElement("div");
    newHost.dataset.pinkieCompaction = "s2";
    oldHost.replaceWith(newHost);
    bridge!.renderChatNotices("s2");
    expect(newHost.querySelector(".pk-thread-notice")?.textContent).toContain("新会话记录");
    pending.get("s1")!({
      synchronized: true,
      mode: "delta",
      lastSequence: 1,
      events: [replaced(1, "compaction", "s1")],
    });
    await flush();
    expect(newHost.querySelectorAll(".pk-thread-notice")).toHaveLength(1);
    expect(newHost.querySelector(".pk-thread-notice")?.textContent).toContain("新会话记录");
    expect(bridge!.getState("s1").cursor).toBe(1);
    expect(bridge!.getState("s2").cursor).toBe(2);
  });

  it("returns null from sync when the gateway is not there", async () => {
    bridge = installThreadEvents(window);
    await expect(bridge!.sync("s1")).resolves.toBeNull();
    expect(bridge!.getState("s1").synchronized).toBe(false);
  });

  it("dispose removes the listeners and the global", () => {
    bridge = installThreadEvents(window);
    bridge!.dispose();
    expect((w.Pinkie as AnyRecord).threadEvents).toBeUndefined();
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { event: "thread.event", payload: replaced(1, "compaction") },
      }),
    );
    expect(document.querySelector(".pk-thread-notices")).toBeNull();
    bridge = null;
  });
});
