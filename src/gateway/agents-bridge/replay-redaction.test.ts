import { describe, expect, it } from "vitest";
import {
  CREDENTIAL_TOKEN_KEY,
  NON_CREDENTIAL_TOKEN_KEYS,
  SENSITIVE_KEY,
  inspectRecord,
  isSensitiveField,
  replayJsonlRecording,
  validateJsonlRecording,
} from "./replay-redaction.ts";

describe("agents-bridge recording redaction validator (K8 §3.6 S4)", () => {
  it.each([
    ["/mnt/c/Users/fixture/private/file.txt", "personal-path"],
    ["/c/Users/fixture/private/file.txt", "personal-path"],
    [String.raw`~\fixtures\settings.json`, "personal-path"],
    ["~/文档/fixture.txt", "personal-path"],
    ["file:///Users/Fixture%20Person/doc.md", "personal-path"],
    [String.raw`log: {"cwd":"\/Users\/fixture\/work"}`, "personal-path"],
    ["AIza" + "SyntheticFixture".repeat(2), "credential-like-value"],
    ["Authorization: Bearer synthetic-opaque-fixture-000000", "credential-like-value"],
    [{ oauthToken: "synthetic" }, "sensitive-key"],
  ])("rejects a synthetic unsafe recording (%#)", (sample, reason) => {
    const report = validateJsonlRecording(JSON.stringify({ payload: sample }));
    expect(report.ok).toBe(false);
    expect(report.findings).toEqual([expect.objectContaining({ reason })]);
  });

  it("preserves token counters, safe placeholders, and ordinary percent-encoded URLs", () => {
    const sample = {
      tokenUsage: { inputTokens: 1, totalTokens: 2 },
      outputTokens: 1,
      output: "read <HOME>/doc.txt or https://example.test/draft%20copy",
      note: "a ~ b",
    };
    const record = JSON.stringify(sample);
    expect(validateJsonlRecording(record)).toMatchObject({ ok: true, findings: [] });
    expect(replayJsonlRecording(record)).toEqual([sample]);
  });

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
        nested: { secret: "do-not-log-either" },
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

  it("rejects credential-shaped strings in nested arrays and at the root", () => {
    const credentials = [
      `sk-${"a".repeat(20)}`,
      `ghp_${"b".repeat(20)}`,
      `xoxb-${"c".repeat(12)}`,
      "-----BEGIN PRIVATE KEY-----",
      `eyJ${"d".repeat(10)}.${"e".repeat(10)}.${"f".repeat(10)}`,
    ];

    for (const credential of credentials) {
      for (const [value, path] of [
        [{ events: [[credential]] }, "$.events[0][0]"],
        [{ message: credential }, "$.message"],
        [credential, "$"],
      ] as const) {
        const jsonl = JSON.stringify(value);
        expect(validateJsonlRecording(jsonl)).toEqual({
          lines: 1,
          findings: [{ line: 1, path, reason: "credential-like-value" }],
          ok: false,
        });
        expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
      }
    }
  });

  it("preserves clean array contents and reports the right line for unsafe ones", () => {
    const safe = { events: ["ordinary text", ["<HOME>/project", { inputTokens: 3 }]] };
    expect(validateJsonlRecording(JSON.stringify(safe))).toEqual({
      lines: 1,
      findings: [],
      ok: true,
    });
    expect(replayJsonlRecording(JSON.stringify(safe))).toEqual([safe]);

    const unsafe = { events: ["ordinary text", `sk-${"a".repeat(20)}`] };
    const jsonl = [JSON.stringify(safe), JSON.stringify(unsafe)].join("\n");
    expect(validateJsonlRecording(jsonl)).toEqual({
      lines: 2,
      findings: [{ line: 2, path: "$.events[1]", reason: "credential-like-value" }],
      ok: false,
    });
    expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
  });

  it("walks arrays and nested objects", () => {
    const findings = inspectRecord(
      { events: [{ id: 1, headers: { Authorization: "[REDACTED_TOKEN]" } }] },
      "$",
      [],
      7,
    );
    expect(findings.some((finding) => finding.path === "$.events[0].headers.Authorization")).toBe(
      true,
    );
    expect(findings.every((finding) => finding.line === 7)).toBe(true);
  });
});

describe("agents-bridge recording redaction validator: personal paths (K8-6)", () => {
  it("flags a macOS home path", () => {
    const findings = inspectRecord({ cwd: "/Users/alice/work/repo" }, "$", [], 1);
    expect(findings).toEqual([{ line: 1, path: "$.cwd", reason: "personal-path" }]);
  });

  it("flags a macOS home path behind a file:// URI", () => {
    const findings = inspectRecord({ uri: "file:///Users/alice/doc.md" }, "$", [], 1);
    expect(findings).toEqual([{ line: 1, path: "$.uri", reason: "personal-path" }]);
  });

  it("flags a Linux home path", () => {
    const findings = inspectRecord({ path: "/home/bob/.config/app.json" }, "$", [], 1);
    expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
  });

  it("flags Windows user-profile paths in backslash and forward-slash form", () => {
    for (const value of [
      "C:\\Users\\Carol\\Documents\\secret.txt",
      "C:/Users/carol/project/file.ts",
      "D:\\Users\\dev\\a.txt",
    ]) {
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
    }
  });

  it("flags Windows user-profile paths behind a file:// URI", () => {
    const findings = inspectRecord({ uri: "file:///C:/Users/Alice/foo.txt" }, "$", [], 1);
    expect(findings).toEqual([{ line: 1, path: "$.uri", reason: "personal-path" }]);
  });

  it("flags tilde-relative home paths", () => {
    for (const value of ["~/.openclaw/openclaw.json", "~/Desktop/key.txt"]) {
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
    }
  });

  it("flags a personal path embedded inside a log message", () => {
    const findings = inspectRecord({ message: "ran cat /Users/alice/a.txt" }, "$", [], 1);
    expect(findings).toEqual([{ line: 1, path: "$.message", reason: "personal-path" }]);
  });

  it("flags a personal path nested inside arrays and objects", () => {
    const findings = inspectRecord(
      { command: { argv: ["cat", "/Users/alice/notes.txt"] } },
      "$",
      [],
      1,
    );
    expect(findings).toEqual([{ line: 1, path: "$.command.argv[1]", reason: "personal-path" }]);
  });

  it("does not flag redacted placeholders, workdir-relative, or common system paths", () => {
    for (const value of [
      "<HOME>/project",
      "<WORKDIR>/src/app.ts",
      "src/gateway/index.ts",
      "~10ms",
      "a ~ b",
      "/tmp/scratch-file.txt",
      "/var/log/app.log",
    ]) {
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([]);
    }
  });

  it("keeps token-usage counters clean of findings (regression)", () => {
    const jsonl = JSON.stringify({
      kind: "approval",
      threadId: "t1",
      tokenUsage: { input: 3, output: 2 },
      inputTokens: 12,
      outputTokens: 5,
      tokensUsed: 17,
      tokenCount: 17,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 17,
      turnTokenUsage: { input: 3, output: 2 },
    });
    expect(validateJsonlRecording(jsonl)).toEqual({ lines: 1, findings: [], ok: true });
  });

  it("validateJsonlRecording reports personal-path findings and replayJsonlRecording throws", () => {
    const jsonl = JSON.stringify({ kind: "tool", threadId: "t1", cwd: "/Users/alice/work/repo" });
    const report = validateJsonlRecording(jsonl);
    expect(report.ok).toBe(false);
    expect(report.findings).toEqual([{ line: 1, path: "$.cwd", reason: "personal-path" }]);
    expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
  });

  // [kreview2] regression: Windows drive paths with intermediate subpaths
  // before `Users`, and JSON-escaped double-backslash separators, must still
  // be flagged. `String.fromCharCode(92)` makes the single-vs-double
  // backslash character counts in each fixture unambiguous.
  describe("[kreview2] Windows intermediate subpaths and escaped backslashes", () => {
    const BS = String.fromCharCode(92); // single backslash char: \
    const BS2 = BS + BS; // two literal backslash chars: \\

    it("flags an intermediate subpath between the drive letter and Users (single backslash)", () => {
      const value = `F:${BS}profiles${BS}Users${BS}alice${BS}work`;
      expect(value).toBe("F:\\profiles\\Users\\alice\\work");
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
    });

    it("flags an intermediate subpath between the drive letter and Users (forward slash)", () => {
      const value = "F:/profiles/Users/bob/work";
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
    });

    it("flags a drive path with two consecutive literal backslash separators", () => {
      const value = `C:${BS2}Users${BS2}alice${BS2}file`;
      expect(value).toBe("C:\\\\Users\\\\alice\\\\file");
      expect(value.includes(BS2)).toBe(true);
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
    });

    it("flags an intermediate subpath combined with two consecutive literal backslash separators", () => {
      const value = `F:${BS2}profiles${BS2}Users${BS2}alice${BS2}work`;
      expect(value).toBe("F:\\\\profiles\\\\Users\\\\alice\\\\work");
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
    });

    it("flags a bare double-backslash Users path without a drive letter", () => {
      const value = `${BS2}Users${BS2}alice${BS2}work`;
      expect(value).toBe("\\\\Users\\\\alice\\\\work");
      const findings = inspectRecord({ path: value }, "$", [], 1);
      expect(findings).toEqual([{ line: 1, path: "$.path", reason: "personal-path" }]);
    });

    it("does not flag a benign Windows subpath without Users (single or double backslash)", () => {
      const singleBackslash = `F:${BS}profiles${BS}projects${BS}work`;
      expect(singleBackslash).toBe("F:\\profiles\\projects\\work");
      const doubleBackslash = `F:${BS2}profiles${BS2}projects${BS2}work`;
      expect(doubleBackslash).toBe("F:\\\\profiles\\\\projects\\\\work");
      for (const value of [singleBackslash, doubleBackslash]) {
        const findings = inspectRecord({ path: value }, "$", [], 1);
        expect(findings).toEqual([]);
      }
    });
  });
});

describe("agents-bridge JSONL redaction boundary: escaped recordings", () => {
  const profilePaths = [
    "C:/Users/fixture/docs",
    String.raw`E:\Users\fixture\docs`,
    String.raw`F:\\Users\\fixture\\docs`,
    "file:///Z:/Users/fixture/docs",
    "file://localhost/Users/alice/doc.md",
    "file://localhost/C:/Users/alice/doc.md",
    "/Users/样本/Documents",
    "file:///home/δοκιμή/project",
  ];

  it.each(profilePaths)("refuses a serialized nested profile path: %s", (profile) => {
    const payload = JSON.stringify({ files: [{ profile }] }).replaceAll("/", "\\/");
    const jsonl = JSON.stringify({ event: { payload } });
    expect(validateJsonlRecording(jsonl)).toEqual({
      ok: false,
      lines: 1,
      findings: [{ line: 1, path: "$.event.payload.files[0].profile", reason: "personal-path" }],
    });
    expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
  });

  it.each([
    "refresh_token",
    "access-token",
    "session-token-value",
    "Authorization",
    "privateKey",
    "api-key",
    "cookie",
  ])("refuses credential field %s even when a tool result is serialized JSON", (key) => {
    const payload = JSON.stringify([{ [key]: "synthetic fixture" }]);
    const jsonl = [JSON.stringify({ kind: "meta" }), JSON.stringify({ payload })].join("\n");
    expect(validateJsonlRecording(jsonl)).toEqual({
      ok: false,
      lines: 2,
      findings: [{ line: 2, path: "$.payload[0]." + key, reason: "sensitive-key" }],
    });
    expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
  });

  it("checks the decoded path when a field contains a single JSON string literal", () => {
    const payload = JSON.stringify("/home/样本/work").replaceAll("/", "\\/");
    const jsonl = JSON.stringify({ payload });
    expect(validateJsonlRecording(jsonl).findings).toEqual([
      { line: 1, path: "$.payload", reason: "personal-path" },
    ]);
    expect(() => replayJsonlRecording(jsonl)).toThrow(/redaction validation/);
  });

  it("preserves serialized synthetic tool output, counters and placeholders on replay", () => {
    const records = [
      { kind: "meta", provider: "fixture" },
      { kind: "tool", payload: JSON.stringify({ files: ["<HOME>/note"], inputTokens: 2 }) },
      { kind: "result", text: "{plain log, not JSON}", publicKey: "fixture-id" },
    ];
    const jsonl = records.map((record) => JSON.stringify(record)).join("\r\n") + "\r\n";
    expect(validateJsonlRecording(jsonl)).toEqual({ lines: 3, findings: [], ok: true });
    expect(replayJsonlRecording(jsonl)).toEqual(records);
  });
});
