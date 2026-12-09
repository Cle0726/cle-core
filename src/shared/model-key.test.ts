// Model key tests cover provider/model joining and prefix de-duplication.
import { describe, expect, it } from "vitest";
import { modelKey } from "./model-key.js";

describe("modelKey", () => {
  it("joins provider and model", () => {
    expect(modelKey("openai", "gpt-5")).toBe("openai/gpt-5");
  });

  it("trims both parts", () => {
    expect(modelKey("  openai ", " gpt-5  ")).toBe("openai/gpt-5");
  });

  it("returns the other part when one is blank", () => {
    expect(modelKey("", "gpt-5")).toBe("gpt-5");
    expect(modelKey("  ", " gpt-5")).toBe("gpt-5");
    expect(modelKey("openai", "")).toBe("openai");
    expect(modelKey("openai", "   ")).toBe("openai");
    expect(modelKey("", "")).toBe("");
  });

  it("does not double-prefix when the model already carries the provider", () => {
    expect(modelKey("openai", "openai/gpt-5")).toBe("openai/gpt-5");
    expect(modelKey("OpenAI", "openai/gpt-5")).toBe("openai/gpt-5");
  });

  it("still prefixes when the model only shares a partial prefix", () => {
    expect(modelKey("open", "openai/gpt-5")).toBe("open/openai/gpt-5");
    expect(modelKey("openai", "openai-gpt-5")).toBe("openai/openai-gpt-5");
  });
});
