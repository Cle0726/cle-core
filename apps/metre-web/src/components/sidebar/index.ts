// Barrel for the Metre sidebar's pure logic modules.
// No DOM, no gateway access, no third-party brand names.

export type { SessionStatusBadge, SessionBadgeInput } from "./badges.js";
export { classifySessionBadge, classifySessionRowBadge } from "./badges.js";

export {
  normalizeSidebarKeyword,
  sessionMatchesKeyword,
  filterSessionTreeByKeyword,
} from "./keyword-filter.js";

export type { SidebarSessionMeta, SidebarGroupId, SidebarGroup } from "./pin-archive.js";
export { groupSidebarSessions } from "./pin-archive.js";

export type { StepDirection } from "./keyboard-nav.js";
export { nthVisibleSessionKey, stepSessionKey } from "./keyboard-nav.js";
