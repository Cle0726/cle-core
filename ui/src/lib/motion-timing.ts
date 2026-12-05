/**
 * K6-17 motion: pure timing/progress helpers migrated from super-pinkie
 * `ui/injections/laolao-motion.js` (133 lines).
 *
 * The injection owns DOM progress bars and Web Animations; only the pure
 * clamping, transform parsing and stability predicate are migrated here.
 * No DOM reads/writes, no CSS, no window globals.
 */

/** Exact clamping from `updateProgress()`: 0..100, rounded, NaN -> 0. */
export function clampProgress(value: number | string | null | undefined): number {
  return Math.max(0, Math.min(100, Math.max(0, Math.round(Number(value) || 0))));
}

/** Reads the scale factor out of scaleX()/matrix()/matrix3d() transforms. */
export function transformScalePercent(transform: string | null | undefined): number | null {
  if (!transform || transform === "none") {
    return null;
  }
  const matrix = transform.match(/^matrix(?:3d)?\(([^)]+)\)/);
  const scale = matrix
    ? Number(matrix[1].split(",")[0])
    : Number(/^scaleX\(([^)]+)\)/.exec(transform)?.[1]);
  return Number.isFinite(scale) ? Math.min(100, Math.max(0, scale * 100)) : null;
}

/**
 * Pure form of the injection's `stable(check, duration)` closure: returns a
 * predicate that is true only when the condition held for the full duration.
 */
export function stableAfter(duration: number): (now: number, holding: boolean) => boolean {
  let since: number | null = null;
  return (now, holding) => {
    if (!holding) {
      since = null;
      return false;
    }
    if (since === null) {
      since = now;
    }
    return now - since >= duration;
  };
}
