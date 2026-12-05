/**
 * K6-15c: scoping planner for first-person rendering.
 *
 * The injection rewrote text nodes in place through a MutationObserver and a
 * TreeWalker. No observer/DOM mutation lives here. The host supplies plain
 * metadata about the candidate node's ancestry, and receives a pure decision:
 * whether the node is Pinkie speech, whether the mode allows rewriting, and
 * the rendered text.
 */
import { renderFirstPerson } from "./first-person.ts";

/** Mirrors the injection's `SPEECH` selector membership. */
export interface FirstPersonScope {
  /** Current mode; "metre" disables rewriting (as `isMetre()` did). */
  mode?: string;
  /** True when the node is inside `.chat-group.assistant` or `.chat-timeline-text-row`. */
  inSpeech: boolean;
  /** True when inside any of the injection's SKIP elements. */
  inSkippedElement: boolean;
  /** True when inside a tool group but not a text row. */
  inToolGroupWithoutTextRow: boolean;
  /** True when the node sits between two HR separators (drafted text). */
  betweenRules: boolean;
  /** True when the closest link's text looks like a path, file name or URL. */
  pathLikeLink: boolean;
}

export interface FirstPersonDecision {
  /** True when the host should rewrite the text node. */
  apply: boolean;
  /** Rendered text (identical to input when apply is false). */
  text: string;
}

/** Mirrors the injection's `PATHLIKE` test on a link's text. */
export function isPathLikeLinkText(text: string): boolean {
  return /[\\/]|\.[A-Za-z0-9]{1,6}$|^https?:/.test(text.trim());
}

/** Mirrors the injection's `speaks(node)` ancestor gate. */
export function isFirstPersonSpeech(scope: FirstPersonScope): boolean {
  if (!scope.inSpeech || scope.inSkippedElement) {
    return false;
  }
  if (scope.inToolGroupWithoutTextRow) {
    return false;
  }
  if (scope.betweenRules) {
    return false;
  }
  if (scope.pathLikeLink) {
    return false;
  }
  return true;
}

export interface FirstPersonController {
  plan(value: string, scope: FirstPersonScope): FirstPersonDecision;
}

export function createFirstPersonController(): FirstPersonController {
  return {
    plan: (value, scope) => {
      if (scope.mode === "metre" || !isFirstPersonSpeech(scope)) {
        return { apply: false, text: value };
      }
      const next = renderFirstPerson(value) as string;
      return { apply: next !== value, text: next };
    },
  };
}
