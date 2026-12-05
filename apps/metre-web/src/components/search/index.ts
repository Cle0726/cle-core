// Barrel for the Metre in-page search / command-palette / cheat-sheet pure
// logic modules. No DOM, no gateway access, no third-party brand names.

export type { SearchableItem, SearchMatch, SearchSnippetPart } from "./in-page-search.js";
export type { StepDirection } from "./in-page-search.js";
export { findMatches, stepMatchIndex, splitTextForHighlight } from "./in-page-search.js";

export type {
  CommandPaletteKind,
  CommandPaletteCandidate,
  CommandPaletteResult,
} from "./command-palette.js";
export {
  fuzzyMatchScore,
  rankCommandPaletteCandidates,
  stepPaletteSelection,
} from "./command-palette.js";

export type { ShortcutEntry, ShortcutGroup } from "./shortcut-cheat-sheet.js";
export { SHORTCUT_CHEAT_SHEET_GROUPS, flattenShortcutEntries } from "./shortcut-cheat-sheet.js";
