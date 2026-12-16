// Model special marker tests cover stripping leaked control markers outside code.
import { describe, expect, it } from "vitest";
import { stripModelSpecialTokens } from "./model-special-tokens.js";

describe("stripModelSpecialTokens", () => {
  it("returns empty and plain text unchanged", () => {
    expect(stripModelSpecialTokens("")).toBe("");
    expect(stripModelSpecialTokens("plain <b>text</b>")).toBe("plain <b>text</b>");
  });

  it("removes ASCII pipe markers", () => {
    expect(stripModelSpecialTokens("<|assistant|>Hello")).toBe("Hello");
    expect(stripModelSpecialTokens("Hello<|end|>")).toBe("Hello");
  });

  it("removes full-width pipe markers", () => {
    expect(stripModelSpecialTokens("<\uFF5Cassistant\uFF5C>Hi")).toBe("Hi");
  });

  it("inserts a space when a marker separated two non-space characters", () => {
    expect(stripModelSpecialTokens("a<|x|>b")).toBe("a b");
    expect(stripModelSpecialTokens("a <|x|>b")).toBe("a b");
  });

  it("preserves markers inside inline and fenced code", () => {
    expect(stripModelSpecialTokens("use `<|x|>` now <|y|>done")).toBe("use `<|x|>` now done");
    const fenced = "```\n<|x|>\n```";
    expect(stripModelSpecialTokens(fenced)).toBe(fenced);
  });

  it("is stable across repeated calls", () => {
    expect(stripModelSpecialTokens("<|a|>x")).toBe("x");
    expect(stripModelSpecialTokens("<|a|>x")).toBe("x");
    expect(stripModelSpecialTokens("none")).toBe("none");
  });
});
