// Covers the Metre web preference's fail-closed default and persistence.
import { describe, expect, it } from "vitest";
import type { DB } from "../state/openclaw-state-db.generated.js";
import {
  closeOpenClawStateDatabaseForTest,
  openOpenClawStateDatabase,
} from "../state/openclaw-state-db.js";
import { withTempDir } from "../test-utils/temp-dir.js";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "./kysely-sync.js";
import {
  defaultMetreWebEnabled,
  loadMetreWebConfig,
  setMetreWebEnabled,
} from "./metre-web-preference.js";

// Closes the cached shared-state handle before the temp dir is removed: on Windows an
// open sqlite/-shm file fails the directory's unlink with EBUSY.
async function withMetreWebPrefTempDir<T>(run: (baseDir: string) => Promise<T>): Promise<T> {
  return withTempDir("openclaw-metre-web-pref-", async (baseDir) => {
    try {
      return await run(baseDir);
    } finally {
      closeOpenClawStateDatabaseForTest();
    }
  });
}

describe("metre web preference", () => {
  it("fails closed (disabled) when unset", async () => {
    await withMetreWebPrefTempDir(async (baseDir) => {
      expect(defaultMetreWebEnabled()).toBe(false);
      await expect(loadMetreWebConfig(baseDir)).resolves.toEqual({
        enabled: false,
        updatedAtMs: 0,
      });
    });
  });

  it.each([-1, 2])(
    "keeps the new frontend disabled for an invalid stored flag %i",
    async (enabled) => {
      await withMetreWebPrefTempDir(async (baseDir) => {
        const { db } = openOpenClawStateDatabase({
          env: { ...process.env, OPENCLAW_STATE_DIR: baseDir },
        });
        const state = getNodeSqliteKysely<Pick<DB, "metre_web_config">>(db);
        executeSqliteQuerySync(
          db,
          state.insertInto("metre_web_config").values({
            config_key: "default",
            enabled,
            updated_at_ms: 123,
          }),
        );
        await expect(loadMetreWebConfig(baseDir)).resolves.toEqual({
          enabled: false,
          updatedAtMs: 123,
        });
        await setMetreWebEnabled(true, baseDir);
        await expect(loadMetreWebConfig(baseDir)).resolves.toMatchObject({ enabled: true });
      });
    },
  );

  it("persists an enabled preference across loads", async () => {
    await withMetreWebPrefTempDir(async (baseDir) => {
      const saved = await setMetreWebEnabled(true, baseDir);
      expect(saved.enabled).toBe(true);
      expect(saved.updatedAtMs).toBeGreaterThan(0);

      await expect(loadMetreWebConfig(baseDir)).resolves.toEqual({
        enabled: true,
        updatedAtMs: saved.updatedAtMs,
      });
    });
  });

  it("persists a disabled preference after re-toggling", async () => {
    await withMetreWebPrefTempDir(async (baseDir) => {
      await setMetreWebEnabled(true, baseDir);
      const saved = await setMetreWebEnabled(false, baseDir);
      expect(saved.enabled).toBe(false);

      await expect(loadMetreWebConfig(baseDir)).resolves.toEqual({
        enabled: false,
        updatedAtMs: saved.updatedAtMs,
      });
    });
  });

  it("replaces the stored row rather than accumulating history", async () => {
    await withMetreWebPrefTempDir(async (baseDir) => {
      await setMetreWebEnabled(true, baseDir);
      await setMetreWebEnabled(false, baseDir);
      await setMetreWebEnabled(true, baseDir);

      await expect(loadMetreWebConfig(baseDir)).resolves.toMatchObject({ enabled: true });
    });
  });
});
