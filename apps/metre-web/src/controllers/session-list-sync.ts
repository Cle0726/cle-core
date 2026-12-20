import type { GatewayClient } from "../transport/gateway-client.js";
import { isSessionRow, type SessionRow, type SessionsListResult } from "../transport/rpc-types.js";

type SessionSyncGateway = Pick<GatewayClient, "getState" | "onEvent" | "onState" | "request">;

interface SessionListSyncOptions {
  readonly onSnapshot: (rows: readonly SessionRow[]) => void;
  readonly onConnectedSnapshot?: () => void;
}

// Keep legacy/no-response startup responsive without issuing two reads on a healthy link.
const SUBSCRIPTION_GRACE_MS = 250;

interface Connection {
  starting: Promise<void> | null;
  issued: number;
  committed: number;
}

/** Owns only the gateway session-list subscription and the published sidebar snapshot. */
export function bindSessionListSync(gateway: SessionSyncGateway, options: SessionListSyncOptions) {
  let current: Connection | null = null;
  let confirmedArchives: readonly SessionRow[] = [];
  let disposed = false;

  async function read(params: Readonly<Record<string, unknown>>): Promise<SessionRow[] | null> {
    const payload = (await gateway.request("sessions.list", params)) as SessionsListResult | null;
    if (!Array.isArray(payload?.sessions)) {
      return null;
    }
    // Match buildSessionTree: keep the latest timestamp, with the last row
    // winning ties. Map replacement preserves the key's original position.
    const byKey = new Map<string, SessionRow>();
    for (const row of payload.sessions) {
      if (!isSessionRow(row) || !row.key.trim()) {
        continue;
      }
      const prior = byKey.get(row.key);
      if (!prior || (prior.updatedAt ?? 0) <= (row.updatedAt ?? 0)) {
        byKey.set(row.key, row);
      }
    }
    const rows = [...byKey.values()];
    // Only an explicitly empty list confirms that all previous rows are gone.
    return payload.sessions.length > 0 && rows.length === 0 ? null : rows;
  }

  async function load(connection: Connection): Promise<void> {
    const revision = ++connection.issued;
    try {
      const [active, archiveRead] = await Promise.all([
        read({}),
        read({ archived: true }).catch(() => null),
      ]);
      if (current !== connection || revision <= connection.committed || active === null) {
        return;
      }

      // An archive read failure is not an empty result. A confirmed active row still
      // supersedes any archived copy, so a later partial read cannot resurrect it.
      const seen = new Set(active.map((row) => row.key));
      confirmedArchives = (archiveRead ?? confirmedArchives).filter((row) => !seen.has(row.key));
      connection.committed = revision;
      options.onSnapshot([
        ...active,
        ...confirmedArchives.map((row) => Object.assign({}, row, { archived: true })),
      ]);
    } catch {
      // If the active list is unavailable, leave the entire previous snapshot alone.
    }
  }

  async function subscribe(): Promise<boolean> {
    try {
      const ack = (await gateway.request("sessions.subscribe", {})) as { subscribed?: boolean } | null;
      return ack?.subscribed === true;
    } catch {
      // Older gateways and accounts denied this method still get a snapshot.
      return false;
    }
  }

  async function subscribeThenLoad(connection: Connection): Promise<void> {
    const registered = subscribe();
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const answeredInTime = await Promise.race([
      registered.then(() => true),
      new Promise<false>((resolve) => {
        graceTimer = setTimeout(() => resolve(false), SUBSCRIPTION_GRACE_MS);
      }),
    ]);
    clearTimeout(graceTimer);
    if (current !== connection) {
      return;
    }
    // The server registers before acknowledging. Reads made after the ack cover
    // the event gap; if the ack is slow, re-read after it without stalling startup.
    connection.starting = null;
    if (!answeredInTime) {
      void registered.then((subscribed) => {
        if (subscribed && current === connection) {
          return load(connection);
        }
      });
    }
    await load(connection);
    if (current === connection) {
      options.onConnectedSnapshot?.();
    }
  }

  function connect(): void {
    if (current !== null || disposed) {
      return;
    }
    const connection: Connection = { starting: null, issued: 0, committed: 0 };
    current = connection;
    connection.starting = Promise.resolve().then(() =>
      current === connection ? subscribeThenLoad(connection) : undefined,
    );
  }

  function refresh(): Promise<void> {
    const connection = current;
    if (!connection) {
      return Promise.resolve();
    }
    return connection.starting ?? load(connection);
  }

  const unbindEvent = gateway.onEvent((frame) => {
    if (frame.event === "sessions.changed") {
      void refresh();
    }
  });
  const unbindState = gateway.onState((state) => {
    if (state === "connected") {
      connect();
    } else {
      current = null;
    }
  });
  if (gateway.getState() === "connected") {
    connect();
  }

  return {
    refresh,
    dispose() {
      disposed = true;
      current = null;
      unbindEvent();
      unbindState();
    },
  };
}
