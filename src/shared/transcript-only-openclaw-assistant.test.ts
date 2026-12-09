// Transcript-only assistant tests cover bookkeeping-row predicates.
import { describe, expect, it } from "vitest";
import {
  isOpenClawDeliveryMirrorAssistantMessage,
  isTranscriptOnlyOpenClawAssistantMessage,
  isTranscriptOnlyOpenClawAssistantModel,
  OPENCLAW_DELIVERY_MIRROR_MODEL,
  OPENCLAW_TRANSCRIPT_ARTIFACT_API,
  OPENCLAW_TRANSCRIPT_ARTIFACT_PROVIDER,
} from "./transcript-only-openclaw-assistant.js";

describe("constants", () => {
  it("pins the transcript artifact identifiers", () => {
    expect(OPENCLAW_TRANSCRIPT_ARTIFACT_API).toBe("openclaw-transcript");
    expect(OPENCLAW_TRANSCRIPT_ARTIFACT_PROVIDER).toBe("openclaw");
    expect(OPENCLAW_DELIVERY_MIRROR_MODEL).toBe("delivery-mirror");
  });
});

describe("isTranscriptOnlyOpenClawAssistantModel", () => {
  it("accepts openclaw delivery-mirror and gateway-injected", () => {
    expect(isTranscriptOnlyOpenClawAssistantModel("openclaw", "delivery-mirror")).toBe(true);
    expect(isTranscriptOnlyOpenClawAssistantModel("openclaw", "gateway-injected")).toBe(true);
  });

  it("rejects other providers, models, and non-string models", () => {
    expect(isTranscriptOnlyOpenClawAssistantModel("openai", "delivery-mirror")).toBe(false);
    expect(isTranscriptOnlyOpenClawAssistantModel("openclaw", "gpt-5")).toBe(false);
    expect(isTranscriptOnlyOpenClawAssistantModel("openclaw", 1)).toBe(false);
  });
});

describe("message predicates", () => {
  const mirror = { role: "assistant", provider: "openclaw", model: "delivery-mirror" };
  const injected = { role: "assistant", provider: "openclaw", model: "gateway-injected" };

  it("treats both bookkeeping models as transcript-only", () => {
    expect(isTranscriptOnlyOpenClawAssistantMessage(mirror)).toBe(true);
    expect(isTranscriptOnlyOpenClawAssistantMessage(injected)).toBe(true);
  });

  it("narrows delivery-mirror to the mirror model only", () => {
    expect(isOpenClawDeliveryMirrorAssistantMessage(mirror)).toBe(true);
    expect(isOpenClawDeliveryMirrorAssistantMessage(injected)).toBe(false);
  });

  it("requires the assistant role and an object payload", () => {
    expect(isTranscriptOnlyOpenClawAssistantMessage({ ...mirror, role: "user" })).toBe(false);
    expect(isOpenClawDeliveryMirrorAssistantMessage({ ...mirror, role: "user" })).toBe(false);
    for (const bad of [null, undefined, "x", 1, [mirror]]) {
      expect(isTranscriptOnlyOpenClawAssistantMessage(bad)).toBe(false);
      expect(isOpenClawDeliveryMirrorAssistantMessage(bad)).toBe(false);
    }
  });
});
