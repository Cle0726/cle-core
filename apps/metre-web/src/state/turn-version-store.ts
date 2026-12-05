// Pure state machine for a single turn's multi-version history (K8-3-FRONTEND-DESIGN.md
// §3.3 L250: "采纳后无缝刷新历史版本切换器"). Every retry of a turn, and every resolved
// side-by-side compare (`./compare-state.ts`), appends one version to this turn's own
// linear history; the switcher lets the user step back through earlier versions
// without losing any of them, and adopt whichever one should stand as the answer.
//
// Zero DOM, zero gateway access, zero third-party brand names. The Lit component in
// `components/history/metre-version-switcher.ts` only renders the model this module
// produces and forwards step intents as a `CustomEvent`; it holds no decision logic of
// its own so every branch here is unit-testable without a DOM.

export type TurnVersionStatus = "streaming" | "complete" | "error";

export interface TurnVersion {
  readonly id: string;
  readonly text: string;
  readonly status: TurnVersionStatus;
  /** A draft version can still be discarded; an adopted version never can. */
  readonly isDraft: boolean;
  readonly createdAt: number;
}

export interface TurnVersionModel {
  readonly versions: readonly TurnVersion[];
  /** Index into `versions` currently shown by the switcher. */
  readonly currentIndex: number;
  /** id of the version adopted as this turn's final answer, or null if none yet. */
  readonly adoptedId: string | null;
}

export function createTurnVersionModel(first: TurnVersion): TurnVersionModel {
  return { versions: [first], currentIndex: 0, adoptedId: null };
}

export function versionCount(model: TurnVersionModel): number {
  return model.versions.length;
}

export function indexOfVersion(model: TurnVersionModel, id: string): number {
  return model.versions.findIndex((version) => version.id === id);
}

/** Throws if `currentIndex` is out of range -- that would be a caller bug, not a valid state. */
export function currentVersion(model: TurnVersionModel): TurnVersion {
  const version = model.versions[model.currentIndex];
  if (!version) {
    throw new Error(`turn-version-store: currentIndex ${model.currentIndex} out of range`);
  }
  return version;
}

export function isAdopted(model: TurnVersionModel, id: string): boolean {
  return model.adoptedId === id;
}

export function hasPreviousVersion(model: TurnVersionModel): boolean {
  return model.currentIndex > 0;
}

export function hasNextVersion(model: TurnVersionModel): boolean {
  return model.currentIndex < model.versions.length - 1;
}

/** Appends a new version at the end and seamlessly switches the view to it. */
export function appendVersion(model: TurnVersionModel, version: TurnVersion): TurnVersionModel {
  if (indexOfVersion(model, version.id) !== -1) {
    throw new Error(`turn-version-store: duplicate version id "${version.id}"`);
  }
  const versions = [...model.versions, version];
  return { ...model, versions, currentIndex: versions.length - 1 };
}

/**
 * Marks a version as the turn's adopted answer. A no-op (same reference) when the id
 * is unknown, the version has not finished streaming, or it is already the adopted one.
 */
export function adoptVersion(model: TurnVersionModel, id: string): TurnVersionModel {
  const index = indexOfVersion(model, id);
  if (index === -1 || model.adoptedId === id) {
    return model;
  }
  const version = model.versions[index] as TurnVersion;
  if (version.status !== "complete") {
    return model;
  }
  return { ...model, adoptedId: id };
}

/** Clears any adoption, e.g. the user reopens the switcher to compare again. A no-op if already clear. */
export function clearAdoption(model: TurnVersionModel): TurnVersionModel {
  if (model.adoptedId === null) {
    return model;
  }
  return { ...model, adoptedId: null };
}

/** Steps to the previous version; a no-op (same reference) at the first version. */
export function goToPreviousVersion(model: TurnVersionModel): TurnVersionModel {
  if (!hasPreviousVersion(model)) {
    return model;
  }
  return { ...model, currentIndex: model.currentIndex - 1 };
}

/** Steps to the next version; a no-op (same reference) at the last version. */
export function goToNextVersion(model: TurnVersionModel): TurnVersionModel {
  if (!hasNextVersion(model)) {
    return model;
  }
  return { ...model, currentIndex: model.currentIndex + 1 };
}

/** Jumps directly to a version by id. A no-op if the id is unknown or already current. */
export function goToVersion(model: TurnVersionModel, id: string): TurnVersionModel {
  const index = indexOfVersion(model, id);
  if (index === -1 || index === model.currentIndex) {
    return model;
  }
  return { ...model, currentIndex: index };
}

/**
 * Removes a draft version and safely falls back the view index. Never removes the
 * adopted version, a non-draft version, or the last remaining version (a turn always
 * keeps at least one). If the removed version wasn't the one being viewed, the view
 * stays on the same version (index-shifted if it was after the removal point);
 * otherwise it falls back to the version that slides into the vacated slot, or the
 * new last version if the removed one was last.
 */
export function removeDraftVersion(model: TurnVersionModel, id: string): TurnVersionModel {
  const index = indexOfVersion(model, id);
  if (index === -1) {
    return model;
  }
  const version = model.versions[index] as TurnVersion;
  if (!version.isDraft || model.adoptedId === id || model.versions.length <= 1) {
    return model;
  }
  const versions = [...model.versions.slice(0, index), ...model.versions.slice(index + 1)];
  const maxIndex = versions.length - 1;
  let currentIndex: number;
  if (model.currentIndex < index) {
    currentIndex = model.currentIndex;
  } else if (model.currentIndex > index) {
    currentIndex = model.currentIndex - 1;
  } else {
    currentIndex = Math.min(index, maxIndex);
  }
  return { ...model, versions, currentIndex };
}

/** Formats the switcher's position readout, e.g. "2 / 3" (1-based, space-slash-space). */
export function formatVersionLabel(model: TurnVersionModel): string {
  return `${model.currentIndex + 1} / ${model.versions.length}`;
}
