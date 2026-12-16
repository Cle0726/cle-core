// Tests plain-text tool-call stream normalization and over-cap scrubbing.
import { describe, expect, it } from "vitest";
import {
  normalizePlainTextToolCallStreamEvents,
  scrubOverCapPlainTextToolCallMessage,
  type PlainTextToolCallNameMatcher,
  type PlainTextToolCallStreamNormalizerOptions,
} from "./stream-normalizer.js";

const names = ["read"];
const matcher: PlainTextToolCallNameMatcher = {
  hasExactName: (name) => names.includes(name),
  hasNamePrefix: (prefix) => names.some((n) => n.startsWith(prefix)),
};

async function* from(events: unknown[]): AsyncGenerator<unknown> {
  for (const e of events) {
    yield e;
  }
}

async function collect(
  events: unknown[],
  overrides: Partial<PlainTextToolCallStreamNormalizerOptions> = {},
): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const e of normalizePlainTextToolCallStreamEvents(from(events), {
    createPromotedToolCallEvents: (message) => [{ type: "toolcall", message }],
    matcher,
    normalizeDoneMessage: () => undefined,
    ...overrides,
  })) {
    out.push(e);
  }
  return out;
}

const delta = (text: string) => ({ type: "text_delta", contentIndex: 0, delta: text });
const doneEvent = { type: "done", reason: "stop", message: { role: "assistant", content: [] } };

describe("normalizePlainTextToolCallStreamEvents", () => {
  it("passes non-object and non-text events through unchanged", async () => {
    const events = ["raw", { type: "start" }, doneEvent];
    expect(await collect(events)).toEqual(events);
  });

  it("flushes ordinary text once it cannot be a tool call", async () => {
    const events = [delta("Hello world"), doneEvent];
    expect(await collect(events)).toEqual(events);
  });

  it("releases buffered possible-call text unchanged when the stream ends", async () => {
    const out = await collect([delta("[rea")]);
    expect(out).toEqual([delta("[rea")]);
  });

  it("keeps event order when a possible call turns out to be prose", async () => {
    const events = [delta("[rea"), delta("ding] list"), doneEvent];
    expect(await collect(events)).toEqual(events);
  });

  it("promotes the done message and emits tool-call events", async () => {
    const promoted = { role: "assistant", content: [{ type: "toolCall", name: "read" }] };
    const out = await collect([delta('[read]\n{"a":1}\n[/read]'), doneEvent], {
      normalizeDoneMessage: () => ({ kind: "promoted", message: promoted }),
    });
    expect(out).toEqual([
      { type: "toolcall", message: promoted },
      { type: "done", reason: "toolUse", message: promoted },
    ]);
  });

  it("replaces the done message when it was scrubbed", async () => {
    const scrubbed = { role: "assistant", content: [] };
    const out = await collect([doneEvent], {
      normalizeDoneMessage: () => ({ kind: "scrubbed", message: scrubbed }),
    });
    expect(out).toEqual([{ type: "done", reason: "stop", message: scrubbed }]);
  });

  it("stops after the first done event when stopAfterDone is set", async () => {
    const out = await collect([doneEvent, { type: "start" }], { stopAfterDone: true });
    expect(out).toEqual([doneEvent]);
  });

  it("ends the stream at an error event", async () => {
    const err = { type: "error", error: { content: [] } };
    const out = await collect([delta("hi"), err, { type: "start" }]);
    expect(out).toEqual([delta("hi"), err]);
  });
});

describe("scrubOverCapPlainTextToolCallMessage", () => {
  it("returns undefined for missing message or candidate text", () => {
    expect(
      scrubOverCapPlainTextToolCallMessage({ candidateText: "x", matcher, message: null }),
    ).toBeUndefined();
    expect(
      scrubOverCapPlainTextToolCallMessage({ candidateText: undefined, matcher, message: {} }),
    ).toBeUndefined();
  });

  it("leaves short non-call text untouched", () => {
    expect(
      scrubOverCapPlainTextToolCallMessage({
        candidateText: "just prose",
        matcher,
        message: { content: "just prose" },
      }),
    ).toBeUndefined();
  });

  it("scrubs an over-cap tool-call prefix from message content", () => {
    const candidateText = `[read]\n{"a":"${"x".repeat(300_000)}"`;
    const result = scrubOverCapPlainTextToolCallMessage({
      candidateText,
      matcher,
      message: { role: "assistant", content: [{ type: "text", text: candidateText }] },
    });
    expect(result?.role).toBe("assistant");
    expect(JSON.stringify(result?.content)).not.toContain("xxxxxxxx");
  });
});
