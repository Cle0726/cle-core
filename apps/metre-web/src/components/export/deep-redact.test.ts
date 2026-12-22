import { describe, expect, it } from "vitest";
import { deepRedactValue, USAGE_FIELD_NAMES } from "./deep-redact.js";
import { exportSessionAsJson } from "./session-export.js";

function fakeSecret(): string {
  return "sk-" + "a1b2c3".repeat(3);
}

describe("USAGE_FIELD_NAMES", () => {
  it("contains exactly the two known usage-accounting keys", () => {
    expect(Array.from(USAGE_FIELD_NAMES).toSorted()).toEqual(["tokenUsage", "turnTokenUsage"]);
  });
});

describe("deepRedactValue", () => {
  it("returns primitives other than strings unchanged", () => {
    expect(deepRedactValue(42)).toBe(42);
    expect(deepRedactValue(true)).toBe(true);
    expect(deepRedactValue(null)).toBe(null);
    expect(deepRedactValue(undefined)).toBe(undefined);
  });

  it("redacts a secret-shaped string leaf", () => {
    const result = deepRedactValue(fakeSecret()) as string;
    expect(result).not.toContain(fakeSecret());
  });

  it("leaves plain prose strings unchanged", () => {
    expect(deepRedactValue("hello world")).toBe("hello world");
  });

  it("walks into arrays and redacts each string element", () => {
    const result = deepRedactValue(["ok", fakeSecret(), "fine"]) as unknown[];
    expect(result[0]).toBe("ok");
    expect(result[1]).not.toContain(fakeSecret());
    expect(result[2]).toBe("fine");
  });

  it("walks into nested plain objects and redacts string leaves", () => {
    const input = { outer: { inner: fakeSecret(), note: "plain" } };
    const result = deepRedactValue(input) as { outer: { inner: string; note: string } };
    expect(result.outer.inner).not.toContain(fakeSecret());
    expect(result.outer.note).toBe("plain");
  });

  it("leaves tokenUsage and turnTokenUsage values completely untouched by default", () => {
    const fake = fakeSecret();
    const input = {
      tokenUsage: { input: 100, output: 20, note: fake },
      turnTokenUsage: { cached: fake },
      body: fake,
    };
    const result = deepRedactValue(input) as {
      tokenUsage: { input: number; output: number; note: string };
      turnTokenUsage: { cached: string };
      body: string;
    };
    expect(result.tokenUsage.note).toBe(fake);
    expect(result.turnTokenUsage.cached).toBe(fake);
    expect(result.body).not.toContain(fake);
  });

  it("does not mutate the original input object", () => {
    const fake = fakeSecret();
    const input = { value: fake };
    deepRedactValue(input);
    expect(input.value).toBe(fake);
  });

  it("respects a caller-supplied preserveKeys set instead of the default", () => {
    const fake = fakeSecret();
    const input = { custom: fake, other: fake };
    const result = deepRedactValue(input, new Set(["custom"])) as { custom: string; other: string };
    expect(result.custom).toBe(fake);
    expect(result.other).not.toContain(fake);
  });

  it("handles an empty object and an empty array", () => {
    expect(deepRedactValue({})).toEqual({});
    expect(deepRedactValue([])).toEqual([]);
  });

  it("redacts string leaves inside arrays nested inside preserved-sibling objects", () => {
    const fake = fakeSecret();
    const input = { tokenUsage: 5, list: [fake, { nested: fake }] };
    const result = deepRedactValue(input) as { tokenUsage: number; list: unknown[] };
    expect(result.tokenUsage).toBe(5);
    expect(result.list[0]).not.toContain(fake);
    expect((result.list[1] as { nested: string }).nested).not.toContain(fake);
  });
});

describe("structured credentials in session JSON", () => {
  it("masks opaque values nested in event payloads without changing the source or usage", () => {
    const credentials = { apiKey: "opaque-value", refresh_token: "another-value" };
    const payload = {
      requests: [{ credentials, headers: { Authorization: "Basic example" } }],
      tokenUsage: { input: 12 },
      tokenCount: 23,
      key: "Enter",
    };
    const event = { sequence: 1, threadId: "thread", kind: "message", payload };
    const content = exportSessionAsJson({
      sessionTitle: "Example",
      threadId: event.threadId,
      items: [
        {
          type: "event",
          id: "evt",
          sequence: 1,
          threadId: event.threadId,
          kind: event.kind,
          envelope: event,
        },
      ],
    });
    expect(JSON.parse(content).items[0].envelope.payload).toEqual({
      ...payload,
      requests: [
        { credentials: { apiKey: "***", refresh_token: "***" }, headers: { Authorization: "***" } },
      ],
    });
    expect(credentials.apiKey).toBe("opaque-value");
  });

  it("matches whole field names only and respects explicit preservation", () => {
    const fields = {
      Password: "sample",
      "access-token": "opaque",
      token: 5,
      passwordHint: "hint",
      secret: "kept",
    };
    expect(deepRedactValue(fields, new Set(["secret"]))).toEqual({
      ...fields,
      Password: "***",
      "access-token": "***",
    });
  });
});

it("keeps credential context across multi-value headers without changing ordinary arrays", () => {
  const values = ["Basic example", "Bearer demo", "", null];
  const headers = { Authorization: values, Accept: ["text/plain"], tokenUsage: { input: 2 } };
  expect(deepRedactValue({ headers })).toEqual({
    headers: { ...headers, Authorization: ["***", "***", "", null] },
  });
  expect(values[0]).toBe("Basic example");
  expect(deepRedactValue(headers, new Set(["Authorization"]))).toEqual(headers);
});
