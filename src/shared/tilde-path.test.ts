// Tilde path tests cover home-prefix expansion for loader path lists.
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expandTildePath } from "./tilde-path.js";

describe("expandTildePath", () => {
  it("expands a bare tilde to the home dir", () => {
    expect(expandTildePath("~")).toBe(homedir());
    expect(expandTildePath("  ~  ")).toBe(homedir());
  });

  it("expands ~/ prefixes", () => {
    expect(expandTildePath("~/skills/a")).toBe(join(homedir(), "skills/a"));
  });

  it("treats ~name as <home>/name", () => {
    expect(expandTildePath("~bob")).toBe(join(homedir(), "bob"));
  });

  it("keeps relative and absolute inputs unchanged apart from trimming", () => {
    expect(expandTildePath(" ./rel ")).toBe("./rel");
    expect(expandTildePath("/abs/path")).toBe("/abs/path");
    expect(expandTildePath("a/~/b")).toBe("a/~/b");
  });
});
