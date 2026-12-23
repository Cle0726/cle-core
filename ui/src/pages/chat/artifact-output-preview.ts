// Artifact callers resolve the existing Product/native preview contract at
// use time. Keeping the gateway adapter here also preserves standalone legacy
// coexistence: neither artifacts nor the renderer has to publish a new global.
import type { ArtifactHostContext } from "./artifact-dialogs.ts";

export interface ArtifactPreview {
  ok: boolean;
  error?: string;
  data?: string;
  mime?: string;
  encoding?: string;
  size?: number;
  tooLarge?: boolean;
  unsupported?: boolean;
  v?: number | string;
  next?: number;
}

export interface PreviewCardItem {
  id: string;
  path: string;
  title: string;
  kind?: string;
  exists?: boolean;
  total?: number;
}

export interface PreviewCardVersion {
  v: number | string;
  size?: number;
  snapshot?: boolean;
}

type ReadParams = { v?: number | string; offset?: number };
type ReadPreview = (
  id: string,
  v?: number | string,
  signal?: AbortSignal,
) => Promise<ArtifactPreview>;

interface PreviewBridge {
  render?: (
    host: HTMLElement,
    ext: string,
    preview: ArtifactPreview,
    title: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readPreview?: (
    read: (params: ReadParams) => Promise<ArtifactPreview>,
    id: string,
    v?: number | string,
    signal?: AbortSignal,
  ) => Promise<ArtifactPreview>;
  isDocument?: (path: string) => boolean;
  canOpen?: (path: string) => boolean;
  mountCard?: (
    card: HTMLElement,
    item: PreviewCardItem,
    version: PreviewCardVersion,
    open: () => unknown,
    read: ReadPreview,
  ) => void;
  mountExisting?: (
    reply: Element,
    entries: Map<string, { item: PreviewCardItem; version: PreviewCardVersion }>,
    open: (id: string, options: { v: number | string }) => unknown,
    read: ReadPreview,
  ) => void;
  findTurn?: (groups: Element[], item: PreviewCardItem) => { reply: Element } | null;
}

export function artifactOutputPreview(win: object): PreviewBridge | undefined {
  return (win as { Pinkie?: { outputPreview?: PreviewBridge } }).Pinkie?.outputPreview;
}

/** Never treat previewing a generated script as consent to execute it. */
export function artifactCanOpen(win: object, path: string): boolean {
  const allowed =
    /\.(?:pdf|docx|xlsx|pptx|csv|tsv|txt|md|markdown|json|log|html?|png|jpe?g|gif|webp|svg|bmp|avif|mp[34]|mov|m4[av]|wav|webm)$/i.test(
      path,
    );
  return allowed && (artifactOutputPreview(win)?.canOpen?.(path) ?? true);
}

function normalizePreview(value: Record<string, unknown>): ArtifactPreview {
  return {
    ok: Boolean(value.ok),
    error: typeof value.error === "string" ? value.error : undefined,
    data: typeof value.data === "string" ? value.data : undefined,
    mime: typeof value.mime === "string" ? value.mime : undefined,
    encoding: typeof value.encoding === "string" ? value.encoding : undefined,
    size: typeof value.size === "number" ? value.size : undefined,
    tooLarge: Boolean(value.tooLarge),
    unsupported: Boolean(value.unsupported),
    v: typeof value.v === "number" || typeof value.v === "string" ? value.v : undefined,
    next: typeof value.next === "number" ? value.next : undefined,
  };
}

/** Use the output-preview bridge's bounded, version-aware chunk reader. */
export function createArtifactPreviewReader(ctx: ArtifactHostContext): ReadPreview {
  // The native bridge keys its version cache by reader identity. Keep a stable
  // callback for each recently used artifact, but never share a closure across
  // IDs or host contexts. The bridge still invalidates on gateway changes.
  const readers = new Map<string, (params: ReadParams) => Promise<ArtifactPreview>>();
  function readFor(id: string) {
    let read = readers.get(id);
    if (read) {
      readers.delete(id);
    } else {
      read = async (params) =>
        normalizePreview(await ctx.rpcOk("pinkie.artifacts.read", { id, ...params }, 30_000));
    }
    readers.set(id, read);
    // Bound the number of live per-reader caches; versions are bounded by the
    // bridge itself. In-flight reads keep their own closure until settlement.
    if (readers.size > 8) {
      const oldest = readers.keys().next().value;
      if (oldest !== undefined) {
        readers.delete(oldest);
      }
    }
    return read;
  }
  return async (id, v, signal) => {
    try {
      signal?.throwIfAborted();
      const bridge = artifactOutputPreview(ctx.win);
      const read = readFor(id);
      return await (bridge?.readPreview?.(read, id, v, signal) ?? read(v ? { v } : {}));
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
}
