// Channel meta normalization tests cover required-field precedence and optional field merging.
import { describe, expect, it } from "vitest";
import { normalizeChannelMeta } from "./meta-normalization.js";

describe("normalizeChannelMeta", () => {
  it("fills defaults from the id when nothing is supplied", () => {
    expect(normalizeChannelMeta({ id: "demo" })).toEqual({
      id: "demo",
      label: "demo",
      selectionLabel: "demo",
      docsPath: "/channels/demo",
      blurb: "",
    });
  });

  it("prefers next over existing for required fields", () => {
    const meta = normalizeChannelMeta({
      id: "demo",
      meta: { label: "New", docsPath: "/new", blurb: "b2" },
      existing: { label: "Old", selectionLabel: "Old Sel", docsPath: "/old", blurb: "b1" },
    });
    expect(meta.label).toBe("New");
    expect(meta.selectionLabel).toBe("Old Sel");
    expect(meta.docsPath).toBe("/new");
    expect(meta.blurb).toBe("b2");
  });

  it("derives label from selectionLabel before falling back to id", () => {
    expect(normalizeChannelMeta({ id: "demo", meta: { selectionLabel: "Pick me" } }).label).toBe(
      "Pick me",
    );
  });

  it("ignores blank strings", () => {
    const meta = normalizeChannelMeta({
      id: "demo",
      meta: { label: "   ", docsPath: "" },
      existing: { label: "Kept" },
    });
    expect(meta.label).toBe("Kept");
    expect(meta.docsPath).toBe("/channels/demo");
  });

  it("always uses the supplied id, not a stale one", () => {
    const meta = normalizeChannelMeta({
      id: "real",
      meta: { id: "stale-next" } as never,
      existing: { id: "stale-existing" } as never,
    });
    expect(meta.id).toBe("real");
  });

  it("merges optional leftovers with next overriding existing", () => {
    const meta = normalizeChannelMeta({
      id: "demo",
      meta: { systemImage: "new-icon" } as never,
      existing: { systemImage: "old-icon", detailLabel: "Detail" } as never,
    }) as Record<string, unknown>;
    expect(meta.systemImage).toBe("new-icon");
    expect(meta.detailLabel).toBe("Detail");
  });

  it("accepts null meta and existing", () => {
    expect(normalizeChannelMeta({ id: "demo", meta: null, existing: null }).label).toBe("demo");
  });
});
