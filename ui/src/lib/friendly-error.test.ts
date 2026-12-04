/* @vitest-environment jsdom */

// K6-17 friendly-error: TDD contract for the pure error-message mapping from
// laolao-desensitize.js (super-pinkie main, 350 lines).
import { describe, expect, it } from "vitest";
import { friendlyRewriteError } from "./friendly-error.ts";

describe("friendlyRewriteError", () => {
  it("maps upstream model errors with their status code", () => {
    expect(friendlyRewriteError("上游模型响应异常 (429)")).toBe(
      "上游模型出错了（429），可以换个模型或稍后再试",
    );
  });

  it("maps timeout / network errors to Chinese guidance", () => {
    expect(friendlyRewriteError("Error: timeout after 30s")).toBe("网关没有及时回应，请稍后再试");
    expect(friendlyRewriteError("Timed out")).toBe("网关没有及时回应，请稍后再试");
    expect(friendlyRewriteError("超时")).toBe("网关没有及时回应，请稍后再试");
    expect(friendlyRewriteError("fetch failed")).toBe("还没连上网关，请稍后再试");
    expect(friendlyRewriteError("ECONNRESET")).toBe("还没连上网关，请稍后再试");
  });

  it("passes through plain Chinese messages without stack traces", () => {
    expect(friendlyRewriteError("改写词库没有这个词")).toBe("改写词库没有这个词");
  });

  it("hides stack traces and brace-heavy payloads behind the generic fallback", () => {
    expect(friendlyRewriteError("错误\n    at Object.<anonymous> (x.js:1:1)")).toBe(
      "改写没有完成，请稍后再试",
    );
    expect(friendlyRewriteError('{"error":"出错了"}')).toBe("改写没有完成，请稍后再试");
  });

  it("falls back for empty / non-Chinese unknown errors", () => {
    expect(friendlyRewriteError("")).toBe("改写没有完成，请稍后再试");
    expect(friendlyRewriteError("Something went wrong")).toBe("改写没有完成，请稍后再试");
    expect(friendlyRewriteError(null)).toBe("改写没有完成，请稍后再试");
  });
});
