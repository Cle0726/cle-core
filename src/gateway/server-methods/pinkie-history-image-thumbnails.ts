/**
 * C.le. (apply-history-image-thumbnails, chat.history side): a user message
 * whose inline image makes it too large for chat.history, or whose image data
 * the reader left on disk (`pinkieDataOnDisk`), is shown with a thumbnail
 * instead of the "[chat.history omitted: message too large]" placeholder.
 *
 * The image comes from the inline data when present, otherwise from the saved
 * MediaPaths[i] / MediaPath, which must resolve inside `<configDir>/media`
 * (webchat stores user images under media/inbound). It is shrunk with the
 * upstream image sanitizer and cached per message. If shrinking is unavailable
 * the image is dropped and the text is kept. Transcripts on disk are never
 * changed.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { sanitizeContentBlocksImages } from "../../agents/tool-images.js";
import { jsonUtf8Bytes } from "../../infra/json-utf8-bytes.js";
import { resolveConfigDir } from "../../utils.js";

const PINKIE_THUMB_MAX_DIMENSION_PX = 640;
const PINKIE_THUMB_MAX_BYTES = 80 * 1024;
const PINKIE_SOURCE_IMAGE_MAX_BYTES = 32 * 1024 * 1024;
const PINKIE_THUMB_CACHE_MAX = 64;

const pinkieHistoryThumbCache = new Map<string, Record<string, unknown>>();

/** Test hook: clears the per-message thumbnail cache. */
export function clearPinkieHistoryThumbCache(): void {
  pinkieHistoryThumbCache.clear();
}

type Block = Record<string, unknown>;

function isImageBlock(block: unknown): block is Block {
  return Boolean(block && typeof block === "object" && (block as Block).type === "image");
}

async function realpathOrResolve(target: string): Promise<string> {
  return fs.realpath(target).catch(() => path.resolve(target));
}

async function pinkieImageBase64(
  block: Block,
  message: Record<string, unknown>,
  index: number,
): Promise<string | null> {
  if (typeof block.data === "string" && block.data) {
    return block.data;
  }
  const paths = Array.isArray(message.MediaPaths)
    ? message.MediaPaths
    : typeof message.MediaPath === "string"
      ? [message.MediaPath]
      : [];
  const file = paths[index];
  if (typeof file !== "string" || !file) {
    return null;
  }
  const real = await fs.realpath(file).catch(() => null);
  if (!real) {
    return null;
  }
  const root = (await realpathOrResolve(path.join(resolveConfigDir(), "media"))) + path.sep;
  if (!real.startsWith(root)) {
    return null;
  }
  const stat = await fs.stat(real).catch(() => null);
  if (!stat?.isFile() || stat.size > PINKIE_SOURCE_IMAGE_MAX_BYTES) {
    return null;
  }
  return (await fs.readFile(real)).toString("base64");
}

function cacheKey(message: Record<string, unknown>, content: unknown[]): string {
  const meta = (message.__openclaw ?? {}) as Record<string, unknown>;
  const id = meta.id ?? message.idempotencyKey ?? meta.idempotencyKey ?? message.timestamp ?? "";
  const dataLength = content.reduce<number>(
    (sum, block) =>
      sum + (isImageBlock(block) && typeof block.data === "string" ? block.data.length : 0),
    0,
  );
  return `${String(id)}:${dataLength}`;
}

export async function pinkieThumbnailOversizedImages(
  messages: unknown[],
  maxSingleMessageBytes: number,
): Promise<unknown[]> {
  if (!Array.isArray(messages) || messages.length === 0) {
    return messages;
  }
  let changed = false;
  const out: unknown[] = [];
  for (const message of messages) {
    const record =
      message && typeof message === "object" ? (message as Record<string, unknown>) : null;
    const content =
      record && String(record.role ?? "").toLowerCase() === "user" && Array.isArray(record.content)
        ? (record.content as unknown[])
        : null;
    const leftOnDisk = content?.some(
      (block) => isImageBlock(block) && block.pinkieDataOnDisk === true,
    );
    const hasImage = content?.some(
      (block) =>
        isImageBlock(block) && (typeof block.data === "string" || block.pinkieDataOnDisk === true),
    );
    if (
      !record ||
      !content ||
      !hasImage ||
      (!leftOnDisk && jsonUtf8Bytes(message) <= maxSingleMessageBytes)
    ) {
      out.push(message);
      continue;
    }
    const key = cacheKey(record, content);
    let slim = pinkieHistoryThumbCache.get(key);
    if (!slim) {
      const blocks: unknown[] = [];
      let imageIndex = 0;
      for (const block of content) {
        if (!isImageBlock(block)) {
          blocks.push(block);
          continue;
        }
        const index = imageIndex++;
        try {
          const data = await pinkieImageBase64(block, record, index);
          if (!data) {
            continue;
          }
          const mimeType = typeof block.mimeType === "string" ? block.mimeType : "image/png";
          const [thumb] = await sanitizeContentBlocksImages(
            [{ type: "image", data, mimeType }],
            "chat.history",
            { maxDimensionPx: PINKIE_THUMB_MAX_DIMENSION_PX, maxBytes: PINKIE_THUMB_MAX_BYTES },
          );
          if (thumb?.type === "image") {
            blocks.push(thumb);
          }
        } catch {
          // Shrinking unavailable: drop this image, keep the words.
        }
      }
      slim = {
        ...record,
        content: blocks,
        __openclaw: {
          ...((record.__openclaw ?? {}) as Record<string, unknown>),
          pinkieImageThumbnail: true,
        },
      };
      if (pinkieHistoryThumbCache.size >= PINKIE_THUMB_CACHE_MAX) {
        const oldest = pinkieHistoryThumbCache.keys().next().value;
        if (oldest !== undefined) {
          pinkieHistoryThumbCache.delete(oldest);
        }
      }
      pinkieHistoryThumbCache.set(key, slim);
    }
    changed = true;
    out.push(slim);
  }
  return changed ? out : messages;
}
