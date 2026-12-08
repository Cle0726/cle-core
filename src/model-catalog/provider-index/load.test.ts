// Provider-index loader tests cover bundled default, caller-supplied source, and empty-index fallback.
import { describe, expect, it } from "vitest";
import { loadOpenClawProviderIndex } from "./load.js";
import { OPENCLAW_PROVIDER_INDEX } from "./openclaw-provider-index.js";

describe("loadOpenClawProviderIndex", () => {
  it("loads the bundled index by default", () => {
    const index = loadOpenClawProviderIndex();

    expect(index.version).toBe(1);
    expect(Object.keys(index.providers)).toEqual(
      Object.keys(OPENCLAW_PROVIDER_INDEX.providers).toSorted(),
    );
  });

  it("normalizes caller-supplied sources", () => {
    const index = loadOpenClawProviderIndex({
      version: 1,
      providers: {
        Acme: { id: "acme", name: " Acme ", plugin: { id: "acme" } },
      },
    });

    expect(index.providers.acme?.name).toBe("Acme");
    expect(index.providers.acme?.plugin.id).toBe("acme");
  });

  it.each([null, "nope", 42, [], { version: 2, providers: {} }, { version: 1 }])(
    "falls back to an empty v1 index for invalid source %j",
    (source) => {
      expect(loadOpenClawProviderIndex(source)).toEqual({ version: 1, providers: {} });
    },
  );

  it("drops invalid providers but keeps valid ones", () => {
    const index = loadOpenClawProviderIndex({
      version: 1,
      providers: {
        broken: { id: "broken" },
        mismatch: { id: "other", name: "Other", plugin: { id: "other" } },
        good: { id: "good", name: "Good", plugin: { id: "good" } },
      },
    });

    expect(Object.keys(index.providers)).toEqual(["good"]);
  });
});
