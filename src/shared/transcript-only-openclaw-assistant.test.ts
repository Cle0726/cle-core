import { describe, expect, it } from "vitest";
import {
  OPENCLAW_DELIVERY_MIRROR_MODEL,
  OPENCLAW_TRANSCRIPT_ARTIFACT_API,
  OPENCLAW_TRANSCRIPT_ARTIFACT_PROVIDER,
  isOpenClawDeliveryMirrorAssistantMessage,
  isTranscriptOnlyOpenClawAssistantMessage,
  isTranscriptOnlyOpenClawAssistantModel,
} from "./transcript-only-openclaw-assistant.js";

const provider = OPENCLAW_TRANSCRIPT_ARTIFACT_PROVIDER;

describe("transcript-only constants", () => {
  it("keeps the stable artifact identifiers", () => {
    expect(OPENCLAW_TRANSCRIPT_ARTIFACT_API).toBe("openclaw-transcript");
    expect(provider).toBe("openclaw");
    expect(OPENCLAW_DELIVERY_MIRROR_MODEL).toBe("delivery-mirror");
  });
});

describe("isTranscriptOnlyOpenClawAssistantModel", () => {
  it("accepts openclaw delivery-mirror and gateway-injected models", () => {
    expect(isTranscriptOnlyOpenClawAssistantModel(provider, "delivery-mirror")).toBe(true);
    expect(isTranscriptOnlyOpenClawAssistantModel(provider, "gateway-injected")).toBe(true);
  });

  it("rejects other providers, models and non-strings", () => {
    expect(isTranscriptOnlyOpenClawAssistantModel("openai", "delivery-mirror")).toBe(false);
    expect(isTranscriptOnlyOpenClawAssistantModel(provider, "gpt-5")).toBe(false);
    expect(isTranscriptOnlyOpenClawAssistantModel(provider, undefined)).toBe(false);
  });
});

describe("isTranscriptOnlyOpenClawAssistantMessage", () => {
  it("requires an assistant role with a transcript-only model", () => {
    expect(
      isTranscriptOnlyOpenClawAssistantMessage({
        role: "assistant",
        provider,
        model: "gateway-injected",
      }),
    ).toBe(true);
    expect(
      isTranscriptOnlyOpenClawAssistantMessage({
        role: "user",
        provider,
        model: "gateway-injected",
      }),
    ).toBe(false);
  });

  it("rejects non-object inputs", () => {
    for (const value of [null, undefined, "x", 1, []]) {
      expect(isTranscriptOnlyOpenClawAssistantMessage(value)).toBe(false);
    }
  });
});

describe("isOpenClawDeliveryMirrorAssistantMessage", () => {
  it("matches only the delivery-mirror model", () => {
    expect(
      isOpenClawDeliveryMirrorAssistantMessage({
        role: "assistant",
        provider,
        model: "delivery-mirror",
      }),
    ).toBe(true);
    expect(
      isOpenClawDeliveryMirrorAssistantMessage({
        role: "assistant",
        provider,
        model: "gateway-injected",
      }),
    ).toBe(false);
    expect(isOpenClawDeliveryMirrorAssistantMessage(null)).toBe(false);
    expect(isOpenClawDeliveryMirrorAssistantMessage([])).toBe(false);
  });
});
