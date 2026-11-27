/** C.le. coverage for Super Pinkie patch apply-work-first-media-gate (K3 #24): module unit tests. */
import { describe, expect, it, vi } from "vitest";
import { pinkieWorkFirstMediaPayload } from "./pinkie-work-first-media-gate.js";

const payload = { text: "done", mediaUrls: ["/tmp/shot.png"] };

describe("C.le. work-first media gate (apply-work-first-media-gate)", () => {
  it("a blocked final or block is not delivered", () => {
    const blocked = () => null;
    expect(
      pinkieWorkFirstMediaPayload(
        payload,
        { kind: "final" },
        "agent:project:t",
        "project",
        blocked,
      ),
    ).toBeNull();
    expect(
      pinkieWorkFirstMediaPayload(payload, { kind: "block" }, "agent:main:main", "main", blocked),
    ).toBeNull();
  });

  it("rewritten text replaces the text and keeps the media", () => {
    const rewrite = vi.fn(() => ({
      role: "assistant",
      content: [{ type: "text", text: "fixed" }],
    }));
    const out = pinkieWorkFirstMediaPayload(
      payload,
      { kind: "final" },
      "agent:thinking:t",
      "thinking",
      rewrite as never,
    );
    expect(out).toEqual({ text: "fixed", mediaUrls: ["/tmp/shot.png"] });
    expect(rewrite).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionKey: "agent:thinking:t",
        agentId: "thinking",
        message: expect.objectContaining({ role: "assistant", __pinkieDeliveryMirror: true }),
      }),
    );
  });

  it("an unchanged message keeps the same payload object", () => {
    const same = (params: { message: unknown }) => params.message as never;
    expect(
      pinkieWorkFirstMediaPayload(payload, { kind: "final" }, "agent:learning:t", "learning", same),
    ).toBe(payload);
  });

  it("tool payloads and other session kinds are untouched and the hook is not called (guard)", () => {
    const hook = vi.fn(() => null);
    expect(
      pinkieWorkFirstMediaPayload(payload, { kind: "tool" }, "agent:project:t", "project", hook),
    ).toBe(payload);
    for (const key of [
      "agent:unrestricted:t",
      "agent:main:subagent:x",
      "agent:main:cron:job",
      "agent:main:heartbeat:x",
      "main",
    ]) {
      expect(pinkieWorkFirstMediaPayload(payload, { kind: "final" }, key, "main", hook), key).toBe(
        payload,
      );
    }
    expect(hook).not.toHaveBeenCalled();
  });
});
