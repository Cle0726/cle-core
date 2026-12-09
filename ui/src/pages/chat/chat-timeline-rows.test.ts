import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pinkieRunIsActive } from "./chat-timeline-rows.ts";

describe("pinkieRunIsActive before the registry knows this session", () => {
  let root: HTMLDivElement;
  let originalUrl: string;

  beforeEach(() => {
    originalUrl = window.location.href;
    root = document.createElement("div");
    document.body.append(root);
    vi.stubGlobal("__pinkieActiveChatRuns", new Map([["other-registry-session", true]]));
  });

  afterEach(() => {
    root.remove();
    window.history.replaceState(null, "", originalUrl);
    vi.unstubAllGlobals();
  });

  function pane(sessionKey: string, values: Record<string, unknown> = {}) {
    const el = Object.assign(document.createElement("openclaw-chat-pane"), {
      state: { sessionKey, ...values } as Record<string, unknown>,
    });
    root.append(el);
    return el.state;
  }

  it("does not borrow an active sibling pane when the requested session has no pane", () => {
    pane("sibling", { chatRunId: "r-1" });
    expect(pinkieRunIsActive("unmounted")).toBe(false);
  });

  it.each([{ chatRunId: "r-2" }, { chatStream: "in progress" }])(
    "selects the matching pane's live signal, not the first pane (%o)",
    (signal) => {
      pane("idle");
      pane("mine", signal);
      expect(pinkieRunIsActive("mine")).toBe(true);
      expect(pinkieRunIsActive("idle")).toBe(false);
    },
  );

  it("looks up the requested session's hasActiveRun rather than a sibling's flag", () => {
    const sessions = [
      { key: "other", hasActiveRun: true },
      { key: "mine", hasActiveRun: false },
    ];
    pane("mine", { sessionsResult: { sessions } });
    expect(pinkieRunIsActive("mine")).toBe(false);
    sessions[1]!.hasActiveRun = true;
    expect(pinkieRunIsActive("mine")).toBe(true);
  });

  it("keeps the route-only first-pane fallback without applying it to an explicit pane key", () => {
    window.history.replaceState(null, "", "?session=not-mounted");
    pane("first", { chatStream: "live" });
    expect(pinkieRunIsActive()).toBe(true);
    expect(pinkieRunIsActive("not-mounted")).toBe(false);
  });
});
