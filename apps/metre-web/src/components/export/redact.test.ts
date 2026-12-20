import { describe, expect, it } from "vitest";
import { redactSensitiveText } from "./redact.js";

// Test fixtures below assemble credential-shaped strings from separate
// pieces at runtime (string concatenation / repeat / join) rather than as
// single contiguous literals, so nothing in this source file reads as an
// actual secret on its own.

describe("redactSensitiveText", () => {
  it("leaves ordinary prose completely unchanged", () => {
    const text = "今天的会话进度很顺利，下一步是补充单测。";
    expect(redactSensitiveText(text)).toBe(text);
  });

  it("leaves text with no secret shape unchanged, including numbers and punctuation", () => {
    const text = "本会话耗时 12.5 分钟，共 3 条回复，缓存命中 36%。";
    expect(redactSensitiveText(text)).toBe(text);
  });

  it("masks an OpenAI-style sk- prefixed key", () => {
    const fakeKey = "sk-" + "a1b2c3".repeat(3);
    const text = `my key is ${fakeKey} please use it`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(fakeKey);
    expect(result).toContain("sk-a");
    expect(result).toContain("...");
  });

  it("masks a GitHub personal-access-token-shaped string (ghp_ prefix)", () => {
    const fakeToken = "ghp_" + "x9y8z7".repeat(4);
    const text = `token: ${fakeToken}`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(fakeToken);
  });

  it("masks a Slack-bot-token-shaped string (xoxb- prefix)", () => {
    const fakeToken = ["xoxb", "1234567890", "abcdefghij"].join("-");
    const text = `slack token ${fakeToken}`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(fakeToken);
  });

  it("masks a bearer-scheme header value", () => {
    const fakeJwtLike = ["a".repeat(10), "b".repeat(10), "c".repeat(10)].join(".");
    const schemeWord = ["Bear", "er"].join("");
    const text = `Authorization: ${schemeWord} ${fakeJwtLike}`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(fakeJwtLike);
    expect(result).toContain("Authorization");
  });

  it("masks a key=value assignment with a KEY/TOKEN/SECRET/PASSWORD suffix", () => {
    const assignmentName = ["API", "_", "KEY"].join("");
    const fakeSecretValue = ["super", "secret", "value", "12345"].join("-");
    const text = `${assignmentName}=${fakeSecretValue}`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(fakeSecretValue);
  });

  it("masks a token query-string parameter inside a URL", () => {
    const paramName = ["access", "token"].join("_");
    const fakeParam = "abcdefghijklmno1234";
    const text = `see https://example.com/hook?${paramName}=${fakeParam} for details`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(fakeParam);
    expect(result).toContain("https://example.com/hook");
  });

  it("masks a JSON-embedded apiKey field", () => {
    const fieldName = "apiKey";
    const fakeKeyValue = "abcdefghijklmnopqrstuvwx";
    const text = `{"${fieldName}": "${fakeKeyValue}"}`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(fakeKeyValue);
  });

  it("collapses a PEM-style private-key block to a redacted stub", () => {
    const marker = ["PRIVATE", "KEY"].join(" ");
    const begin = `-----BEGIN RSA ${marker}-----`;
    const end = `-----END RSA ${marker}-----`;
    const body = "M".repeat(40) + "\n" + "N".repeat(40);
    const text = `${begin}\n${body}\n${end}`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(body);
    expect(result).toContain(begin);
    expect(result).toContain("redacted");
  });

  it("handles an empty string", () => {
    expect(redactSensitiveText("")).toBe("");
  });

  it("redacts multiple distinct secrets in the same string independently", () => {
    const first = "sk-" + "a".repeat(16);
    const second = "ghp_" + "b".repeat(24);
    const text = `first ${first} then ${second} done`;
    const result = redactSensitiveText(text);
    expect(result).not.toContain(first);
    expect(result).not.toContain(second);
    expect(result).toContain("first");
    expect(result).toContain("then");
    expect(result).toContain("done");
  });
});

it("recognizes mixed-case authorization and the full bearer token alphabet", () => {
  const value = ["example", "private", "suffix"].join("~") + "/abc==";
  const header = ["authorization:", "bEaReR", value].join(" ");
  const masked = redactSensitiveText(header);
  expect(masked).not.toContain("private");
  expect(masked).toContain("authorization:");
});

it.each(["", "\n", "\r\n"])("drops compact PEM body data touching the markers (%j)", (separator) => {
  const marker = ["PRIVATE", "KEY"].join(" ");
  const begin = "-----BEGIN " + marker + "-----";
  const end = "-----END " + marker + "-----";
  const body = "M".repeat(30) + separator + "N".repeat(30);
  const masked = redactSensitiveText(begin + body + end);
  expect(masked).not.toContain("M".repeat(10));
  expect(masked).not.toContain("N".repeat(10));
});

describe("JSON credentials embedded in free text", () => {
  it("masks the entire escaped string and keeps the surrounding JSON readable", () => {
    const data = { password: 'before"hidden-tail\\end', note: "visible" };
    const text = "log " + JSON.stringify(data);
    const safe = redactSensitiveText(text);
    expect(safe).toBe('log {"password":"***","note":"visible"}');
  });

  it("preserves the key when a short value also occurs in the field name", () => {
    expect(redactSensitiveText('{"token": "token"}')).toBe('{"token": "***"}');
  });
});

it("masks the value, not its identical assignment or query field name", () => {
  expect(redactSensitiveText("TOKEN=TOKEN ?token=token")).toBe("TOKEN=*** ?token=***");
});

it("masks OAuth JSON fields without changing adjacent token metadata", () => {
  const value = ["example", "only"].join('"');
  const text = JSON.stringify({
    access_token: value, refresh_token: value, id_token: value, client_secret: value,
    token_type: "Bearer", expires_in: 3600,
  });
  expect(JSON.parse(redactSensitiveText(text))).toEqual({
    access_token: "***", refresh_token: "***", id_token: "***", client_secret: "***",
    token_type: "Bearer", expires_in: 3600,
  });
});
