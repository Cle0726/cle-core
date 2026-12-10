// Link detection edge-case tests cover blank input, maxLinks normalization, and scheme/host filtering.
import { describe, expect, it } from "vitest";
import { extractLinksFromMessage } from "./detect.js";

describe("extractLinksFromMessage edge cases", () => {
  it("returns an empty list for blank input", () => {
    expect(extractLinksFromMessage("   ")).toEqual([]);
    expect(extractLinksFromMessage("")).toEqual([]);
  });

  it("falls back to the default cap for invalid maxLinks values", () => {
    const text = "https://a.example https://b.example https://c.example https://d.example";
    const expected = ["https://a.example", "https://b.example", "https://c.example"];
    expect(extractLinksFromMessage(text, { maxLinks: 0 })).toEqual(expected);
    expect(extractLinksFromMessage(text, { maxLinks: -2 })).toEqual(expected);
    expect(extractLinksFromMessage(text, { maxLinks: Number.NaN })).toEqual(expected);
  });

  it("floors fractional maxLinks", () => {
    const text = "https://a.example https://b.example https://c.example";
    expect(extractLinksFromMessage(text, { maxLinks: 2.9 })).toEqual([
      "https://a.example",
      "https://b.example",
    ]);
  });

  it("ignores non-http schemes", () => {
    expect(extractLinksFromMessage("ftp://a.example file:///etc/passwd")).toEqual([]);
  });

  it("skips blocked hosts without consuming the maxLinks budget", () => {
    expect(
      extractLinksFromMessage("http://127.0.0.1/x https://ok.example", { maxLinks: 1 }),
    ).toEqual(["https://ok.example"]);
  });
});
