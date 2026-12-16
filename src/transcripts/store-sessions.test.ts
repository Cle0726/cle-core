// Tests TranscriptsStore session metadata, selectors, append/read, stop and summary writes.
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../../test/helpers/temp-dir.js";
import { TranscriptsStore } from "./store.js";
import type { TranscriptsSummary } from "./summary.js";

const tempRoots: string[] = [];

function makeStore() {
  const root = makeTempDir(tempRoots, "transcripts-store-sessions-");
  return { root, store: new TranscriptsStore(root) };
}

function session(sessionId: string, startedAt = "2026-03-04T10:00:00.000Z") {
  return {
    sessionId,
    startedAt,
    source: { providerId: "manual-transcript" },
  } as never as import("./provider-types.js").TranscriptSessionDescriptor;
}

afterEach(() => {
  cleanupTempDirs(tempRoots);
});

describe("TranscriptsStore sessions", () => {
  it("builds a dated, sanitized session dir", () => {
    const { root, store } = makeStore();
    expect(store.sessionDir(session("a/b c"))).toBe(path.join(root, "2026-03-04", "a-b-c"));
    expect(store.sessionDir(session("///"))).toBe(path.join(root, "2026-03-04", "session"));
  });

  it("round-trips metadata via bare, qualified and meeting-date selectors", async () => {
    const { root, store } = makeStore();
    const s = session("sess1");
    await store.writeSession(s);
    expect(await store.readSession("sess1")).toEqual(s);
    expect(await store.readSession("2026-03-04/sess1")).toEqual(s);
    const entry = await store.readSessionEntry("sess1");
    expect(entry?.sessionDir).toBe(path.join(root, "2026-03-04", "sess1"));

    const meeting = session("meeting-2026-05-06T07:08:09Z", "2026-05-06T07:08:09.000Z");
    await store.writeSession(meeting);
    expect(await store.readSession("meeting-2026-05-06T07:08:09Z")).toEqual(meeting);
  });

  it("returns undefined for unknown sessions and missing roots", async () => {
    const { root, store } = makeStore();
    expect(await store.readSession("nope")).toBeUndefined();
    expect(await store.readSession("2026-03-04/nope")).toBeUndefined();
    expect(await new TranscriptsStore(path.join(root, "missing")).readSession("x")).toBeUndefined();
  });

  it("throws on ambiguous bare ids across dates and accepts a date prefix", async () => {
    const { store } = makeStore();
    await store.writeSession(session("dup", "2026-03-04T10:00:00.000Z"));
    await store.writeSession(session("dup", "2026-03-05T10:00:00.000Z"));
    await expect(store.readSession("dup")).rejects.toThrow(
      /multiple transcripts sessions match dup/,
    );
    expect((await store.readSession("2026-03-05/dup"))?.startedAt).toBe("2026-03-05T10:00:00.000Z");
  });

  it("appends utterances (forcing sessionId) and reads them back with a tail limit", async () => {
    const { store } = makeStore();
    const s = session("sess2");
    for (const text of ["one", "two", "three"]) {
      await store.appendUtteranceForSession(s, { text, sessionId: "other" });
    }
    const all = await store.readUtterancesForSession(s);
    expect(all.map((u) => u.text)).toEqual(["one", "two", "three"]);
    expect(all.every((u) => u.sessionId === "sess2")).toBe(true);
    const tail = await store.readUtterancesForSession(s, { maxUtterances: 2 });
    expect(tail.map((u) => u.text)).toEqual(["two", "three"]);
  });

  it("returns [] for sessions without a transcript file", async () => {
    const { store } = makeStore();
    expect(await store.readUtterancesForSession(session("empty"))).toEqual([]);
  });

  it("updateStopped sets stoppedAt and ignores unknown sessions", async () => {
    const { store } = makeStore();
    await store.writeSession(session("sess3"));
    await store.updateStopped("sess3", "2026-03-04T11:00:00.000Z");
    expect((await store.readSession("sess3"))?.stoppedAt).toBe("2026-03-04T11:00:00.000Z");
    await expect(store.updateStopped("ghost", "2026-03-04T11:00:00.000Z")).resolves.toBeUndefined();
  });

  it("writes summary json and markdown for a session and for a bare id", async () => {
    const { root, store } = makeStore();
    const summary: TranscriptsSummary = {
      sessionId: "sess4",
      title: "Title",
      generatedAt: "2026-03-04T12:00:00.000Z",
      overview: "Ov",
      transcript: [],
      decisions: [],
      actionItems: [],
      risks: [],
      utteranceCount: 0,
    };
    const s = session("sess4");
    await store.writeSession(s);
    const mdPath = await store.writeSummary(summary, s);
    expect(mdPath).toBe(path.join(root, "2026-03-04", "sess4", "summary.md"));
    expect(await fs.readFile(mdPath, "utf8")).toContain("# Title");
    const json = JSON.parse(
      await fs.readFile(path.join(path.dirname(mdPath), "summary.json"), "utf8"),
    );
    expect(json.sessionId).toBe("sess4");

    const viaId = await store.writeSummary(summary);
    expect(viaId).toBe(mdPath);
  });
});
