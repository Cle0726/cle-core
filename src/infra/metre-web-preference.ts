// Stores the operator preference that gates the standalone Metre web frontend.
import type { DB as OpenClawStateKyselyDatabase } from "../state/openclaw-state-db.generated.js";
import {
  openOpenClawStateDatabase,
  runOpenClawStateWriteTransaction,
} from "../state/openclaw-state-db.js";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "./kysely-sync.js";

// The Metre web preference fails closed: a fresh install or an unreadable row must never
// expose the new frontend by accident.
const DEFAULT_METRE_WEB_ENABLED = false;
const METRE_WEB_CONFIG_KEY = "default";

type MetreWebConfig = {
  enabled: boolean;
  updatedAtMs: number;
};

type MetreWebConfigDatabase = Pick<OpenClawStateKyselyDatabase, "metre_web_config">;

function openStateDatabase(stateDir?: string) {
  return openOpenClawStateDatabase({
    env: stateDir ? { ...process.env, OPENCLAW_STATE_DIR: stateDir } : process.env,
  });
}

/** Return the fail-closed default for the Metre web preference. */
export function defaultMetreWebEnabled(): boolean {
  return DEFAULT_METRE_WEB_ENABLED;
}

/** Load the persisted Metre web preference, falling back to the fail-closed default. */
export async function loadMetreWebConfig(baseDir?: string): Promise<MetreWebConfig> {
  const database = openStateDatabase(baseDir);
  const metreWebDb = getNodeSqliteKysely<MetreWebConfigDatabase>(database.db);
  const row = executeSqliteQuerySync(
    database.db,
    metreWebDb
      .selectFrom("metre_web_config")
      .select(["enabled", "updated_at_ms"])
      .where("config_key", "=", METRE_WEB_CONFIG_KEY),
  ).rows[0];
  if (!row) {
    return { enabled: defaultMetreWebEnabled(), updatedAtMs: 0 };
  }
  return {
    enabled: row.enabled !== 0,
    updatedAtMs: row.updated_at_ms,
  };
}

/** Persist the configured Metre web preference. */
export async function setMetreWebEnabled(
  enabled: boolean,
  baseDir?: string,
): Promise<MetreWebConfig> {
  const normalized = enabled === true;
  const updatedAtMs = Date.now();
  runOpenClawStateWriteTransaction(
    ({ db }) => {
      const metreWebDb = getNodeSqliteKysely<MetreWebConfigDatabase>(db);
      executeSqliteQuerySync(
        db,
        metreWebDb.deleteFrom("metre_web_config").where("config_key", "=", METRE_WEB_CONFIG_KEY),
      );
      executeSqliteQuerySync(
        db,
        metreWebDb.insertInto("metre_web_config").values({
          config_key: METRE_WEB_CONFIG_KEY,
          enabled: normalized ? 1 : 0,
          updated_at_ms: updatedAtMs,
        }),
      );
    },
    baseDir ? { env: { ...process.env, OPENCLAW_STATE_DIR: baseDir } } : {},
  );
  return {
    enabled: normalized,
    updatedAtMs,
  };
}
