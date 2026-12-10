import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pinkieRunIsActive } from "./chat-timeline-rows.ts";

describe("pinkieRunIsActive before the registry knows this session", () => {
  let panes: Array<{ state: Record<string, unknown> }>;
  let originalUrl: string;
  let queryAll: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    originalUrl = window.location.href;
    panes = [];
    // pinkieRunIsActive only reads document.querySelectorAll("openclaw-chat-pane")[i].state.
    // Mounting real openclaw-chat-pane nodes here upgrades them, and connectedCallback then throws
    // because no applicationContext provider exists (chat-state.ts context.config.current), which
    // leaks 2 unhandled errors per pane into any run that shares this process (isolate: false).
    // Hand back plain, non-upgraded stand-ins instead; every other selector still hits the DOM.
    const real = document.querySelectorAll.bind(document);
    queryAll = vi
      .spyOn(document, "querySelectorAll")
      .mockImplementation(((selector: string) =>
        selector === "openclaw-chat-pane"
          ? (panes as unknown as NodeListOf<Element>)
          : real(selector)) as typeof document.querySelectorAll);
    vi.stubGlobal("__pinkieActiveChatRuns", new Map([["other-registry-session", true]]));
  });

  afterEach(() => {
    queryAll.mockRestore();
    window.history.replaceState(null, "", originalUrl);
    vi.unstubAllGlobals();
  });

  function pane(sessionKey: string, values: Record<string, unknown> = {}) {
    const state = { sessionKey, ...values } as Record<string, unknown>;
    panes.push({ state });
    return state;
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
