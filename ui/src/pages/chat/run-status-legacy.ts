import type {
  RunStatusDurations,
  RunStatusEnded,
  RunStatusGatewayStatus,
  RunStatusLive,
} from "./run-status-describe.ts";

type Snapshot = {
  key: string;
  live: RunStatusLive & { toolError: number };
  status: RunStatusGatewayStatus | null;
  conn: { online: boolean; attempt: number };
  phase: { key: string; kind: string; since: number };
  durations: RunStatusDurations;
  ended: RunStatusEnded | null;
};
type Provider = {
  isActive: () => boolean;
  snapshot: () => Snapshot;
  refresh: () => Promise<void>;
};
type Bridge = {
  readonly state: Readonly<Snapshot> | null;
  refresh: () => Promise<void>;
};
const RUN_STATUS_KEY = "__pinkieRunStatus";
type Host = Window & { [RUN_STATUS_KEY]?: unknown };
type Registry = {
  providers: Set<Provider>;
  bridge: Bridge;
};

const registries = new WeakMap<Host, Registry>();

// Gateway snapshots and run state are JSON-shaped. Never expose their mutable
// objects or arrays to the legacy readers.
function frozenCopy<T>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(value.map(frozenCopy)) as T;
  }
  if (value && typeof value === "object") {
    return Object.freeze(
      Object.fromEntries(Object.entries(value).map(([key, item]) => [key, frozenCopy(item)])),
    ) as T;
  }
  return value;
}

/** Publish only the existing read-only Metre consumer contract. In split mode
 * the active pane, not the first-mounted pane or a matching session key, owns
 * the snapshot and read-only refresh. An earlier Product owner is untouched.
 */
export function registerLegacyRunStatus(provider: Provider): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const host: Host = window;
  let registry = registries.get(host);
  if (registry && host[RUN_STATUS_KEY] !== registry.bridge) {
    // A different owner has replaced the bridge. Never overwrite it.
    return () => {};
  }
  if (!registry) {
    if (host[RUN_STATUS_KEY] !== undefined) {
      return () => {};
    }
    const providers = new Set<Provider>();
    const active = () =>
      host[RUN_STATUS_KEY] === bridge
        ? [...providers].find((candidate) => candidate.isActive())
        : undefined;
    const bridge: Bridge = Object.freeze({
      get state() {
        const current = active();
        return current ? frozenCopy(current.snapshot()) : null;
      },
      async refresh() {
        await active()?.refresh();
      },
    });
    try {
      host[RUN_STATUS_KEY] = bridge;
    } catch {
      // Some hosts may have an immutable compatibility slot.
      return () => {};
    }
    registry = { providers, bridge };
    registries.set(host, registry);
  }
  const owner = registry;
  owner.providers.add(provider);
  return () => {
    owner.providers.delete(provider);
    if (owner.providers.size === 0 && registries.get(host) === owner) {
      registries.delete(host);
      if (host[RUN_STATUS_KEY] === owner.bridge) {
        delete host[RUN_STATUS_KEY];
      }
    }
  };
}
