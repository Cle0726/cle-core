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
    expect(expandTildePath("~skills")).toBe(join(homedir(), "skills"));
  });

  it("keeps relative and absolute inputs unchanged", () => {
    expect(expandTildePath("./rel/path")).toBe("./rel/path");
    expect(expandTildePath("/abs/path")).toBe("/abs/path");
  });
});
