import {
  describeRunStatus,
  duration,
  layoutFor,
  median,
  packOffline,
  PHRASE,
  recordDuration,
  TOOL_PHRASE,
  unpackOffline,
  type RunStatusDurations,
  type RunStatusEnded,
  type RunStatusGatewayStatus,
  type RunStatusLive,
  type RunStatusInput,
} from "./run-status-describe.ts";
import { createRunStatusPlacement } from "./run-status-layout.ts";
import { ING } from "./tool-kind.ts";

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
  render: () => void;
  verifyAlive: (key: string | undefined, isCurrent: () => boolean) => Promise<void>;
};
type Bridge = {
  readonly state: Readonly<Snapshot> | null;
  describe: typeof describeRunStatus;
  duration: typeof duration;
  layoutFor: typeof layoutFor;
  median: typeof median;
  recordDuration: typeof recordDuration;
  packOffline: typeof packOffline;
  unpackOffline: typeof unpackOffline;
  readonly PHRASE: Readonly<typeof PHRASE>;
  readonly TOOL_PHRASE: Readonly<typeof TOOL_PHRASE>;
  refresh: () => Promise<void>;
  render: (force?: boolean) => void;
  verifyAlive: (key?: string) => Promise<void>;
};
const RUN_STATUS_KEY = "__pinkieRunStatus";
type Host = Window & { [RUN_STATUS_KEY]?: unknown };
type Registry = {
  providers: Map<Provider, boolean>;
  placement: ReturnType<typeof createRunStatusPlacement>;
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

/** Publish the existing read-only Metre consumer and pure model contracts. In split mode
 * the active pane, not the first-mounted pane or a matching session key, owns
 * the snapshot, read-only refresh/liveness checks, and existing frame render. An earlier Product owner is untouched.
 */
export function registerLegacyRunStatus(provider: Provider): {
  setVisible: (visible: boolean) => void;
  dispose: () => void;
} {
  const inactive = { setVisible: () => {}, dispose: () => {} };
  if (typeof window === "undefined") {
    return inactive;
  }
  const host: Host = window;
  let registry = registries.get(host);
  if (registry && host[RUN_STATUS_KEY] !== registry.bridge) {
    // A different owner has replaced the bridge. Never overwrite it.
    return inactive;
  }
  if (!registry) {
    if (host[RUN_STATUS_KEY] !== undefined) {
      return inactive;
    }
    const providers = new Map<Provider, boolean>();
    const active = () =>
      host[RUN_STATUS_KEY] === bridge
        ? [...providers.keys()].find((candidate) => candidate.isActive())
        : undefined;
    const bridge: Bridge = Object.freeze({
      // Compatibility reads use the same pure model as the native status view.
      // No state update, storage write, DOM read or gateway action is involved.
      describe: (input?: RunStatusInput, toolKindIng: Readonly<Record<string, string>> = ING) =>
        describeRunStatus(input, toolKindIng),
      duration,
      layoutFor,
      median,
      recordDuration,
      packOffline,
      unpackOffline,
      PHRASE: frozenCopy(PHRASE),
      TOOL_PHRASE: frozenCopy(TOOL_PHRASE),
      get state() {
        const current = active();
        return current ? frozenCopy(current.snapshot()) : null;
      },
      async refresh() {
        await active()?.refresh();
      },
      render() {
        active()?.render();
      },
      async verifyAlive(key) {
        const current = active();
        if (current) {
          await current.verifyAlive(key, () => active() === current);
        }
      },
    });
    try {
      host[RUN_STATUS_KEY] = bridge;
    } catch {
      // Some hosts may have an immutable compatibility slot.
      return inactive;
    }
    const placement = createRunStatusPlacement(
      host,
      () => {
        const current = active();
        return current && providers.get(current) ? current : undefined;
      },
      () => host[RUN_STATUS_KEY] === bridge,
    );
    registry = { providers, bridge, placement };
    registries.set(host, registry);
  }
  const owner = registry;
  owner.providers.set(provider, false);
  return {
    setVisible(visible) {
      if (owner.providers.has(provider)) {
        owner.providers.set(provider, visible);
        owner.placement.sync();
      }
    },
    dispose() {
      if (!owner.providers.delete(provider)) {
        return;
      }
      if (owner.providers.size === 0 && registries.get(host) === owner) {
        owner.placement.dispose();
        registries.delete(host);
        if (host[RUN_STATUS_KEY] === owner.bridge) {
          delete host[RUN_STATUS_KEY];
        }
      } else {
        owner.placement.sync();
      }
    },
  };
}
