// Read the shared 进阶调节 owner on each operation. A late install or user
// preference change must affect the next chunk, save or completion burst.
type TuningHost = Window & {
  PinkieTuning?: {
    num?: (key: string, fallback: number) => number;
    pixelRatio?: (cap: number) => number;
  };
};

export function processTuningNumber(
  win: Window | undefined,
  key: string,
  fallback: number,
): number {
  try {
    const tuning = (win as TuningHost | undefined)?.PinkieTuning;
    const value = tuning?.num?.(key, fallback);
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function processTuningPixelRatio(win: Window): number {
  const fallback = win.devicePixelRatio || 1;
  try {
    const value = (win as TuningHost).PinkieTuning?.pixelRatio?.(Infinity);
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}
