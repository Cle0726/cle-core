/**
 * K6-17 motion-preference: pure media-query rewrite from super-pinkie
 * `ui/injections/laolao-motion-preference.js` (122 lines).
 *
 * The injection answers OS `prefers-reduced-motion` from the app's single
 * setting by rewriting `matchMedia()` queries and CSS @media rules to an
 * always-true or always-false media trick. Only the string rewrite is pure;
 * the global matchMedia override, CSSOM walk, observer and storage bridge all
 * stay with the injection until the visual cutover.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

export const REDUCED_MOTION_ALWAYS = "(min-width: 0px)";
export const REDUCED_MOTION_NEVER = "(max-width: 0.001px)";

const REDUCED_MOTION_QUERY = /\(\s*prefers-reduced-motion\s*(?::\s*(reduce|no-preference)\s*)?\)/gi;

/** True when the query mentions prefers-reduced-motion in any accepted form. */
export function isReducedMotionQuery(query: string): boolean {
  REDUCED_MOTION_QUERY.lastIndex = 0;
  return REDUCED_MOTION_QUERY.test(query);
}

/**
 * Exact `resolve()` semantics: a `reduce` clause is always-on when the app
 * prefers reduced motion, a `no-preference` clause is always-on when it does
 * not. Bare `(prefers-reduced-motion)` is treated as `reduce`.
 */
export function rewriteReducedMotionQuery(query: string, reduce: boolean): string {
  return query.replace(REDUCED_MOTION_QUERY, (_match, value: string | undefined) => {
    const wantsReduce = (value ?? "reduce").toLowerCase() === "reduce";
    return wantsReduce === reduce ? REDUCED_MOTION_ALWAYS : REDUCED_MOTION_NEVER;
  });
}
