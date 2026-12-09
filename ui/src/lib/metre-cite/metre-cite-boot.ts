/**
 * Boots the Metre citation badges / sources row / hover card (M13, migrated
 * from laolao-metre-cite.js) and publishes `window.Pinkie.metreCite` with the
 * injection's exact surface: `{ sourcesFor, paint, openUrl, card }`.
 *
 * The shared observer (`Pinkie.domWatch`) is read when the module starts, not
 * captured here, so it only has to be installed earlier in `main.ts`.
 * The styles live in `ui/src/styles/metre-cite.css` (imported from
 * `ui/src/styles.css`).
 *
 * Inert when a legacy injection already owns `Pinkie.metreCite` (and the
 * legacy injection, in turn, returns early once this one has published).
 */
import {
  createMetreCite,
  type MetreCite,
  type MetreCiteDomWatch,
} from "./metre-cite-controller.ts";

type CiteTarget = Record<string, unknown> & { document?: Document };

export type PublishedMetreCite = Readonly<
  Pick<MetreCite, "sourcesFor" | "paint" | "openUrl" | "card">
>;

/** Installs the citation layer. Returns it, or null (no document / already owned). */
export function installMetreCite(
  target: CiteTarget = globalThis as unknown as CiteTarget,
): MetreCite | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metreCite")) {
    return null;
  }
  const pinkie = existing ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie as never;
  }
  const cite = createMetreCite({
    doc,
    win: target as unknown as Window,
    // Getter: owned by dom-watch-boot (or a legacy injection), resolved on start().
    get domWatch() {
      return pinkie.domWatch as MetreCiteDomWatch | undefined;
    },
  });
  const published: PublishedMetreCite = Object.freeze({
    sourcesFor: cite.sourcesFor,
    paint: cite.paint,
    openUrl: cite.openUrl,
    get card() {
      return cite.card;
    },
  });
  Object.defineProperty(pinkie, "metreCite", {
    value: published,
    enumerable: true,
    configurable: true,
  });
  cite.start();
  return cite;
}
