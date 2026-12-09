// Tests plugin source parsing and resolved-source descriptions (no network).
import { describe, expect, it } from "vitest";
import { describeResolved, parseSource, SourceError } from "./source.js";

describe("parseSource npm", () => {
  it("parses a name without a version", () => {
    expect(parseSource("npm:left-pad")).toEqual({ kind: "npm", name: "left-pad" });
  });

  it("parses name@version and scoped names", () => {
    expect(parseSource(" npm:left-pad@1.2.3 ")).toEqual({
      kind: "npm",
      name: "left-pad",
      version: "1.2.3",
    });
    expect(parseSource("npm:@scope/pkg@1.0.0-beta.1")).toEqual({
      kind: "npm",
      name: "@scope/pkg",
      version: "1.0.0-beta.1",
    });
    expect(parseSource("npm:@scope/pkg")).toEqual({ kind: "npm", name: "@scope/pkg" });
  });

  it("rejects invalid names", () => {
    expect(() => parseSource("npm:Bad Name")).toThrow(SourceError);
    expect(() => parseSource("npm:")).toThrow("npm 包名不对");
  });

  it("rejects version ranges and partial versions", () => {
    expect(() => parseSource("npm:pkg@^1.0.0")).toThrow("不能写范围");
    expect(() => parseSource("npm:pkg@1.2")).toThrow(SourceError);
    expect(() => parseSource("npm:pkg@latest")).toThrow(SourceError);
  });
});

describe("parseSource github", () => {
  it("parses a repo URL, trimming slashes and .git", () => {
    expect(parseSource("https://github.com/owner/repo")).toEqual({
      kind: "github",
      owner: "owner",
      repo: "repo",
    });
    expect(parseSource("https://github.com/owner/repo.git/")).toEqual({
      kind: "github",
      owner: "owner",
      repo: "repo",
    });
    expect(parseSource("https://GitHub.com/owner/repo")).toMatchObject({ owner: "owner" });
  });

  it("parses /tree/<ref>/<subdir>", () => {
    expect(parseSource("https://github.com/o/r/tree/main/packages/x")).toEqual({
      kind: "github",
      owner: "o",
      repo: "r",
      ref: "main",
      subdir: "packages/x",
    });
    expect(parseSource("https://github.com/o/r/tree/v1")).toEqual({
      kind: "github",
      owner: "o",
      repo: "r",
      ref: "v1",
    });
  });

  it("parses the github: shorthand with an optional @ref", () => {
    expect(parseSource("github:o/r")).toEqual({ kind: "github", owner: "o", repo: "r" });
    expect(parseSource("github:o/r@abc123")).toEqual({
      kind: "github",
      owner: "o",
      repo: "r",
      ref: "abc123",
    });
  });

  it("rejects non-URL input, other hosts and http", () => {
    expect(() => parseSource("not a url")).toThrow("GitHub 仓库地址");
    expect(() => parseSource("https://gitlab.com/o/r")).toThrow("只支持 https://github.com/");
    expect(() => parseSource("http://github.com/o/r")).toThrow("只支持 https://github.com/");
  });

  it("rejects query strings and fragments", () => {
    expect(() => parseSource("https://github.com/o/r?x=1")).toThrow("不要带");
    expect(() => parseSource("https://github.com/o/r#readme")).toThrow("不要带");
  });

  it("rejects missing or malformed owner/repo", () => {
    expect(() => parseSource("github:onlyowner")).toThrow("看不懂");
    expect(() => parseSource("github:o/bad repo")).toThrow("看不懂");
    expect(() => parseSource("github:")).toThrow("看不懂");
  });

  it("rejects unsupported path markers and dot segments", () => {
    expect(() => parseSource("https://github.com/o/r/blob/main/x")).toThrow("/tree/");
    expect(() => parseSource("github:o/r/tree/main/../x")).toThrow("不能有 . 或 ..");
    expect(() => parseSource("github:o/r/tree/main/./x")).toThrow("不能有 . 或 ..");
  });
});

describe("describeResolved", () => {
  it("describes github sources with and without subdir", () => {
    expect(
      describeResolved({ kind: "github", repo: "o/r", commit: "abc", url: "u" } as never),
    ).toBe("GitHub o/r@abc");
    expect(
      describeResolved({
        kind: "github",
        repo: "o/r",
        commit: "abc",
        subdir: "p",
        url: "u",
      } as never),
    ).toBe("GitHub o/r@abc（子目录 p）");
  });

  it("describes npm sources with a truncated integrity", () => {
    expect(
      describeResolved({
        kind: "npm",
        name: "pkg",
        version: "1.0.0",
        integrity: "sha512-0123456789012345678901234567890",
        tarball: "t",
      } as never),
    ).toBe("npm pkg@1.0.0（sha512-01234567890123456…）");
  });
});
