// Shell-quote helper tests cover safe passthrough and single-quote escaping.
import { describe, expect, it } from "vitest";
import { quoteCliArg } from "./quote-cli-arg.js";

describe("quoteCliArg", () => {
  it("returns shell-safe values unchanged", () => {
    for (const v of ["abc", "a-b_c", "/tmp/x.y", "k=v", "a:b,c", "me@host", "50%", "+1"]) {
      expect(quoteCliArg(v)).toBe(v);
    }
  });

  it("quotes values with spaces or shell metacharacters", () => {
    expect(quoteCliArg("hello world")).toBe("'hello world'");
    expect(quoteCliArg("a;b")).toBe("'a;b'");
    expect(quoteCliArg("$HOME")).toBe("'$HOME'");
  });

  it("quotes the empty string", () => {
    expect(quoteCliArg("")).toBe("''");
  });

  it("escapes embedded single quotes", () => {
    expect(quoteCliArg("it's")).toBe("'it'\\''s'");
  });
});
