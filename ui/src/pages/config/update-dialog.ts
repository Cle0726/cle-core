// Pure helpers migrated from super-pinkie's ui/injections/laolao-update-dialog.js
// (K6-18 settings family). No DOM, no window globals, no timers, no observers.
// Behavior mirrors the injection byte-for-byte for the values it computes.

export const UPDATE_STAGES = ["check", "download", "verify", "install", "restart"] as const;
export type UpdateStage = (typeof UPDATE_STAGES)[number];

/** Only these modes show the native update card; every other mode shows the old one. */
export const UPDATE_MODES = new Set([
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
  "metre",
]);

export function isUpdateSupportedMode(mode: string | null | undefined): boolean {
  return UPDATE_MODES.has(String(mode ?? ""));
}

// Match the Product offer guard; versionless development builds can update manually.
function versionParts(value: unknown): number[] | null {
  const match = /^v?(\d{1,9}(?:\.\d{1,9}){0,3})$/.exec(String(value ?? "").trim());
  return match ? match[1].split(".").map(Number).concat(0, 0, 0).slice(0, 4) : null;
}

export function isNewerUpdate(version: unknown, currentVersion: unknown): boolean {
  const current = versionParts(currentVersion);
  if (!current?.some(Boolean)) {
    return true;
  }
  const target = versionParts(version);
  const firstDifference = target?.findIndex((part, index) => part !== current[index]) ?? -1;
  return (
    target !== null && firstDifference >= 0 && target[firstDifference] > current[firstDifference]
  );
}

const clean = (value: unknown): string =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** Release notes: a summary + at most 16 detail lines. Legacy notes put the
 *  summary on the first line; details are capped at 16. */
export function notesOf(info: unknown): { summary: string; details: string[] } {
  const source = (info && typeof info === "object" ? info : {}) as Record<string, unknown>;
  let summary = clean(source.summary);
  let details = Array.isArray(source.details) ? source.details.map(clean).filter(Boolean) : [];
  if (!summary && !details.length) {
    const lines = String(source.notes ?? "")
      .split("\n")
      .map(clean)
      .filter(Boolean);
    summary = lines.shift() || "";
    details = lines;
  }
  return { summary, details: details.slice(0, 16) };
}

/** True when the note list is long enough to hide behind the expand toggle. */
export function isLongNotes(notes: { summary: string; details: string[] }): boolean {
  return notes.details.length > 2 || notes.details.join("").length > 90;
}

/** Route persisted in localStorage, defaulting by timezone when unset. The
 *  caller supplies the saved value and the IANA timezone so this stays pure. */
export function resolveUpdateRoute(
  saved: unknown,
  timeZone: string | null | undefined,
): "mirror" | "official" {
  if (saved === "mirror" || saved === "official") {
    return saved;
  }
  const zone = String(timeZone ?? "");
  return /^Asia\/(?:Shanghai|Chongqing|Chungking|Harbin|Urumqi|Kashgar)$/.test(zone)
    ? "mirror"
    : "official";
}

export function formatSize(bytes: number): string {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function formatDuration(seconds: number): string {
  return seconds < 60 ? `${Math.max(1, Math.ceil(seconds))} 秒` : `${Math.ceil(seconds / 60)} 分钟`;
}

export function isValidNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Progress bar model for the download stage. Returns null percent when a
 *  concrete value cannot be computed (the UI then shows an indeterminate bar). */
export function downloadProgress(progress: Record<string, unknown>): {
  amount: string;
  percent: string;
  left: string;
  right: string;
  value: number | null;
} {
  const downloaded = progress.downloaded;
  const total =
    isValidNumber(progress.total) &&
    progress.total > 0 &&
    isValidNumber(downloaded) &&
    downloaded <= progress.total
      ? (progress.total as number)
      : null;
  const amount = total
    ? `${formatSize(downloaded as number)} / ${formatSize(total)}`
    : `已下载 ${formatSize(isValidNumber(downloaded) ? downloaded : 0)}`;
  let value: number | null = null;
  let percent = "";
  if (total && isValidNumber(downloaded)) {
    value = Math.min(100, (downloaded / total) * 100);
    percent = `${Math.floor(value)}%`;
  }
  const left =
    isValidNumber(progress.bytesPerSecond) && progress.bytesPerSecond > 0
      ? `下载速度 ${formatSize(progress.bytesPerSecond)}/s`
      : "正在下载";
  const right =
    isValidNumber(progress.etaSeconds) && total
      ? `预计还要 ${formatDuration(progress.etaSeconds)}`
      : total
        ? "预计时间暂时无法计算"
        : "暂时拿不到文件总大小";
  return { amount, percent, left, right, value };
}

/** Stage index used to paint the five step marks. */
export function stageIndex(stage: string, errorAt = 0): number {
  if (stage === "available" || stage === "current") {
    return 0;
  }
  if (stage === "ready") {
    return 2;
  }
  if (stage === "error") {
    return errorAt;
  }
  const index = UPDATE_STAGES.indexOf(stage as UpdateStage);
  return Math.max(0, index);
}
