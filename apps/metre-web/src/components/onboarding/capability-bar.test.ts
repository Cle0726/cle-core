import { describe, expect, it } from "vitest";
import { DEFAULT_CAPABILITY_NOTES, findCapabilityNote, type CapabilityNote } from "./capability-bar.js";

describe("DEFAULT_CAPABILITY_NOTES", () => {
  it("has at least one note and every note has non-empty title and description", () => {
    expect(DEFAULT_CAPABILITY_NOTES.length).toBeGreaterThan(0);
    for (const note of DEFAULT_CAPABILITY_NOTES) {
      expect(note.title.length).toBeGreaterThan(0);
      expect(note.description.length).toBeGreaterThan(0);
    }
  });

  it("has unique ids", () => {
    const ids = DEFAULT_CAPABILITY_NOTES.map((note) => note.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("findCapabilityNote", () => {
  const NOTES: readonly CapabilityNote[] = [
    { id: "x", title: "T1", description: "D1" },
    { id: "y", title: "T2", description: "D2" },
  ];

  it("finds a note by id", () => {
    expect(findCapabilityNote(NOTES, "y")).toEqual({ id: "y", title: "T2", description: "D2" });
  });

  it("returns null for an unknown id", () => {
    expect(findCapabilityNote(NOTES, "missing")).toBeNull();
  });

  it("returns null for an empty list", () => {
    expect(findCapabilityNote([], "x")).toBeNull();
  });
});
