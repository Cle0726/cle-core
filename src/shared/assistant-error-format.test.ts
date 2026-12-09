// Assistant error format tests cover payload parsing, HTML-page detection, and UI formatting.
import { describe, expect, it } from "vitest";
import {
  extractLeadingHttpStatus,
  formatRawAssistantErrorForUi,
  isCloudflareOrHtmlErrorPage,
  isGenericProviderInternalError,
  MALFORMED_STREAMING_FRAGMENT_ERROR_MESSAGE,
  parseApiErrorInfo,
  parseApiErrorPayload,
} from "./assistant-error-format.js";

describe("parseApiErrorPayload", () => {
  it("parses typed error payloads", () => {
    expect(parseApiErrorPayload('{"type":"error","message":"x"}')).toEqual({
      type: "error",
      message: "x",
    });
  });

  it("parses payloads with a provider prefix", () => {
    expect(parseApiErrorPayload('OpenAI error 429: {"error":{"message":"slow down"}}')).toEqual({
      error: { message: "slow down" },
    });
  });

  it("accepts request ids and flat error strings with a message", () => {
    expect(parseApiErrorPayload('{"request_id":"r1"}')).not.toBeNull();
    expect(parseApiErrorPayload('{"error":"insufficient_balance","message":"m"}')).not.toBeNull();
  });

  it.each([undefined, "", "   ", "not json", "{broken", '{"foo":1}', "[1]", '{"error":"x"}'])(
    "returns null for %j",
    (raw) => {
      expect(parseApiErrorPayload(raw)).toBeNull();
    },
  );
});

describe("extractLeadingHttpStatus", () => {
  it("extracts the code and remaining text", () => {
    expect(extractLeadingHttpStatus("502 Bad Gateway")).toEqual({ code: 502, rest: "Bad Gateway" });
    expect(extractLeadingHttpStatus("HTTP 429: slow")).toEqual({ code: 429, rest: "slow" });
    expect(extractLeadingHttpStatus("500")).toEqual({ code: 500, rest: "" });
  });

  it("returns null without a leading three-digit code", () => {
    expect(extractLeadingHttpStatus("error 500")).toBeNull();
    expect(extractLeadingHttpStatus("5000 x")).toBeNull();
  });
});

describe("isCloudflareOrHtmlErrorPage", () => {
  it("detects standalone HTML challenge pages", () => {
    expect(
      isCloudflareOrHtmlErrorPage("<!DOCTYPE html><html>Attention Required! | Cloudflare</html>"),
    ).toBe(true);
  });

  it("detects Cloudflare edge status codes and 5xx HTML bodies", () => {
    expect(isCloudflareOrHtmlErrorPage("522 connection timed out")).toBe(true);
    expect(isCloudflareOrHtmlErrorPage("503 <html><body>x</body></html>")).toBe(true);
  });

  it("does not flag ordinary errors", () => {
    expect(isCloudflareOrHtmlErrorPage("")).toBe(false);
    expect(isCloudflareOrHtmlErrorPage("500 Internal Server Error")).toBe(false);
    expect(isCloudflareOrHtmlErrorPage("404 <html>x</html>")).toBe(false);
    expect(isCloudflareOrHtmlErrorPage("<html>plain page</html>")).toBe(false);
  });
});

describe("isGenericProviderInternalError", () => {
  it("requires the generic phrase plus a support hint", () => {
    const phrase = "An error occurred while processing your request.";
    expect(isGenericProviderInternalError(`${phrase} See help.openai.com`)).toBe(true);
    expect(isGenericProviderInternalError(`${phrase} request id: abc12345`)).toBe(true);
    expect(isGenericProviderInternalError(phrase)).toBe(false);
    expect(isGenericProviderInternalError("")).toBe(false);
  });
});

describe("parseApiErrorInfo", () => {
  it("extracts http code, nested type, message, and request id", () => {
    const raw = '429 {"request_id":"req_1","error":{"type":"rate_limit","message":"slow"}}';
    expect(parseApiErrorInfo(raw)).toEqual({
      httpCode: "429",
      type: "rate_limit",
      message: "slow",
      requestId: "req_1",
    });
  });

  it("falls back to error.code, then top-level fields and flat errors", () => {
    expect(parseApiErrorInfo('{"error":{"code":"c1","message":"m"}}')).toMatchObject({
      type: "c1",
      message: "m",
    });
    expect(parseApiErrorInfo('{"type":"error","message":"top"}')).toMatchObject({
      type: "error",
      message: "top",
    });
    expect(parseApiErrorInfo('{"error":"insufficient_balance","message":"m"}')).toMatchObject({
      type: "insufficient_balance",
      message: "m",
    });
  });

  it("returns null for empty or non-payload input", () => {
    expect(parseApiErrorInfo(undefined)).toBeNull();
    expect(parseApiErrorInfo("  ")).toBeNull();
    expect(parseApiErrorInfo("plain failure")).toBeNull();
  });
});

describe("formatRawAssistantErrorForUi", () => {
  it("handles empty and malformed-streaming errors", () => {
    expect(formatRawAssistantErrorForUi(undefined)).toBe(
      "LLM request failed with an unknown error.",
    );
    expect(formatRawAssistantErrorForUi(MALFORMED_STREAMING_FRAGMENT_ERROR_MESSAGE)).toBe(
      "LLM streaming response contained a malformed fragment. Please try again.",
    );
  });

  it("maps generic provider internal errors to a friendly message", () => {
    expect(
      formatRawAssistantErrorForUi(
        "An error occurred while processing your request. help.openai.com",
      ),
    ).toBe("The AI service returned an internal error. Please try again in a moment.");
  });

  it("explains HTML challenge pages, with and without a status", () => {
    expect(formatRawAssistantErrorForUi("522 timed out")).toBe(
      "The AI service is temporarily unavailable (HTTP 522). Please try again in a moment.",
    );
    expect(formatRawAssistantErrorForUi("<html>Attention Required! Cloudflare</html>")).toContain(
      "HTML error page",
    );
  });

  it("formats HTTP-prefixed plain text and JSON payload errors", () => {
    expect(formatRawAssistantErrorForUi("401 Unauthorized")).toBe("HTTP 401: Unauthorized");
    expect(
      formatRawAssistantErrorForUi('429 {"error":{"type":"rate_limit","message":"slow"}}'),
    ).toBe("HTTP 429 rate_limit: slow");
    expect(formatRawAssistantErrorForUi('{"error":{"message":"boom"}}')).toBe("LLM error: boom");
  });

  it("passes through short text and truncates very long text", () => {
    expect(formatRawAssistantErrorForUi("  plain failure ")).toBe("plain failure");
    const long = "x".repeat(700);
    const out = formatRawAssistantErrorForUi(long);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(601);
  });
});
