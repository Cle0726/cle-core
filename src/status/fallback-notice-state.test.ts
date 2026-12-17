import { describe, expect, it } from "vitest";
import { resolveActiveFallbackState } from "./fallback-notice-state.js";

const state = {
  fallbackNoticeSelectedModel: "anthropic/claude-a",
  fallbackNoticeActiveModel: "openai/gpt-b",
  fallbackNoticeReason: "rate limit",
};

describe("resolveActiveFallbackState", () => {
  it("is inactive without persisted state", () => {
    expect(
      resolveActiveFallbackState({
        selectedModelRef: "anthropic/claude-a",
        activeModelRef: "openai/gpt-b",
      }),
    ).toEqual({ active: false, reason: undefined });
  });

  it("is active when refs differ and match the recorded transition", () => {
    expect(
      resolveActiveFallbackState({
        selectedModelRef: "anthropic/claude-a",
        activeModelRef: "openai/gpt-b",
        state,
      }),
    ).toEqual({ active: true, reason: "rate limit" });
  });

  it("is inactive when selected and active refs are the same", () => {
    expect(
      resolveActiveFallbackState({
        selectedModelRef: "anthropic/claude-a",
        activeModelRef: "anthropic/claude-a",
        state: {
          ...state,
          fallbackNoticeActiveModel: "anthropic/claude-a",
        },
      }),
    ).toEqual({ active: false, reason: undefined });
  });

  it("is inactive when the recorded active model is stale", () => {
    expect(
      resolveActiveFallbackState({
        selectedModelRef: "anthropic/claude-a",
        activeModelRef: "openai/gpt-c",
        state,
      }),
    ).toEqual({ active: false, reason: undefined });
  });

  it("is inactive when the recorded selected model is stale", () => {
    expect(
      resolveActiveFallbackState({
        selectedModelRef: "anthropic/claude-z",
        activeModelRef: "openai/gpt-b",
        state,
      }),
    ).toEqual({ active: false, reason: undefined });
  });

  it("omits blank reasons", () => {
    expect(
      resolveActiveFallbackState({
        selectedModelRef: "anthropic/claude-a",
        activeModelRef: "openai/gpt-b",
        state: { ...state, fallbackNoticeReason: "  " },
      }),
    ).toEqual({ active: true, reason: undefined });
  });
});
