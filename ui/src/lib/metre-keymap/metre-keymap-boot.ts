/**
 * K6 metre-keymap boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-keymap.js` (T3 #26 / L38 — Metre's shortcut
 * overview matches the keys that actually work, Metre mode only).
 *
 * Attaches the two listeners of `createMetreKeymap` (`?` on window capture,
 * Windows / Linux Ctrl+B on document bubble) and publishes
 * `window.Pinkie.metreKeymap = Object.freeze({groups, question, sidebar})`, the
 * contract `laolao-artifacts.js` reads (`Pinkie.metreKeymap.groups(...)`) when
 * it draws the shortcut overview. The overview opener
 * (`window.PinkieArtifacts.openShortcuts`) and `localStorage` are looked up at
 * key time, so load order against the artifacts injection does not matter.
 *
 * Inert when a legacy injection already owns `Pinkie.metreKeymap` (and the
 * legacy injection, in turn, returns early once this one has published).
 */
import { createMetreKeymap, type MetreKeymapApi, type MetreKeymapStorage } from "./metre-keymap.ts";

type KeymapTarget = Record<string, unknown> & {
  document?: Document;
  navigator?: { platform?: string };
  localStorage?: MetreKeymapStorage;
  PinkieArtifacts?: { openShortcuts?: () => void };
};

export type PublishedMetreKeymap = Readonly<
  Pick<MetreKeymapApi, "groups" | "question" | "sidebar">
>;

/** Installs the keymap. Returns the attached API, or null (no document / already owned). */
export function installMetreKeymap(
  target: KeymapTarget = globalThis as unknown as KeymapTarget,
): MetreKeymapApi | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metreKeymap")) {
    return null;
  }
  const keymap = createMetreKeymap({
    doc,
    win: target as unknown as Window,
    navigator: target.navigator,
    // Getters: resolved per key press (inside the module's own try for storage).
    get storage() {
      return target.localStorage;
    },
    get openShortcuts() {
      return target.PinkieArtifacts?.openShortcuts;
    },
  });
  const pinkie = existing ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie as never;
  }
  const published: PublishedMetreKeymap = Object.freeze({
    groups: keymap.groups,
    question: keymap.question,
    sidebar: keymap.sidebar,
  });
  Object.defineProperty(pinkie, "metreKeymap", {
    value: published,
    enumerable: true,
    configurable: true,
  });
  keymap.attach();
  return keymap;
}
