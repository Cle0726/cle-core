// Hook install record tests cover merging records into hooks.internal.installs.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { recordHookInstall } from "./installs.js";

describe("recordHookInstall", () => {
  it("adds a record with a generated installedAt timestamp", () => {
    const next = recordHookInstall(
      {} as OpenClawConfig,
      {
        hookId: "pack",
        source: "npm",
      } as never,
    );
    const record = next.hooks?.internal?.installs?.pack as {
      source?: string;
      installedAt?: string;
    };
    expect(record.source).toBe("npm");
    expect(Number.isNaN(Date.parse(record.installedAt ?? ""))).toBe(false);
  });

  it("keeps an explicit installedAt", () => {
    const next = recordHookInstall(
      {} as OpenClawConfig,
      {
        hookId: "pack",
        source: "npm",
        installedAt: "2020-01-01T00:00:00.000Z",
      } as never,
    );
    expect(next.hooks?.internal?.installs?.pack?.installedAt).toBe("2020-01-01T00:00:00.000Z");
  });

  it("merges over an existing record and preserves other installs", () => {
    const cfg = {
      hooks: {
        internal: {
          enabled: true,
          installs: {
            pack: { source: "npm", version: "1.0.0", installedAt: "2020-01-01T00:00:00.000Z" },
            other: { source: "git" },
          },
        },
      },
    } as unknown as OpenClawConfig;
    const next = recordHookInstall(cfg, { hookId: "pack", version: "2.0.0" } as never);
    const installs = next.hooks?.internal?.installs as Record<string, Record<string, unknown>>;
    expect(installs.pack).toMatchObject({ source: "npm", version: "2.0.0" });
    expect(installs.other).toEqual({ source: "git" });
    expect(next.hooks?.internal?.enabled).toBe(true);
  });

  it("does not mutate the input config", () => {
    const cfg = {} as OpenClawConfig;
    recordHookInstall(cfg, { hookId: "pack", source: "npm" } as never);
    expect(cfg).toEqual({});
  });
});
