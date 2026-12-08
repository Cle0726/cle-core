import { describe, expect, it } from "vitest";
import { stripModelSpecialTokens } from "./model-special-tokens.js";

describe("stripModelSpecialTokens", () => {
  it("returns empty and token-free text unchanged", () => {
    expect(stripModelSpecialTokens("")).toBe("");
    expect(stripModelSpecialTokens("plain <b>html</b>")).toBe("plain <b>html</b>");
  });

  it("strips ASCII pipe tokens", () => {
    expect(stripModelSpecialTokens("<|assistant|>Hello")).toBe("Hello");
    expect(stripModelSpecialTokens("Hello <|end|>")).toBe("Hello ");
  });

  it("strips full-width pipe tokens", () => {
    expect(stripModelSpecialTokens("<｜begin▁of▁sentence｜>Hi")).toBe("Hi");
  });

  it("inserts a space when a token separated two non-space characters", () => {
    expect(stripModelSpecialTokens("foo<|sep|>bar")).toBe("foo bar");
  });

  it("does not add a space next to existing whitespace", () => {
    expect(stripModelSpecialTokens("foo <|sep|>bar")).toBe("foo bar");
    expect(stripModelSpecialTokens("foo<|sep|> bar")).toBe("foo bar");
  });

  it("preserves tokens inside inline and fenced code", () => {
    expect(stripModelSpecialTokens("use `<|assistant|>` here")).toBe("use `<|assistant|>` here");
    const fenced = "```\n<|assistant|>\n```";
    expect(stripModelSpecialTokens(fenced)).toBe(fenced);
  });

  it("strips tokens outside code while keeping those inside", () => {
    expect(stripModelSpecialTokens("<|a|>x `<|b|>` y")).toBe("x `<|b|>` y");
  });

  it("is stable across repeated calls", () => {
    expect(stripModelSpecialTokens("<|a|>x")).toBe("x");
    expect(stripModelSpecialTokens("<|a|>x")).toBe("x");
  });
});
