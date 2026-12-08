import { describe, expect, it } from "vitest";
import {
  MALFORMED_STREAMING_FRAGMENT_ERROR_MESSAGE,
  extractLeadingHttpStatus,
  formatRawAssistantErrorForUi,
  isCloudflareOrHtmlErrorPage,
  isGenericProviderInternalError,
  parseApiErrorInfo,
  parseApiErrorPayload,
} from "./assistant-error-format.js";

const htmlPage = "<html><body>Cloudflare Bad Gateway</body></html>";

describe("parseApiErrorPayload", () => {
  it("parses typed and nested error payloads", () => {
    expect(parseApiErrorPayload('{"type":"error","message":"x"}')).toEqual({
      type: "error",
      message: "x",
    });
    expect(parseApiErrorPayload('{"error":{"message":"boom"}}')).toEqual({
      error: { message: "boom" },
    });
  });

  it("parses flat error payloads and request ids", () => {
    expect(parseApiErrorPayload('{"error":"insufficient_balance","message":"m"}')).not.toBeNull();
    expect(parseApiErrorPayload('{"request_id":"abc"}')).not.toBeNull();
  });

  it("strips known provider prefixes", () => {
    expect(parseApiErrorPayload('Anthropic error: {"type":"error"}')).toEqual({ type: "error" });
    expect(parseApiErrorPayload('API Error 429 - {"type":"error"}')).toEqual({ type: "error" });
  });

  it("returns null for non-error, invalid and empty input", () => {
    expect(parseApiErrorPayload('{"ok":true}')).toBeNull();
    expect(parseApiErrorPayload("{not json}")).toBeNull();
    expect(parseApiErrorPayload("[]")).toBeNull();
    expect(parseApiErrorPayload("   ")).toBeNull();
    expect(parseApiErrorPayload(undefined)).toBeNull();
  });
});

describe("extractLeadingHttpStatus", () => {
  it("extracts the code and remaining text", () => {
    expect(extractLeadingHttpStatus("502 Bad Gateway")).toEqual({ code: 502, rest: "Bad Gateway" });
    expect(extractLeadingHttpStatus("HTTP 429: slow down")).toEqual({
      code: 429,
      rest: "slow down",
    });
    expect(extractLeadingHttpStatus("503")).toEqual({ code: 503, rest: "" });
  });

  it("returns null without a leading status", () => {
    expect(extractLeadingHttpStatus("oops 500")).toBeNull();
    expect(extractLeadingHttpStatus("")).toBeNull();
  });
});

describe("isCloudflareOrHtmlErrorPage", () => {
  it("detects standalone HTML error pages", () => {
    expect(isCloudflareOrHtmlErrorPage(htmlPage)).toBe(true);
  });

  it("detects Cloudflare-specific status codes", () => {
    expect(isCloudflareOrHtmlErrorPage("522 connection timed out")).toBe(true);
    expect(isCloudflareOrHtmlErrorPage("530")).toBe(true);
  });

  it("detects 5xx responses carrying an HTML body", () => {
    expect(isCloudflareOrHtmlErrorPage("502 <html><body>oops</body></html>")).toBe(true);
  });

  it("rejects ordinary errors, empty input and non-5xx codes", () => {
    expect(isCloudflareOrHtmlErrorPage("")).toBe(false);
    expect(isCloudflareOrHtmlErrorPage("500 internal error")).toBe(false);
    expect(isCloudflareOrHtmlErrorPage("404 <html>x</html>")).toBe(false);
    expect(isCloudflareOrHtmlErrorPage("<html><body>hello</body></html>")).toBe(false);
  });
});

describe("isGenericProviderInternalError", () => {
  it("requires the generic message plus a help link or request id", () => {
    const base = "An error occurred while processing your request.";
    expect(isGenericProviderInternalError(`${base} See help.openai.com`)).toBe(true);
    expect(isGenericProviderInternalError(`${base} request ID: req_abc12345`)).toBe(true);
    expect(isGenericProviderInternalError(base)).toBe(false);
    expect(isGenericProviderInternalError("")).toBe(false);
  });
});

describe("parseApiErrorInfo", () => {
  it("extracts http code, nested type, message and request id", () => {
    expect(
      parseApiErrorInfo('429 {"error":{"type":"rate_limit","message":"slow"},"request_id":"r1"}'),
    ).toEqual({ httpCode: "429", type: "rate_limit", message: "slow", requestId: "r1" });
  });

  it("falls back to error.code and top-level fields", () => {
    expect(parseApiErrorInfo('{"error":{"code":"c1","message":"m"}}')).toMatchObject({
      type: "c1",
      message: "m",
    });
    expect(parseApiErrorInfo('{"type":"error","message":"top"}')).toMatchObject({
      type: "error",
      message: "top",
    });
  });

  it("handles flat string errors and non-payload input", () => {
    expect(parseApiErrorInfo('{"error":"insufficient_balance","message":"m"}')).toMatchObject({
      type: "insufficient_balance",
      message: "m",
    });
    expect(parseApiErrorInfo("plain text")).toBeNull();
    expect(parseApiErrorInfo(undefined)).toBeNull();
  });
});

describe("formatRawAssistantErrorForUi", () => {
  it("handles empty and malformed-stream errors", () => {
    expect(formatRawAssistantErrorForUi("  ")).toBe("LLM request failed with an unknown error.");
    expect(formatRawAssistantErrorForUi(undefined)).toBe(
      "LLM request failed with an unknown error.",
    );
    expect(formatRawAssistantErrorForUi(MALFORMED_STREAMING_FRAGMENT_ERROR_MESSAGE)).toBe(
      "LLM streaming response contained a malformed fragment. Please try again.",
    );
  });

  it("maps generic provider internal errors", () => {
    expect(
      formatRawAssistantErrorForUi(
        "An error occurred while processing your request. request id: req_abc12345",
      ),
    ).toBe("The AI service returned an internal error. Please try again in a moment.");
  });

  it("maps HTML challenge pages with and without a status", () => {
    expect(formatRawAssistantErrorForUi("522 timed out")).toBe(
      "The AI service is temporarily unavailable (HTTP 522). Please try again in a moment.",
    );
    expect(formatRawAssistantErrorForUi(htmlPage)).toContain("HTML error page");
  });

  it("formats plain HTTP status text", () => {
    expect(formatRawAssistantErrorForUi("401 Unauthorized")).toBe("HTTP 401: Unauthorized");
  });

  it("formats structured API errors", () => {
    expect(
      formatRawAssistantErrorForUi('429 {"error":{"type":"rate_limit","message":"slow down"}}'),
    ).toBe("HTTP 429 rate_limit: slow down");
    expect(formatRawAssistantErrorForUi('{"type":"error","message":"bad"}')).toBe(
      "LLM error error: bad",
    );
  });

  it("passes short text through and truncates long text", () => {
    expect(formatRawAssistantErrorForUi("  something broke ")).toBe("something broke");
    const long = "x".repeat(700);
    const out = formatRawAssistantErrorForUi(long);
    expect(out).toBe(`${"x".repeat(600)}…`);
  });
});
