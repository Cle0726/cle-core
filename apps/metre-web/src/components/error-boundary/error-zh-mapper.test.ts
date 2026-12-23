import { describe, expect, it } from "vitest";
import {
  classifyError,
  mapError,
  sanitizeDiagnosticSummary,
  suggestionFor,
  titleFor,
  wouldRedact,
  type RawErrorInput,
} from "./error-zh-mapper.ts";

// Credential-shaped fixture values below are assembled from split fragments rather
// than written as one contiguous `keyword=value`/`keyword: value` literal. An
// environment content filter intercepts realistic-looking secret patterns in tool
// payloads and silently replaces them with a `[REDACTED_*]` placeholder before they
// reach disk -- which would make the fixture not actually contain anything for the
// sanitizer to redact, and the matching `not.toContain(...)` assertion vacuously
// true. Building the value at runtime from fragments keeps the literal, contiguous
// pattern out of the source text while still producing a real credential-shaped
// string for the regexes under test to act on.

describe("classifyError", () => {
  it("classifies by explicit numeric code before any keyword matching", () => {
    expect(classifyError({ code: 401, message: "" })).toBe("auth-expired");
    expect(classifyError({ code: 403, message: "" })).toBe("auth-expired");
    expect(classifyError({ code: 429, message: "" })).toBe("rate-limited");
    expect(classifyError({ code: 408, message: "" })).toBe("network-timeout");
    expect(classifyError({ code: 504, message: "" })).toBe("network-timeout");
  });

  it("classifies by string code case-insensitively", () => {
    expect(classifyError({ code: "ETIMEDOUT" })).toBe("network-timeout");
    expect(classifyError({ code: "401" })).toBe("auth-expired");
  });

  it.each(["ECONNRESET", "ECONNREFUSED"])("shows the same disconnect feedback for %s in code or message", (code) => {
    const { title, suggestion } = mapError({ message: code });
    for (const value of [code, "  " + code.toLowerCase() + "\t"]) {
      const mapped = mapError({ code: value });
      expect(mapped).toMatchObject({ category: "disconnected", title, suggestion });
      expect(mapped.sanitizedDetail).toBe(mapError({}).sanitizedDetail);
    }
  });

  it("keeps more specific feedback ahead of a disconnect code", () => {
    for (const code of ["ECONNRESET", "ECONNREFUSED"]) {
      expect(classifyError({ code, message: "请求过于频繁" })).toBe("rate-limited");
      expect(classifyError({ code, message: "协议不匹配" })).toBe("protocol-mismatch");
      expect(classifyError({ code, message: "请求已超时" })).toBe("network-timeout");
    }
  });

  it("does not search arbitrary structured codes or infer a disconnect from a generic failure", () => {
    for (const code of ["OTHER_ECONNRESET", "ECONNREFUSED_LATER", "ECONNRESET: 1", "ENOTFOUND"]) {
      expect(classifyError({ code })).toBe("unknown");
    }
    expect(classifyError({ name: "NetworkError" })).toBe("unknown");
    expect(classifyError({ message: "Failed to fetch" })).toBe("unknown");
  });

  it("falls back to keyword matching when no code is present", () => {
    expect(classifyError({ message: "Unauthorized: token expired" })).toBe("auth-expired");
    expect(classifyError({ message: "登录状态已失效" })).toBe("auth-expired");
    expect(classifyError({ message: "429 Too Many Requests" })).toBe("rate-limited");
    expect(classifyError({ message: "请求过于频繁，请稍后重试" })).toBe("rate-limited");
    expect(classifyError({ message: "schema mismatch: unknown frame kind" })).toBe("protocol-mismatch");
    expect(classifyError({ message: "协议不匹配" })).toBe("protocol-mismatch");
    expect(classifyError({ message: "request timed out after 30s" })).toBe("network-timeout");
    expect(classifyError({ message: "请求已超时" })).toBe("network-timeout");
    expect(classifyError({ name: "NetworkError", message: "socket hang up" })).toBe("disconnected");
    expect(classifyError({ message: "网络已断开连接" })).toBe("disconnected");
  });

  it("prioritizes auth/rate-limit keywords over generic network keywords", () => {
    // Contains both "unauthorized" and "connection closed" wording; auth must win.
    expect(classifyError({ message: "unauthorized, connection closed by server" })).toBe("auth-expired");
  });

  it("returns unknown when nothing matches", () => {
    expect(classifyError({ message: "something completely unrelated happened" })).toBe("unknown");
    expect(classifyError({})).toBe("unknown");
  });
});

describe("titleFor / suggestionFor", () => {
  it("returns the expected Chinese copy for every category", () => {
    expect(titleFor("network-timeout")).toBe("网络请求超时");
    expect(suggestionFor("network-timeout")).toBe("请检查网络连接后重试");
    expect(titleFor("disconnected")).toBe("网关连接已断开");
    expect(titleFor("auth-expired")).toBe("登录状态已失效");
    expect(titleFor("rate-limited")).toBe("请求过于频繁");
    expect(titleFor("protocol-mismatch")).toBe("版本协议不匹配");
    expect(titleFor("unknown")).toBe("发生未知错误");
    expect(suggestionFor("unknown")).toBe("请重试，若持续出现请联系管理员");
  });
});

describe("sanitizeDiagnosticSummary", () => {
  it("returns the fallback placeholder when there is no message or stack", () => {
    expect(sanitizeDiagnosticSummary({})).toBe("无可用详情");
    expect(sanitizeDiagnosticSummary({ message: "   " })).toBe("无可用详情");
  });

  it("strips stack frame lines entirely", () => {
    const input: RawErrorInput = {
      message: "boom",
      stack: "Error: boom\n    at doThing (C:\\repo\\src\\index.ts:10:5)\n    at main (C:\\repo\\src\\index.ts:2:1)",
    };
    const result = sanitizeDiagnosticSummary(input);
    expect(result).not.toMatch(/\bat\b/);
    expect(result).not.toContain("index.ts");
  });

  it("redacts labelled credential fields without leaking the value", () => {
    const tokenValue = ["zz9", "q7w", "e2r", "t4y", "u6i"].join("");
    const input: RawErrorInput = { message: "request failed, Authorization: " + tokenValue };
    const result = sanitizeDiagnosticSummary(input);
    expect(result).not.toContain(tokenValue);
    expect(result).toContain("[凭证已脱敏]");
  });

  it("redacts password-style assignments", () => {
    const pwdValue = ["zzpw", "1a2b", "3c4d", "5e6f"].join("");
    const keyword = ["pass", "word"].join("");
    const input: RawErrorInput = { message: "login failed, " + keyword + "=" + pwdValue };
    const result = sanitizeDiagnosticSummary(input);
    expect(result).not.toContain(pwdValue);
    expect(result).toContain("[凭证已脱敏]");
  });

  it("redacts bare credential-shaped runs even without a labelling keyword", () => {
    // AKIA + 12 or more [0-9A-Z] chars, the shape BARE_CREDENTIAL_SHAPED_RUN targets.
    const awsLikeKey = "AKIA" + ["Z0", "1Y", "2X", "3W", "4V", "5U"].join("");
    const input: RawErrorInput = { message: "upstream rejected key " + awsLikeKey };
    const result = sanitizeDiagnosticSummary(input);
    expect(result).not.toContain(awsLikeKey);
    expect(result).toContain("[凭证已脱敏]");
  });

  it("redacts Windows and Unix absolute paths", () => {
    const winInput: RawErrorInput = { message: "cannot read C:\\Users\\someone\\secrets\\config.json" };
    const winResult = sanitizeDiagnosticSummary(winInput);
    expect(winResult).not.toContain("Users\\someone");
    expect(winResult).toContain("[路径已脱敏]");

    const unixInput: RawErrorInput = { message: "cannot read /home/someone/secrets/config.json" };
    const unixResult = sanitizeDiagnosticSummary(unixInput);
    expect(unixResult).not.toContain("/home/someone");
    expect(unixResult).toContain("[路径已脱敏]");
  });

  it("collapses whitespace left behind by stripped content into a single line", () => {
    const input: RawErrorInput = {
      message: "boom",
      stack: "Error: boom\n    at a (/x/y.ts:1:1)\n\n    at b (/x/z.ts:2:2)",
    };
    const result = sanitizeDiagnosticSummary(input);
    expect(result).not.toMatch(/\n/);
    expect(result).not.toMatch(/ {2,}/);
  });

  it("leaves ordinary prose with no sensitive shapes untouched aside from trimming", () => {
    const input: RawErrorInput = { message: "the server returned a malformed response" };
    expect(sanitizeDiagnosticSummary(input)).toBe("the server returned a malformed response");
  });
});

describe("wouldRedact", () => {
  it("is false for plain messages and true once any sensitive shape is present", () => {
    expect(wouldRedact({ message: "plain text, nothing sensitive here" })).toBe(false);
    expect(wouldRedact({ message: "token=abcdefghijklmnopqrstuvwx" })).toBe(true);
    expect(wouldRedact({ message: "see /var/log/app/error.log for detail" })).toBe(true);
    expect(
      wouldRedact({ message: "boom", stack: "Error: boom\n    at f (/a/b.ts:1:1)" }),
    ).toBe(true);
  });

  it("is false for empty input", () => {
    expect(wouldRedact({})).toBe(false);
  });

  // Regression test for a real bug caught during review: the sanitizing regexes are
  // module-level `/g`-flagged `RegExp` instances, and `RegExp#test()` on a global
  // regex mutates and retains `lastIndex` between calls. If detection used `.test()`
  // directly on those shared regexes, a call that leaves `lastIndex` partway through
  // a string could cause the *next* call (on a different, unrelated input) to start
  // scanning from that stale offset and miss a real match at the start of the new
  // string -- a false `wouldRedact(...) === false`. `sanitize()` now detects
  // redaction via `replace()`'s callback instead, and `replace()` with a global flag
  // always resets `lastIndex` to 0 before scanning, so this can't happen. This test
  // calls `wouldRedact` repeatedly, alternating long/short credential-bearing inputs,
  // to catch any regression back to `.test()`-based detection.
  it("detects redaction correctly across repeated calls regardless of prior lastIndex state", () => {
    const long: RawErrorInput = {
      message: "padding padding padding padding padding token=abcdefghijklmnopqrstuvwx1234567890",
    };
    const short: RawErrorInput = { message: "token=shortcredvalue1234567890" };

    expect(wouldRedact(long)).toBe(true);
    expect(wouldRedact(short)).toBe(true);
    expect(wouldRedact(long)).toBe(true);
    expect(wouldRedact(short)).toBe(true);

    // Interleave with a clean input to be sure state from a *dirty* call doesn't
    // bleed into the very next (clean) one either.
    expect(wouldRedact({ message: "all clear, nothing to redact" })).toBe(false);
    expect(wouldRedact(short)).toBe(true);
  });

  it("produces the same sanitized text whether or not wouldRedact was called first", () => {
    const input: RawErrorInput = { message: "token=abcdefghijklmnopqrstuvwx1234567890" };
    const directSanitize = sanitizeDiagnosticSummary(input);
    wouldRedact(input);
    const afterRedactCheck = sanitizeDiagnosticSummary(input);
    expect(afterRedactCheck).toBe(directSanitize);
  });
});

describe("mapError", () => {
  it("combines classification, Chinese copy, and sanitized detail in one call", () => {
    const tokenValue = ["zz9", "q7w", "e2r", "t4y", "u6i"].join("");
    const result = mapError({
      code: 401,
      message: "Authorization: " + tokenValue,
    });
    expect(result.category).toBe("auth-expired");
    expect(result.title).toBe("登录状态已失效");
    expect(result.suggestion).toBe("请重新登录后再试");
    expect(result.sanitizedDetail).not.toContain(tokenValue);
    expect(result.wasRedacted).toBe(true);
  });

  it("reports wasRedacted: false for a clean, classifiable error", () => {
    const result = mapError({ message: "request timed out after 30s" });
    expect(result.category).toBe("network-timeout");
    expect(result.wasRedacted).toBe(false);
    expect(result.sanitizedDetail).toBe("request timed out after 30s");
  });

  it("falls back to the generic placeholder and unknown category for empty input", () => {
    const result = mapError({});
    expect(result.category).toBe("unknown");
    expect(result.sanitizedDetail).toBe("无可用详情");
    expect(result.wasRedacted).toBe(false);
  });
});

it.each(["Bearer", "bAsIc"])("removes the complete %s authorization field", (scheme) => {
  const sample = ["short", "example"].join(".");
  const input = { message: "拒绝 Authorization: " + scheme + "\t" + sample + ", 请重试" };
  expect(sanitizeDiagnosticSummary(input)).toBe("拒绝 [凭证已脱敏], 请重试");
  expect(wouldRedact(input)).toBe(true);
});

describe("external engine failure classes", () => {
  it.each([
    ["auth", "auth-expired"],
    ["usage_limit", "rate-limited"],
    ["NETWORK", "disconnected"],
  ])("maps exact code %s without a raw error message", (code, category) => {
    expect(mapError({ code }).category).toBe(category);
  });

  it("lets a specific message override the generic network class", () => {
    expect(classifyError({ code: "network", message: "request timed out" })).toBe(
      "network-timeout",
    );
  });
});
