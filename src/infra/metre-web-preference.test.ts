// Covers the Metre web preference's fail-closed default and persistence.
import { describe, expect, it } from "vitest";
import { withTempDir } from "../test-utils/temp-dir.js";
import {
  defaultMetreWebEnabled,
  loadMetreWebConfig,
  setMetreWebEnabled,
} from "./metre-web-preference.js";

describe("metre web preference", () => {
  it("fails closed (disabled) when unset", async () => {
    await withTempDir("openclaw-metre-web-pref-", async (baseDir) => {
      expect(defaultMetreWebEnabled()).toBe(false);
      await expect(loadMetreWebConfig(baseDir)).resolves.toEqual({
        enabled: false,
        updatedAtMs: 0,
      });
    });
  });

  it("persists an enabled preference across loads", async () => {
    await withTempDir("openclaw-metre-web-pref-", async (baseDir) => {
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
    await withTempDir("openclaw-metre-web-pref-", async (baseDir) => {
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
    await withTempDir("openclaw-metre-web-pref-", async (baseDir) => {
      await setMetreWebEnabled(true, baseDir);
      await setMetreWebEnabled(false, baseDir);
      await setMetreWebEnabled(true, baseDir);

      await expect(loadMetreWebConfig(baseDir)).resolves.toMatchObject({ enabled: true });
    });
  });
});
