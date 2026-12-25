// K6-16 artifact display pure helpers. Migrated from super-pinkie
// `ui/injections/laolao-artifacts.js` (formatting/labels only). No DOM,
// no globals, no gateway requests.

export const ARTIFACT_MODE_AGENT: Readonly<Record<string, string>> = Object.freeze({
  chat: "main",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
});

export const ARTIFACT_KIND_LABEL: Readonly<Record<string, string>> = Object.freeze({
  all: "全部",
  html: "网页",
  image: "图片",
  doc: "文档",
  slides: "幻灯片",
  sheet: "表格",
  video: "视频",
  audio: "音频",
});

export const ARTIFACT_KINDS = Object.freeze(Object.keys(ARTIFACT_KIND_LABEL));

/** Compact, human token count / file size matching the injected `size()`. */
export function formatArtifactSize(bytes: unknown): string {
  const n = typeof bytes === "number" || typeof bytes === "string" ? Number(bytes) : 0;
  if (!Number.isFinite(n) || n < 0) {
    return "0 B";
  }
  if (n < 1024) {
    return `${n} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} KB`;
  }
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Time-relative label: HH:MM today, M月D日 this year, else Y/M/D. */
export function formatArtifactWhen(ms: unknown, now: Date = new Date()): string {
  if (typeof ms !== "number" && typeof ms !== "string" && !(ms instanceof Date)) {
    return "";
  }
  // A blank or serialized zero is the same missing timestamp as 0, not the epoch.
  const timestamp = Number(ms);
  if (!timestamp) {
    return "";
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  if (date.toDateString() === now.toDateString()) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

/** Reveal-in-file-manager label: Windows vs macOS wording. */
export function artifactRevealLabel(platform: string): string {
  return /Windows/i.test(platform) ? "在文件夹中显示" : "在访达中显示";
}

/** Chat mode maps to its agent id; falls back to the session key's agent. */
export function artifactAgentFor(
  mode: string | null | undefined,
  sessionKey: string | null | undefined,
): string {
  const mapped = mode ? ARTIFACT_MODE_AGENT[mode] : "";
  if (mapped) {
    return mapped;
  }
  const match = /^agent:([^:]+):/.exec(String(sessionKey || ""));
  return match?.[1] || "main";
}
