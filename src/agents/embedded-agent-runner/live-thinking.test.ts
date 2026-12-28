import { describe, expect, it } from "vitest";
import { createLiveThinking } from "./live-thinking.js";

const openai = { api: "openai-responses", id: "gpt-5.5" };

describe("createLiveThinking", () => {
  it("hands a new level to the next model request once", () => {
    const live = createLiveThinking({ initialLevel: "low", model: openai });
    expect(live.request("high")).toBe(true);
    expect(live.take()).toBe("high");
    expect(live.take()).toBeUndefined();
  });

  it("drops a queued change when the user goes back to the applied level", () => {
    const live = createLiveThinking({ initialLevel: "low", model: openai });
    live.request("high");
    expect(live.request("low")).toBe(true);
    expect(live.take()).toBeUndefined();
  });

  it("does not turn thinking on or off inside a run", () => {
    const on = createLiveThinking({ initialLevel: "high", model: openai });
    expect(on.request("off")).toBe(false);
    expect(on.take()).toBeUndefined();
    const off = createLiveThinking({ initialLevel: "off", model: openai });
    expect(off.request("low")).toBe(false);
  });

  it("keeps a level picked for another model out of the running one", () => {
    const live = createLiveThinking({ initialLevel: "low", model: openai });
    live.request("medium");
    expect(live.request("high", false)).toBe(false);
    expect(live.take()).toBeUndefined();
  });

  it("leaves Claude turns on one setting", () => {
    for (const model of [
      { api: "anthropic-messages", id: "claude-opus-5-5" },
      { api: "openai-completions", id: "relay/claude-sonnet-5-5" },
    ]) {
      const live = createLiveThinking({ initialLevel: "low", model });
      expect(live.request("high")).toBe(false);
      expect(live.take()).toBeUndefined();
    }
  });
});
