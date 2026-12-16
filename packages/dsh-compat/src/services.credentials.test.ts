// Tests CompatCredentialsService scoping, ref validation and unsupported record APIs.
import { describe, expect, it } from "vitest";
import {
  CompatCredentialsService,
  type CredentialStore,
  UnsupportedHostFeatureError,
} from "./services.js";
import { Context } from "./vendor/cordis/index.js";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const store: CredentialStore = {
    get: async (ref) => data.get(ref),
    set: async (ref, value) => void data.set(ref, value),
    unset: async (ref) => void data.delete(ref),
  };
  return { data, store };
}

async function make(initial: Record<string, string> = {}) {
  const mem = memory(initial);
  const root = new Context();
  await root.plugin(CompatCredentialsService, { store: mem.store });
  const svc = (root as unknown as { credentials: CompatCredentialsService }).credentials;
  return { svc, ...mem };
}

describe("CompatCredentialsService", () => {
  it("resolves a stored value with the community source tag, undefined otherwise", async () => {
    const { svc } = await make({ KEY_1: "v" });
    await expect(svc.resolve("KEY_1")).resolves.toEqual({
      value: "v",
      source: "c.le-community-plugin",
    });
    await expect(svc.resolve("MISSING")).resolves.toBeUndefined();
  });

  it("describe reports configured state and is always writable", async () => {
    const { svc } = await make({ A: "x" });
    await expect(svc.describe("A")).resolves.toEqual({ configured: true, writable: true });
    await expect(svc.describe("B")).resolves.toEqual({ configured: false, writable: true });
  });

  it("set stringifies the value and unset removes it", async () => {
    const { svc, data } = await make();
    await svc.set("N", 5 as unknown as string);
    expect(data.get("N")).toBe("5");
    await svc.unset("N");
    expect(data.has("N")).toBe(false);
  });

  it.each(["", "1abc", "has-dash", "with space", 5 as unknown as string])(
    "rejects invalid ref %j",
    async (ref) => {
      const { svc } = await make();
      await expect(svc.resolve(ref)).rejects.toThrow(TypeError);
      await expect(svc.set(ref, "v")).rejects.toThrow("must match");
    },
  );

  it("exposes no login records and refuses to modify them", async () => {
    const { svc } = await make();
    await expect(svc.readRecord()).resolves.toBeUndefined();
    await expect(svc.describeRecord()).resolves.toEqual({ configured: false, writable: false });
    await expect(svc.listRecords()).resolves.toEqual([]);
    expect(() => svc.modifyRecord()).toThrow(UnsupportedHostFeatureError);
    expect(() => svc.deleteRecord()).toThrow(UnsupportedHostFeatureError);
  });
});
