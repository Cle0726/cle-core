// Boot adapter for crew-summary.ts (K6-26, laolao-crew.js pure summarize helper).
// Exposes the frozen pure helper under window.Pinkie.crewSummary so native
// components and legacy adapters can share one typed implementation without
// creating new window.__* globals or touching the DOM.

import { summarizeCrew, type CrewRow, type CrewStatus, type CrewSummary } from "./crew-summary.ts";

export interface PinkieCrewSummaryApi {
  readonly version: 1;
  readonly summarizeCrew: (
    family: readonly CrewRow[] | null | undefined,
    metre?: boolean,
  ) => CrewSummary;
}

export type { CrewRow, CrewStatus, CrewSummary };

type PinkieHostWindow = {
  Pinkie?: Record<string, unknown>;
};

export function installCrewSummaryBoot(
  win: PinkieHostWindow | null = typeof window !== "undefined"
    ? (window as unknown as PinkieHostWindow)
    : null,
): PinkieCrewSummaryApi | null {
  if (!win) {
    return null;
  }
  const pinkie = (win.Pinkie ??= {});
  if (pinkie.crewSummary) {
    return null;
  }
  const api: PinkieCrewSummaryApi = Object.freeze({
    version: 1,
    summarizeCrew,
  });
  pinkie.crewSummary = api;
  return api;
}
