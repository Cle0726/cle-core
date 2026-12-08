// Tests deterministic transcript summarization and markdown rendering.
import { describe, expect, it } from "vitest";
import { renderTranscriptsMarkdown, summarizeTranscripts } from "./summary.js";

const session = {
  sessionId: "s1",
  title: "  Standup ",
  source: { providerId: "manual-transcript" },
  startedAt: "2026-01-01T00:00:00.000Z",
} as never;
const utt = (text: string, label?: string) =>
  ({
    id: "x",
    sessionId: "s1",
    final: true,
    text,
    speaker: label ? { label } : undefined,
  }) as never;

describe("summarizeTranscripts", () => {
  it("handles empty transcripts with default title and overview", () => {
    const s = summarizeTranscripts({ session: { sessionId: "s1" } as never, utterances: [] });
    expect(s.title).toBe("Transcripts");
    expect(s.overview).toBe("No transcript captured yet.");
    expect(s.utteranceCount).toBe(0);
    expect(s.transcript).toEqual([]);
  });

  it("trims title and formats speaker lines", () => {
    const s = summarizeTranscripts({
      session,
      utterances: [utt("Hello.", "Ann"), utt("No label"), utt("   ", "Ghost")],
    });
    expect(s.title).toBe("Standup");
    expect(s.transcript).toEqual(["Ann: Hello.", "No label"]);
    expect(s.utteranceCount).toBe(3);
  });

  it("classifies decisions, action items and risks", () => {
    const s = summarizeTranscripts({
      session,
      utterances: [
        utt("We agreed to go with plan B.", "Ann"),
        utt("Todo: send the report.", "Bob"),
        utt("Security is a concern.", "Cy"),
        utt("Just chatting."),
      ],
    });
    expect(s.decisions).toEqual(["Ann: We agreed to go with plan B."]);
    expect(s.actionItems).toEqual(["Bob: Todo: send the report."]);
    expect(s.risks).toEqual(["Cy: Security is a concern."]);
  });

  it("caps matches at 12 and overview at 4 sentences", () => {
    const many = Array.from({ length: 20 }, (_, i) => utt(`Risk number ${i}.`));
    const s = summarizeTranscripts({ session, utterances: many });
    expect(s.risks).toHaveLength(12);
    expect(s.overview.match(/\./g)).toHaveLength(4);
  });
});

describe("renderTranscriptsMarkdown", () => {
  it("renders sections and 'None captured' placeholders", () => {
    const md = renderTranscriptsMarkdown({
      sessionId: "s1",
      title: "T",
      generatedAt: "2026-01-01T00:00:00.000Z",
      overview: "Ov",
      transcript: ["A: hi"],
      decisions: [],
      actionItems: [],
      risks: [],
      utteranceCount: 1,
    });
    expect(md).toContain("# T");
    expect(md).toContain("Generated: 2026-01-01T00:00:00.000Z");
    expect(md).toContain("## Transcript\n- A: hi");
    expect(md).toContain("## Decisions\n- None captured");
    expect(md.endsWith("Transcript utterances: 1")).toBe(true);
  });
});
