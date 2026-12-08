// Control UI tests cover chat side-result payload parsing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseChatSideResult } from "./side-result.ts";

const valid = {
  kind: "btw",
  runId: "run-1",
  sessionKey: "agent:main:main",
  question: "why?",
  text: "because",
  ts: 123,
};

describe("parseChatSideResult", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([null, undefined, "btw", 42, true])("returns null for non-object %j", (input) => {
    expect(parseChatSideResult(input)).toBeNull();
  });

  it("returns null when kind is not btw", () => {
    expect(parseChatSideResult({ ...valid, kind: "other" })).toBeNull();
    expect(parseChatSideResult({ ...valid, kind: undefined })).toBeNull();
  });

  it.each(["runId", "sessionKey", "question", "text"])("returns null when %s is missing", (key) => {
    expect(parseChatSideResult({ ...valid, [key]: undefined })).toBeNull();
    expect(parseChatSideResult({ ...valid, [key]: "   " })).toBeNull();
  });

  it("parses a valid payload and omits agentId when absent", () => {
    const result = parseChatSideResult(valid);
    expect(result).toEqual({ ...valid, isError: false });
    expect(result).not.toHaveProperty("agentId");
  });

  it("keeps a trimmed agentId and drops blank ones", () => {
    expect(parseChatSideResult({ ...valid, agentId: " main " })?.agentId).toBe("main");
    expect(parseChatSideResult({ ...valid, agentId: "  " })).not.toHaveProperty("agentId");
  });

  it("only treats isError === true as an error", () => {
    expect(parseChatSideResult({ ...valid, isError: true })?.isError).toBe(true);
    expect(parseChatSideResult({ ...valid, isError: "true" })?.isError).toBe(false);
    expect(parseChatSideResult({ ...valid, isError: 1 })?.isError).toBe(false);
  });

  it("falls back to Date.now() for missing or non-finite ts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(9_999);
    expect(parseChatSideResult({ ...valid, ts: undefined })?.ts).toBe(9_999);
    expect(parseChatSideResult({ ...valid, ts: Number.NaN })?.ts).toBe(9_999);
    expect(parseChatSideResult({ ...valid, ts: "5" })?.ts).toBe(9_999);
    expect(parseChatSideResult({ ...valid, ts: 0 })?.ts).toBe(0);
  });
});
