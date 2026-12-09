import { describe, expect, it } from "vitest";
import {
  adoptVersion,
  appendVersion,
  clearAdoption,
  createTurnVersionModel,
  currentVersion,
  formatVersionLabel,
  goToNextVersion,
  goToPreviousVersion,
  goToVersion,
  hasNextVersion,
  hasPreviousVersion,
  indexOfVersion,
  isAdopted,
  removeDraftVersion,
  versionCount,
  type TurnVersion,
  type TurnVersionModel,
} from "./turn-version-store.js";

function version(overrides: Partial<TurnVersion> = {}): TurnVersion {
  return {
    id: "v1",
    text: "",
    status: "complete",
    isDraft: true,
    createdAt: 0,
    ...overrides,
  };
}

function modelOf(versions: readonly TurnVersion[], currentIndex = versions.length - 1): TurnVersionModel {
  return { versions, currentIndex, adoptedId: null };
}

describe("createTurnVersionModel", () => {
  it("starts with exactly the given version, selected, unadopted", () => {
    const v1 = version({ id: "v1" });
    const model = createTurnVersionModel(v1);
    expect(versionCount(model)).toBe(1);
    expect(currentVersion(model)).toBe(v1);
    expect(model.adoptedId).toBeNull();
  });
});

describe("indexOfVersion / currentVersion", () => {
  it("finds a known id and -1 for an unknown one", () => {
    const model = modelOf([version({ id: "v1" }), version({ id: "v2" })], 0);
    expect(indexOfVersion(model, "v2")).toBe(1);
    expect(indexOfVersion(model, "missing")).toBe(-1);
  });

  it("throws if currentIndex is out of range", () => {
    const model = modelOf([version({ id: "v1" })], 5);
    expect(() => currentVersion(model)).toThrow(/out of range/);
  });
});

describe("hasPreviousVersion / hasNextVersion", () => {
  it("false for previous at the first version, false for next at the last", () => {
    const model = modelOf([version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })], 0);
    expect(hasPreviousVersion(model)).toBe(false);
    expect(hasNextVersion(model)).toBe(true);

    const last = { ...model, currentIndex: 2 };
    expect(hasPreviousVersion(last)).toBe(true);
    expect(hasNextVersion(last)).toBe(false);
  });
});

describe("appendVersion", () => {
  it("appends at the end and switches the view to it", () => {
    const model = modelOf([version({ id: "v1" })], 0);
    const next = appendVersion(model, version({ id: "v2" }));
    expect(versionCount(next)).toBe(2);
    expect(next.currentIndex).toBe(1);
    expect(currentVersion(next).id).toBe("v2");
  });

  it("rejects a duplicate id", () => {
    const model = modelOf([version({ id: "v1" })], 0);
    expect(() => appendVersion(model, version({ id: "v1" }))).toThrow(/duplicate/);
  });
});

describe("adoptVersion", () => {
  it("adopts a complete version", () => {
    const model = modelOf([version({ id: "v1", status: "complete" })], 0);
    const next = adoptVersion(model, "v1");
    expect(isAdopted(next, "v1")).toBe(true);
  });

  it("is a no-op (same reference) for an unknown id", () => {
    const model = modelOf([version({ id: "v1" })], 0);
    expect(adoptVersion(model, "missing")).toBe(model);
  });

  it("is a no-op for a version still streaming", () => {
    const model = modelOf([version({ id: "v1", status: "streaming" })], 0);
    expect(adoptVersion(model, "v1")).toBe(model);
  });

  it("is a no-op for a version that errored", () => {
    const model = modelOf([version({ id: "v1", status: "error" })], 0);
    expect(adoptVersion(model, "v1")).toBe(model);
  });

  it("is a no-op when already adopted", () => {
    const model = { ...modelOf([version({ id: "v1" })], 0), adoptedId: "v1" };
    expect(adoptVersion(model, "v1")).toBe(model);
  });
});

describe("clearAdoption", () => {
  it("clears an existing adoption", () => {
    const model = { ...modelOf([version({ id: "v1" })], 0), adoptedId: "v1" };
    const next = clearAdoption(model);
    expect(next.adoptedId).toBeNull();
  });

  it("is a no-op (same reference) when already clear", () => {
    const model = modelOf([version({ id: "v1" })], 0);
    expect(clearAdoption(model)).toBe(model);
  });
});

describe("goToPreviousVersion / goToNextVersion", () => {
  it("steps across the array and stops at either end", () => {
    const model = modelOf([version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })], 1);
    const prev = goToPreviousVersion(model);
    expect(prev.currentIndex).toBe(0);
    expect(goToPreviousVersion(prev)).toBe(prev);

    const next = goToNextVersion(model);
    expect(next.currentIndex).toBe(2);
    expect(goToNextVersion(next)).toBe(next);
  });
});

describe("goToVersion", () => {
  it("jumps to a known id", () => {
    const model = modelOf([version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })], 0);
    const next = goToVersion(model, "v3");
    expect(next.currentIndex).toBe(2);
  });

  it("is a no-op (same reference) for an unknown id or the current one", () => {
    const model = modelOf([version({ id: "v1" }), version({ id: "v2" })], 0);
    expect(goToVersion(model, "missing")).toBe(model);
    expect(goToVersion(model, "v1")).toBe(model);
  });
});

describe("removeDraftVersion", () => {
  it("removes a draft and keeps viewing an unaffected earlier version", () => {
    const model = modelOf(
      [version({ id: "v1", isDraft: true }), version({ id: "v2", isDraft: true }), version({ id: "v3", isDraft: true })],
      0,
    );
    const next = removeDraftVersion(model, "v3");
    expect(versionCount(next)).toBe(2);
    expect(next.currentIndex).toBe(0);
    expect(indexOfVersion(next, "v3")).toBe(-1);
  });

  it("shifts the viewed index down when removing a draft before it", () => {
    const model = modelOf(
      [version({ id: "v1", isDraft: true }), version({ id: "v2", isDraft: true }), version({ id: "v3", isDraft: true })],
      2,
    );
    const next = removeDraftVersion(model, "v1");
    expect(next.currentIndex).toBe(1);
    expect(currentVersion(next).id).toBe("v3");
  });

  it("falls back to the new last version when removing the viewed last draft", () => {
    const model = modelOf(
      [version({ id: "v1", isDraft: true }), version({ id: "v2", isDraft: true }), version({ id: "v3", isDraft: true })],
      2,
    );
    const next = removeDraftVersion(model, "v3");
    expect(next.currentIndex).toBe(1);
    expect(currentVersion(next).id).toBe("v2");
  });

  it("falls back to the version sliding into a removed middle slot", () => {
    const model = modelOf(
      [version({ id: "v1", isDraft: true }), version({ id: "v2", isDraft: true }), version({ id: "v3", isDraft: true })],
      1,
    );
    const next = removeDraftVersion(model, "v2");
    expect(next.currentIndex).toBe(1);
    expect(currentVersion(next).id).toBe("v3");
  });

  it("is a no-op (same reference) for an unknown id", () => {
    const model = modelOf([version({ id: "v1" }), version({ id: "v2" })], 0);
    expect(removeDraftVersion(model, "missing")).toBe(model);
  });

  it("is a no-op for a non-draft version", () => {
    const model = modelOf([version({ id: "v1", isDraft: false }), version({ id: "v2", isDraft: true })], 0);
    expect(removeDraftVersion(model, "v1")).toBe(model);
  });

  it("is a no-op for the adopted version even if marked draft", () => {
    const model = {
      ...modelOf([version({ id: "v1", isDraft: true }), version({ id: "v2", isDraft: true })], 0),
      adoptedId: "v1",
    };
    expect(removeDraftVersion(model, "v1")).toBe(model);
  });

  it("is a no-op when it is the only remaining version", () => {
    const model = modelOf([version({ id: "v1", isDraft: true })], 0);
    expect(removeDraftVersion(model, "v1")).toBe(model);
  });
});

describe("formatVersionLabel", () => {
  it("formats as 1-based \"current / total\"", () => {
    const model = modelOf([version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })], 1);
    expect(formatVersionLabel(model)).toBe("2 / 3");
  });
});
