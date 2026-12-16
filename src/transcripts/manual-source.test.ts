// Tests the manual transcript import provider's line parsing.
import { describe, expect, it } from "vitest";
import { manualTranscriptSourceProvider } from "./manual-source.js";

const session = { sessionId: "sess" } as never;

async function run(text: string, speakerLabel?: string) {
  const importer = manualTranscriptSourceProvider.importTranscript;
  if (!importer) {
    throw new Error("importTranscript missing");
  }
  return importer({ session, text, speakerLabel });
}

describe("manualTranscriptSourceProvider", () => {
  it("exposes id, aliases and source kinds", () => {
    expect(manualTranscriptSourceProvider.id).toBe("manual-transcript");
    expect(manualTranscriptSourceProvider.aliases).toEqual(["import", "transcript"]);
    expect(manualTranscriptSourceProvider.sourceKinds).toEqual(["posthoc-transcript"]);
  });

  it("splits Speaker: text prefixes and numbers utterances", async () => {
    const out = await run("Alice: hello there\nBob: hi");
    expect(out.map((u) => [u.id, u.speaker?.label, u.text, u.final])).toEqual([
      ["sess-1", "Alice", "hello there", true],
      ["sess-2", "Bob", "hi", true],
    ]);
    expect(out.every((u) => u.sessionId === "sess")).toBe(true);
  });

  it("uses request speakerLabel then 'Speaker' as fallback", async () => {
    expect((await run("plain line", "Host"))[0]?.speaker?.label).toBe("Host");
    expect((await run("plain line"))[0]?.speaker?.label).toBe("Speaker");
  });

  it("skips blank lines, handles CRLF, keeps index of surviving lines", async () => {
    const out = await run("A: one\r\n\r\n   \r\nB: two");
    expect(out.map((u) => u.text)).toEqual(["one", "two"]);
    expect(out.map((u) => u.id)).toEqual(["sess-1", "sess-2"]);
  });

  it("does not treat a bare colon or over-long prefix as a speaker", async () => {
    const long = `${"x".repeat(81)}: body`;
    const out = await run(`note:\n${long}`);
    expect(out[0]?.text).toBe("note:");
    expect(out[0]?.speaker?.label).toBe("Speaker");
    expect(out[1]?.text).toBe(long);
  });
});
