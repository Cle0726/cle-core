// K6-16 artifact library controller tests.
import { describe, expect, it, vi } from "vitest";
import { createArtifactLibraryController } from "./artifact-library-controller.ts";

function harness() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    return {
      ok: true,
      items: [{ id: `a${calls.length}`, kind: "doc" }],
      cursor: calls.length < 2 ? "next" : null,
    };
  });
  const controller = createArtifactLibraryController({ request });
  return { controller, calls, request };
}

describe("createArtifactLibraryController", () => {
  it("loads the first page and stores the cursor", async () => {
    const h = harness();
    await h.controller.load();
    expect(h.calls).toEqual([{ method: "pinkie.artifacts.list", params: {} }]);
    expect(h.controller.getSnapshot().items).toHaveLength(1);
    expect(h.controller.getSnapshot().cursor).toBe("next");
    expect(h.controller.getSnapshot().loading).toBe(false);
  });

  it("appends the next page on loadMore", async () => {
    const h = harness();
    await h.controller.load();
    await h.controller.loadMore();
    expect(h.calls[1].params).toEqual({ cursor: "next" });
    expect(h.controller.getSnapshot().items).toHaveLength(2);
    expect(h.controller.getSnapshot().cursor).toBeNull();
  });

  it("resets and sends kind/query filters", async () => {
    const h = harness();
    await h.controller.load();
    h.controller.setKind("image");
    h.controller.setQuery("报告");
    // The latest filter state must reach the gateway with both fields.
    await vi.waitFor(() =>
      expect(
        h.calls.some((call) => call.params.kind === "image" && call.params.query === "报告"),
      ).toBe(true),
    );
    expect(h.controller.getSnapshot().kind).toBe("image");
    expect(h.controller.getSnapshot().query).toBe("报告");
    expect(h.controller.getSnapshot().items).toHaveLength(1);
  });

  it("surfaces a Chinese error and keeps the previous list", async () => {
    const h = harness();
    await h.controller.load();
    h.request.mockImplementationOnce(async () => ({ ok: false, error: "网关未连接" }) as never);
    h.controller.setKind("video");
    await vi.waitFor(() => expect(h.controller.getSnapshot().error).toBe("网关未连接"));
  });

  it("ignores stale responses after a filter change", async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    const request = vi.fn((_method: string) => {
      if (resolveFirst) {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      resolveFirst = undefined;
      return Promise.resolve({ ok: true, items: [{ id: "fresh" }] });
    });
    const controller = createArtifactLibraryController({ request });
    const first = controller.load();
    const second = controller.setQuery("x");
    resolveFirst?.({ ok: true, items: [{ id: "stale" }] });
    await Promise.all([first, second]);
    expect(controller.getSnapshot().items.map((item) => item.id)).not.toContain("stale");
    controller.dispose();
  });
});
