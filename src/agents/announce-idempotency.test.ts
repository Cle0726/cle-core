/** Tests stable announce id and idempotency key formats for child-run completion. */
import { describe, expect, it } from "vitest";
import {
  buildAnnounceIdFromChildRun,
  buildAnnounceIdempotencyKey,
} from "./announce-idempotency.js";

describe("announce idempotency", () => {
  it("builds a versioned announce id from child session and run", () => {
    expect(
      buildAnnounceIdFromChildRun({ childSessionKey: "agent:a:sub:1", childRunId: "run-9" }),
    ).toBe("v1:agent:a:sub:1:run-9");
  });

  it("prefixes the idempotency key with announce:", () => {
    const id = buildAnnounceIdFromChildRun({ childSessionKey: "s", childRunId: "r" });
    expect(buildAnnounceIdempotencyKey(id)).toBe("announce:v1:s:r");
  });

  it("is deterministic and distinguishes different runs", () => {
    const a = buildAnnounceIdFromChildRun({ childSessionKey: "s", childRunId: "r1" });
    const b = buildAnnounceIdFromChildRun({ childSessionKey: "s", childRunId: "r2" });
    expect(a).toBe(buildAnnounceIdFromChildRun({ childSessionKey: "s", childRunId: "r1" }));
    expect(a).not.toBe(b);
  });
});
