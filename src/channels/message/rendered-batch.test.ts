// Rendered batch tests cover payload plan summarization for delivery path selection.
import { describe, expect, it } from "vitest";
import type { ReplyPayload } from "../../auto-reply/reply-payload.js";
import { createRenderedMessageBatch, createRenderedMessageBatchPlan } from "./rendered-batch.js";

function payload(value: Record<string, unknown>): ReplyPayload {
  return value as unknown as ReplyPayload;
}

describe("createRenderedMessageBatchPlan", () => {
  it("returns an empty plan for no payloads", () => {
    expect(createRenderedMessageBatchPlan([])).toEqual({
      payloadCount: 0,
      textCount: 0,
      mediaCount: 0,
      voiceCount: 0,
      presentationCount: 0,
      interactiveCount: 0,
      channelDataCount: 0,
      items: [],
    });
  });

  it("marks payloads with no content as empty", () => {
    const plan = createRenderedMessageBatchPlan([payload({}), payload({ text: "   " })]);
    expect(plan.payloadCount).toBe(2);
    expect(plan.textCount).toBe(0);
    expect(plan.items.map((item) => item.kinds)).toEqual([["empty"], ["empty"]]);
    expect(plan.items[1]).not.toHaveProperty("text");
  });

  it("trims text and records the text kind", () => {
    const plan = createRenderedMessageBatchPlan([payload({ text: "  hello  " })]);
    expect(plan.textCount).toBe(1);
    expect(plan.items[0]).toEqual({
      index: 0,
      kinds: ["text"],
      text: "hello",
      mediaUrls: [],
    });
  });

  it("merges mediaUrl and mediaUrls, trimming and dropping blanks", () => {
    const plan = createRenderedMessageBatchPlan([
      payload({ mediaUrl: " a.png ", mediaUrls: ["b.png", "  ", ""] }),
    ]);
    expect(plan.items[0]?.mediaUrls).toEqual(["a.png", "b.png"]);
    expect(plan.items[0]?.kinds).toEqual(["media"]);
    // mediaCount counts raw non-empty entries; whitespace-only urls are truthy and still counted.
    expect(plan.mediaCount).toBe(3);
  });

  it("classifies audioAsVoice media as voice", () => {
    const plan = createRenderedMessageBatchPlan([
      payload({ mediaUrl: "a.ogg", audioAsVoice: true }),
      payload({ text: "no media", audioAsVoice: true }),
    ]);
    expect(plan.voiceCount).toBe(1);
    expect(plan.items[0]?.kinds).toEqual(["voice"]);
    expect(plan.items[0]?.audioAsVoice).toBe(true);
    expect(plan.items[1]?.kinds).toEqual(["text"]);
    expect(plan.items[1]).not.toHaveProperty("audioAsVoice");
  });

  it("counts presentation, interactive, and channelData payloads", () => {
    const plan = createRenderedMessageBatchPlan([
      payload({
        text: "hi",
        presentation: { blocks: [{}, {}] },
        interactive: { blocks: [] },
        channelData: { x: 1 },
      }),
      payload({ presentation: { blocks: [] } }),
    ]);
    expect(plan.presentationCount).toBe(1);
    expect(plan.interactiveCount).toBe(1);
    expect(plan.channelDataCount).toBe(1);
    expect(plan.items[0]).toMatchObject({
      index: 0,
      kinds: ["text", "presentation", "interactive", "channelData"],
      presentationBlockCount: 2,
      hasInteractive: true,
      hasChannelData: true,
    });
    expect(plan.items[1]?.kinds).toEqual(["empty"]);
    expect(plan.items[1]).not.toHaveProperty("presentationBlockCount");
  });
});

describe("createRenderedMessageBatch", () => {
  it("pairs payloads with their plan", () => {
    const payloads = [payload({ text: "a" }), payload({ text: "b" })];
    const batch = createRenderedMessageBatch(payloads);
    expect(batch.payloads).toBe(payloads);
    expect(batch.plan.payloadCount).toBe(2);
    expect(batch.plan.items.map((item) => item.index)).toEqual([0, 1]);
  });
});
