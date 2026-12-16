import { describe, expect, it } from "vitest";
import type { ThreadEventEnvelope } from "../../transport/rpc-types.js";
import { isApprovalPromptThreadEvent } from "./notification-triggers.js";

describe("pending request notification lifecycle", () => {
  it.each(["resolved", "expired", "cancelled"])("does not prompt again when %s", (state) => {
    const events: ThreadEventEnvelope[] = ["pending", state].map((phase, index) => ({
      sequence: index + 1,
      threadId: "session-a",
      kind: "pending_request",
      payload: { id: "request-1", state: phase },
    }));
    expect(isApprovalPromptThreadEvent({ kind: `pending_request.${state}` })).toBe(false);
    expect(events.filter(isApprovalPromptThreadEvent)).toEqual([events[0]]);
  });

  it("keeps legacy requests without a state eligible for a prompt", () => {
    const event = { kind: "pending_request", payload: { id: "legacy" } };
    expect(isApprovalPromptThreadEvent(event)).toBe(true);
  });
});
