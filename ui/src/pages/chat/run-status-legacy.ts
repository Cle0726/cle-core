import {
  describeRunStatus,
  duration,
  KEEP,
  layoutFor,
  median,
  packOffline,
  PHRASE,
  recordDuration,
  TOOL_PHRASE,
  unpackOffline,
  USUAL_KINDS,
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
  captureDurationEditor: () => (kind: string, samples?: readonly number[]) => boolean;
  refresh: () => Promise<void>;
  render: () => void;
  verifyAlive: (key: string | undefined, isCurrent: () => boolean) => Promise<void>;
};
type LegacySnapshot = Omit<Snapshot, "durations"> & {
  durations: Record<string, readonly number[] | undefined>;
};
type Bridge = {
  readonly state: Readonly<LegacySnapshot> | null;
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

// The retained Product script publishes this complete model + frame API after
// claiming its single body-level bar. A foreign slot by itself is not proof
// of a live presentation (e.g. another consumer may hold a placeholder).
// Never read the state getter just to check ownership.
export function hasForeignRunStatusPresentation(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const host: Host = window;
  const value = host[RUN_STATUS_KEY];
  if (!value || typeof value !== "object" || value === registries.get(host)?.bridge) {
    return false;
  }
  const owner = value as Partial<Bridge>;
  return (
    "state" in owner &&
    typeof owner.describe === "function" &&
    typeof owner.layoutFor === "function" &&
    typeof owner.refresh === "function" &&
    typeof owner.render === "function" &&
    typeof owner.verifyAlive === "function"
  );
}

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

// The retained screenshot driver assigns a phase's sample array and deletes
// individual keys. Keep those two operations writable without exposing the
// provider's actual state or persisting synthetic samples. Each getter has
// its own detached view, fenced to the provider/session that created it.
function compatibilitySnapshot(
  current: Provider,
  isCurrent: () => boolean,
): Readonly<LegacySnapshot> {
  const state = frozenCopy(current.snapshot());
  const edit = current.captureDurationEditor();
  const durations = new Proxy(
    { ...state.durations },
    {
      set(target, key, value: unknown) {
        if (
          typeof key !== "string" ||
          !USUAL_KINDS.has(key) ||
          !Array.isArray(value) ||
          !value.every(
            (sample) => typeof sample === "number" && Number.isFinite(sample) && sample > 0,
          ) ||
          !isCurrent()
        ) {
          return false;
        }
        const samples = Object.freeze(value.slice(-KEEP) as number[]);
        return edit(key, samples) && Reflect.set(target, key, samples);
      },
      deleteProperty(target, key) {
        if (typeof key !== "string" || !isCurrent()) {
          return false;
        }
        return !Object.hasOwn(target, key) || (edit(key) && Reflect.deleteProperty(target, key));
      },
    },
  );
  return Object.freeze({ ...state, durations });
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
        return current ? compatibilitySnapshot(current, () => active() === current) : null;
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
