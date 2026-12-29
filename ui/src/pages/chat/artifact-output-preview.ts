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
    /\.(?:pdf|docx|xlsx|pptx|csv|tsv|txt|md|markdown|json|log|html?|png|jpe?g|gif|webp|svg|bmp|avif|mp[34]|mov|m4[av]|wav|webm|doc|xls|ppt|wps|dps|et|rtf|od[pts]|epub|ofd|ico|heic|heif|tiff?|psd|mkv|avi|flac|ogg|aac|zip|7z|rar|tar|gz|tgz|stl|obj|glb|dwg|ai|sketch|xmind|ttf|otf|woff2?|eml|msg|ics|vcf|srt|vtt)$/i.test(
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

type ReaderEntry = {
  invalidated: boolean;
  read: (params: ReadParams) => Promise<ArtifactPreview>;
};

type ReaderHandle = ReadPreview & { dispose(): void };
const gatewayEvents = [
  "pinkie:sidebar-gateway-lost",
  "pinkie:sidebar-gateway-ready",
  "pinkie:gateway-reconnected",
] as const;

// The library and main chat cards have separate reader factories. Deletion
// invalidates the removed ID in both, without touching readers in other hosts.
const contextReaders = new WeakMap<ArtifactHostContext, Set<(id: string) => void>>();

export function invalidateArtifactPreview(ctx: ArtifactHostContext, id: string): void {
  contextReaders.get(ctx)?.forEach((invalidate) => invalidate(id));
}

/** Use the output-preview bridge's bounded, version-aware chunk reader. */
export function createArtifactPreviewReader(ctx: ArtifactHostContext): ReaderHandle {
  let readers = new Map<string, ReaderEntry>();
  const pending = new Map<string, Map<ReaderEntry, number>>();
  let disposed = false;

  function identity() {
    const sidebar = ctx.win["__laolaoSidebar"] as { gwRequest?: unknown } | undefined;
    return { sidebar, rpc: sidebar?.gwRequest, request: ctx.request, rpcOk: ctx.rpcOk };
  }
  let owner = identity();
  function matchesOwner() {
    const current = identity();
    return (
      current.sidebar === owner.sidebar &&
      current.rpc === owner.rpc &&
      current.request === owner.request &&
      current.rpcOk === owner.rpcOk
    );
  }
  const reset = () => {
    readers = new Map();
    owner = identity();
  };
  const invalidate = (id: string) => {
    const entry = readers.get(id);
    if (entry) {
      entry.invalidated = true;
      readers.delete(id);
    }
    for (const activeEntry of pending.get(id)?.keys() ?? []) {
      activeEntry.invalidated = true;
    }
  };
  let invalidators = contextReaders.get(ctx);
  if (!invalidators) {
    invalidators = new Set();
    contextReaders.set(ctx, invalidators);
  }
  invalidators.add(invalidate);
  for (const event of gatewayEvents) {
    ctx.win.addEventListener(event, reset);
  }

  function readFor(id: string) {
    let entry = readers.get(id);
    if (entry) {
      readers.delete(id);
    } else {
      const generation = readers;
      const rpcOk = owner.rpcOk;
      const captured: ReaderEntry = {
        invalidated: false,
        read: async (params) => {
          assertCurrent(generation, captured);
          const result = normalizePreview(
            await rpcOk.call(ctx, "pinkie.artifacts.read", { id, ...params }, 30_000),
          );
          assertCurrent(generation, captured);
          return result;
        },
      };
      entry = captured;
    }
    readers.set(id, entry);
    if (readers.size > 8) {
      const oldest = readers.keys().next().value;
      if (oldest !== undefined) {
        readers.delete(oldest);
      }
    }
    return entry;
  }

  function assertCurrent(generation: Map<string, ReaderEntry>, entry: ReaderEntry): void {
    if (disposed || generation !== readers || !matchesOwner()) {
      throw new Error("连接已变化，请重新打开");
    }
    if (entry.invalidated) {
      throw new Error("作品已移除，请重新打开");
    }
  }

  const read: ReadPreview = async (id, v, signal) => {
    if (disposed) {
      return { ok: false, error: "连接已变化，请重新打开" };
    }
    if (!matchesOwner()) {
      reset();
    }
    const generation = readers;
    const entry = readFor(id);
    const active = pending.get(id) ?? new Map();
    pending.set(id, active);
    active.set(entry, (active.get(entry) ?? 0) + 1);
    try {
      signal?.throwIfAborted();
      const bridge = artifactOutputPreview(ctx.win);
      const result = await (bridge?.readPreview?.(entry.read, id, v, signal) ??
        entry.read(v ? { v } : {}));
      // The bridge may return a cached result without invoking our callback.
      signal?.throwIfAborted();
      assertCurrent(generation, entry);
      return result;
    } catch (error) {
      // A changed connection wins over the previous transport's rejection.
      let failure = error;
      try {
        assertCurrent(generation, entry);
      } catch (stale) {
        failure = stale;
      }
      return { ok: false, error: failure instanceof Error ? failure.message : String(failure) };
    } finally {
      const remaining = (active.get(entry) ?? 1) - 1;
      if (remaining) {
        active.set(entry, remaining);
      } else {
        active.delete(entry);
      }
      if (!active.size) {
        pending.delete(id);
      }
    }
  };
  return Object.assign(read, {
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      reset();
      invalidators.delete(invalidate);
      for (const event of gatewayEvents) {
        ctx.win.removeEventListener(event, reset);
      }
    },
  });
}
