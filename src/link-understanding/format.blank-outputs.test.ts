// Link-understanding formatter test for blank entries mixed with real outputs (complements format.test.ts).
import { describe, expect, it } from "vitest";
import { formatLinkUnderstandingBody } from "./format.js";

describe("formatLinkUnderstandingBody blank outputs", () => {
  it("drops blank entries but keeps the remaining output after the body", () => {
    expect(formatLinkUnderstandingBody({ body: "hi", outputs: ["", "  ", "ok"] })).toBe("hi\n\nok");
  });
});
