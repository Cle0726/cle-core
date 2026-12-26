/**
 * K6-15c: first-person renderer ("我" -> "碧琪") used by the App chat window.
 * The rules live in `src/shared/pinkie-first-person.ts`, which channel streaming
 * also uses. No DOM, no observers, no window globals here; the host owns which
 * text nodes qualify.
 */
export {
  applyFirstPerson,
  KEEP_WORDS,
  planFirstPerson,
  renderFirstPerson,
  renderFirstPersonText,
  type FirstPersonEdit,
} from "../../../../src/shared/pinkie-first-person.js";
