/**
 * K6-16 artifact library runtime controller.
 *
 * Pure state machine for the injected "作品库" (artifact library) list:
 * kind filter / cross-mode scope / text query / cursor pagination. No DOM,
 * no CSS, no window globals, no IntersectionObserver. Gateway requests are
 * injected by the host; errors surface as Chinese status.
 *
 * `pinkie.artifacts.*` RPCs live in super-pinkie rich-runtime; cle-core has
 * the `ArtifactDownloadResult` types and workspace UI but not these RPCs.
 */

export type ArtifactItem = {
  id: string;
  kind?: string;
  title?: string;
  path?: string;
  [key: string]: unknown;
};

export type ArtifactListResult = {
  ok?: boolean;
  error?: string;
  items?: ArtifactItem[];
  cursor?: string | null;
};

export type ArtifactRequest = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

export type ArtifactLibrarySnapshot = {
  kind: string;
  allModes: boolean;
  query: string;
  items: ArtifactItem[];
  cursor: string | null;
  loading: boolean;
  error: string;
  seq: number;
};

export type ArtifactLibraryControllerOptions = {
  request: ArtifactRequest;
  onChange?: (snapshot: ArtifactLibrarySnapshot) => void;
};

export type ArtifactLibraryControllerApi = {
  setKind: (kind: string) => void;
  setAllModes: (allModes: boolean) => void;
  setQuery: (query: string) => void;
  load: () => Promise<void>;
  loadMore: () => Promise<void>;
  getSnapshot: () => ArtifactLibrarySnapshot;
  dispose: () => void;
};

const EMPTY: ArtifactLibrarySnapshot = {
  kind: "all",
  allModes: false,
  query: "",
  items: [],
  cursor: null,
  loading: false,
  error: "",
  seq: 0,
};

export function createArtifactLibraryController(
  options: ArtifactLibraryControllerOptions,
): ArtifactLibraryControllerApi {
  let snapshot: ArtifactLibrarySnapshot = EMPTY;
  let disposed = false;
  let inFlight = 0;

  const emit = (): void => {
    if (!disposed) {
      options.onChange?.({ ...snapshot });
    }
  };

  const patch = (next: Partial<ArtifactLibrarySnapshot>): void => {
    snapshot = { ...snapshot, ...next };
    emit();
  };

  const params = (cursor?: string): Record<string, unknown> => ({
    ...(snapshot.kind !== "all" ? { kind: snapshot.kind } : {}),
    ...(snapshot.query ? { query: snapshot.query } : {}),
    ...(cursor ? { cursor } : {}),
  });

  async function load(reset: boolean): Promise<void> {
    if (disposed) {
      return;
    }
    // A fresh load (filter/query change) supersedes any in-flight first page;
    // only pagination is serialized.
    if (!reset && snapshot.loading) {
      return;
    }
    const seq = reset ? snapshot.seq + 1 : snapshot.seq;
    patch({ loading: true, error: "", ...(reset ? { seq, items: [], cursor: null } : {}) });
    const mine = seq;
    inFlight += 1;
    try {
      const result = (await options.request(
        "pinkie.artifacts.list",
        params(reset ? undefined : (snapshot.cursor ?? undefined)),
        20_000,
      )) as ArtifactListResult;
      if (disposed || mine !== snapshot.seq || inFlight === 0) {
        return;
      }
      if (result?.ok === false) {
        patch({ loading: false, error: result.error || "没有找到作品" });
        return;
      }
      const items = Array.isArray(result?.items) ? result.items : [];
      patch({
        loading: false,
        items: reset ? items : [...snapshot.items, ...items],
        cursor: typeof result?.cursor === "string" ? result.cursor : null,
      });
    } catch (error) {
      if (!disposed && mine === snapshot.seq) {
        patch({
          loading: false,
          error: error instanceof Error && error.message ? error.message : "没有找到作品",
        });
      }
    } finally {
      inFlight = Math.max(0, inFlight - 1);
    }
  }

  return {
    setKind: (kind) => {
      patch({ kind });
      void load(true);
    },
    setAllModes: (allModes) => {
      patch({ allModes });
      void load(true);
    },
    setQuery: (query) => {
      patch({ query });
      void load(true);
    },
    load: () => load(true),
    loadMore: () => load(false),
    getSnapshot: () => snapshot,
    dispose: () => {
      disposed = true;
    },
  };
}
