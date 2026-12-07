import { describe, expect, it } from "vitest";
import {
  CREDENTIAL_TOKEN_KEY,
  NON_CREDENTIAL_TOKEN_KEYS,
  SENSITIVE_KEY,
  inspectRecord,
  isSensitiveField,
  redactPersonalPaths,
  replayJsonlRecording,
  validateJsonlRecording,
} from "./replay-redaction.ts";

describe("agents-bridge recording redaction validator (K8 §3.6 S4)", () => {
  it("matches real credential field names but keeps token-usage counters", () => {
    for (const key of ["apiKey", "access_token", "refreshToken", "authorization", "cookie"]) {
      expect(SENSITIVE_KEY.test(key) || CREDENTIAL_TOKEN_KEY.test(key)).toBe(true);
      expect(isSensitiveField(key)).toBe(true);
    }
    for (const key of NON_CREDENTIAL_TOKEN_KEYS) {
      expect(isSensitiveField(key)).toBe(false);
    }
    // The product's own regression: a bare `tokensUsed` must survive.
    expect(isSensitiveField("tokensUsed")).toBe(false);
    expect(isSensitiveField("turnTokenUsage")).toBe(false);
  });

  it("accepts a synthetic clean JSONL recording and replays every line", () => {
    const jsonl = [
      JSON.stringify({ kind: "item", threadId: "t1", itemId: "i1", phase: "start" }),
      JSON.stringify({ type: "meta", provider: "claude", inputTokens: 12, outputTokens: 5 }),
      JSON.stringify({
        kind: "approval",
        threadId: "t1",
        approvalId: "a1",
        status: "pending",
        tokenUsage: { input: 3, output: 2 },
      }),
    ].join("\n");

    const report = validateJsonlRecording(jsonl);
    expect(report).toEqual({ lines: 3, findings: [], ok: true });
    expect(replayJsonlRecording(jsonl)).toHaveLength(3);
  });

  it("reports credential-shaped keys and values with line and path", () => {
    const jsonl = [
      JSON.stringify({ kind: "item", threadId: "t1", ok: true }),
      JSON.stringify({
        kind: "tool",
        threadId: "t1",
        apiKey: "do-not-log",
        nested: { secret: "x" },
      }),
      JSON.stringify({ kind: "tool", threadId: "t1", note: "sk-abcdefghijklmnopqrst" }),
    ].join("\n");

    const report = validateJsonlRecording(jsonl);
    expect(report.ok).toBe(false);
    expect(
      report.findings.map((finding) => `${finding.line}:${finding.path}:${finding.reason}`),
    ).toEqual([
      "2:$.apiKey:sensitive-key",
      "2:$.nested.secret:sensitive-key",
      "3:$.note:credential-like-value",
    ]);
    expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
  });

  it("reports malformed JSONL lines without throwing", () => {
    const report = validateJsonlRecording(`${JSON.stringify({ kind: "item" })}\nnot-json\n`);
    expect(report.lines).toBe(2);
    expect(report.findings).toEqual([{ line: 2, path: "$", reason: "credential-like-value" }]);
  });

  it("walks arrays and nested objects", () => {
    const findings = inspectRecord(
      { events: [{ id: 1, headers: { Authorization: "Bearer x" } }] },
      "$",
      [],
      7,
    );
    expect(findings.some((finding) => finding.path === "$.events[0].headers.Authorization")).toBe(
      true,
    );
    expect(findings.every((finding) => finding.line === 7)).toBe(true);
  });

  it("rejects and redacts personal home paths, including escaped and nested strings", () => {
    const paths = [
      ["C:/Users/example/private/project/file.txt", "C:/Users/[redacted]/private/project/file.txt"],
      [String.raw`C:\Users\Jane Doe\file.txt`, String.raw`C:\Users\[redacted]\file.txt`],
      [String.raw`F:\profiles\Users\alice\work`, String.raw`F:\profiles\Users\[redacted]\work`],
      [String.raw`F:/profiles/Users/bob\work`, String.raw`F:/profiles/Users/[redacted]\work`],
      [String.raw`C:\\Users\\alice\\file`, String.raw`C:\\Users\\[redacted]\\file`],
      ["/Users/小明/work", "/Users/[redacted]/work"],
      ["/home/alice/work", "/home/[redacted]/work"],
      ["/home/alice", "/home/[redacted]"],
    ];
    for (const [input, expected] of paths) {
      const jsonl = JSON.stringify({ nested: [input] });
      expect(validateJsonlRecording(jsonl).findings).toEqual([
        { line: 1, path: "$.nested[0]", reason: "personal-path" },
      ]);
      expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
      expect(redactPersonalPaths(input)).toBe(expected);
      expect(validateJsonlRecording(JSON.stringify({ nested: [expected] })).ok).toBe(true);
    }
  });

  it("keeps non-personal paths and detects paths in top-level and multiple string values", () => {
    for (const path of [
      "/usr/local/bin",
      "/home",
      "/homebrew/alice",
      "C:/Program Files/app",
      "~/work",
    ]) {
      expect(redactPersonalPaths(path)).toBe(path);
      expect(validateJsonlRecording(JSON.stringify({ path })).ok).toBe(true);
    }
    expect(inspectRecord("/home/alice/work")).toEqual([
      { line: 0, path: "$", reason: "personal-path" },
    ]);
    expect(redactPersonalPaths("/home/alice/a and /Users/bob/b")).toBe(
      "/home/[redacted]/a and /Users/[redacted]/b",
    );
    expect(validateJsonlRecording(JSON.stringify({ "/home/alice/file": true })).findings).toEqual([
      { line: 1, path: "$./home/[redacted]/file", reason: "personal-path" },
    ]);
    const embedded = JSON.stringify({ path: String.raw`C:\Users\alice\file` });
    expect(validateJsonlRecording(JSON.stringify({ embedded })).ok).toBe(false);
    expect(JSON.parse(redactPersonalPaths(embedded))).toEqual({
      path: String.raw`C:\Users\[redacted]\file`,
    });
  });
});
