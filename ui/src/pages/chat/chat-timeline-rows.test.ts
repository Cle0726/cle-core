import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acceptedProcessUserReceipt,
  collapseFailedAssistantEntries,
  formatFailureSummary,
  pinkieRunIsActive,
} from "./chat-timeline-rows.ts";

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

describe("formatFailureSummary", () => {
  const label = "这次没连上模型：";
  const prefix = "文".repeat(179);

  it("backs up only when the 180-unit cut splits a pair, before appending the count", () => {
    expect(formatFailureSummary({ errorMessage: prefix + "🎵end" }, 2)).toBe(
      label + prefix + "（连续 2 次）",
    );
    const exact = "a".repeat(178) + "🎵";
    expect(formatFailureSummary({ errorMessage: exact + "end" })).toBe(label + exact);
    expect(formatFailureSummary({ errorMessage: prefix + "字🎵" })).toBe(label + prefix + "字");
  });

  it("still normalizes whitespace and suppresses the generic failure detail", () => {
    expect(formatFailureSummary({ error: "  A\n  B  " })).toBe(label + "A B");
    expect(
      formatFailureSummary({ errorMessage: "assistant turn failed before producing content" }),
    ).toBe("这次回复没能完成，请稍后再试。");
  });

  it("keeps distinct retry signatures even when safe display text is identical", () => {
    const failed = (key: string, suffix: string) => ({
      kind: "group",
      role: "assistant",
      key,
      messages: [
        { key, message: { role: "assistant", stopReason: "error", errorMessage: prefix + suffix } },
      ],
    });
    // The first two share their 180th code unit; the third has a different high surrogate.
    const rows = collapseFailedAssistantEntries([
      failed("a", "🎵"),
      failed("b", "🎶"),
      failed("c", "😀"),
    ]);
    expect(rows).toMatchObject([
      {
        messages: [
          {
            message: {
              __pinkieFailureCount: 2,
              content: [{ text: label + prefix + "（连续 2 次）" }],
            },
          },
        ],
      },
      { messages: [{ message: { __pinkieFailureCount: 1, content: [{ text: label + prefix }] } }] },
    ]);
  });
});

describe("accepted process user receipts", () => {
  const sessionKey = "agent:main:test";
  const previous = { role: "user", content: "older", __openclaw: { id: "m10" } };
  const durable = (idempotencyKey?: string) => ({
    role: "user",
    content: "current",
    __openclaw: { id: "m11", ...(idempotencyKey ? { idempotencyKey } : {}) },
  });
  function pick(
    message = durable(),
    extras: Record<string, unknown> = {},
    before: unknown[] = [previous],
    after: unknown[] = [previous, message],
  ) {
    return acceptedProcessUserReceipt({
      payload: {
        sessionKey,
        sessionId: "sid",
        message,
        messageId: "m11",
        hasActiveRun: true,
        activeRunIds: ["current-run"],
        ...extras,
      },
      sessionKey,
      currentSessionId: "sid",
      previousMessages: before,
      messages: after,
      currentRunId: "",
    });
  }
  it("uses the accepted durable fallback only with one authoritative active run", () => {
    expect(pick()).toEqual({
      sessionKey,
      runId: "current-run",
      messageId: "m11",
      cardKey: `pinkie:process:${sessionKey}:m11`,
    });
    expect(pick(durable("current-run:user"))?.cardKey).toBe(
      `pinkie:process:${sessionKey}:run:current-run`,
    );
  });
  it("does not bind an ambiguous, conflicting, historical, rejected, or other-session receipt", () => {
    const row = durable();
    expect(pick(row, { activeRunIds: ["current-run", "other-run"] })).toBeNull();
    expect(pick(row, { activeRunIds: [] })).toBeNull();
    expect(pick(row, { runId: "other-run" })).toBeNull();
    expect(pick(row, { hasActiveRun: false })).toBeNull();
    expect(pick(durable("other-run:user"))).toBeNull();
    expect(pick(row, { sessionKey: "agent:main:foreign" })).toBeNull();
    expect(pick(row, { sessionId: "wrong-sid" })).toBeNull();
    expect(pick(row, { messageId: "different-id" })).toBeNull();
    expect(pick(row, {}, [previous, row], [previous, row])).toBeNull();
    expect(pick(row, {}, [previous], [previous])).toBeNull();
    expect(pick(row, {}, [previous], [row, previous])).toBeNull();
  });
});
