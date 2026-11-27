/**
 * C.le. (apply-history-image-thumbnails, reader side): an oversized *user*
 * transcript line keeps its words, MediaPath(s) and metadata; only the inline
 * base64 image data is left out (marked `pinkieDataOnDisk`). chat.history then
 * re-reads those images from their saved media path and shows a thumbnail.
 *
 * Returns null when the line is not a user message, carries no inline image,
 * cannot be parsed, or is still too large after slimming; callers then fall
 * back to the upstream oversized placeholder. Transcripts on disk are never
 * changed.
 */

/** Lines longer than this are not parsed at all (same bound as the Pinkie patch). */
const PINKIE_OVERSIZED_USER_LINE_MAX_CHARS = 48 * 1024 * 1024;
/** The slimmed record must fit the upstream per-line parse budget. */
const PINKIE_SLIM_USER_RECORD_MAX_BYTES = 256 * 1024;

export function pinkieSlimOversizedUserRecord(line: string): Record<string, unknown> | null {
  if (
    typeof line !== "string" ||
    line.length > PINKIE_OVERSIZED_USER_LINE_MAX_CHARS ||
    !line.includes('"role":"user"')
  ) {
    return null;
  }
  let record: unknown;
  try {
    record = JSON.parse(line);
  } catch {
    return null;
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return null;
  }
  const message = (record as { message?: unknown }).message;
  if (
    !message ||
    typeof message !== "object" ||
    (message as { role?: unknown }).role !== "user" ||
    !Array.isArray((message as { content?: unknown }).content)
  ) {
    return null;
  }
  let stripped = false;
  const content = (message as { content: unknown[] }).content.map((block) => {
    if (
      !block ||
      typeof block !== "object" ||
      (block as { type?: unknown }).type !== "image" ||
      typeof (block as { data?: unknown }).data !== "string"
    ) {
      return block;
    }
    stripped = true;
    const mimeType = (block as { mimeType?: unknown }).mimeType;
    return {
      type: "image",
      ...(typeof mimeType === "string" ? { mimeType } : {}),
      pinkieDataOnDisk: true,
    };
  });
  if (!stripped) {
    return null;
  }
  const slim = { ...(record as Record<string, unknown>), message: { ...message, content } };
  return Buffer.byteLength(JSON.stringify(slim), "utf8") <= PINKIE_SLIM_USER_RECORD_MAX_BYTES
    ? slim
    : null;
}
