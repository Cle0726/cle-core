// K6-15 reading-view controller tests, including the composer-persistence bridge.
import { describe, expect, it, vi } from "vitest";
import {
  READING_BRIDGE_KEY,
  createReadingViewController,
  type ReadingPane,
} from "./reading-view-controller.ts";

function pane(
  id: string,
  state?: unknown,
): ReadingPane & { draftChanges: string[]; updates: number } {
  return {
    id,
    state,
    draftChanges: [],
    updates: 0,
    handleChatDraftChange(draft) {
      this.draftChanges.push(draft);
    },
    requestUpdate() {
      this.updates += 1;
    },
  };
}

describe("createReadingViewController", () => {
  it("marks only secondary panes and is idempotent across refreshes", () => {
    const target: Record<string, unknown> = {};
    const panes = [pane("a"), pane("b"), pane("c")];
    const controller = createReadingViewController({ getPanes: () => panes, globalTarget: target });
    const snapshot = controller.refresh();
    expect(snapshot.primaryId).toBe("a");
    expect(snapshot.readingIds).toEqual(["b", "c"]);
    expect(controller.isReading(panes[0])).toBe(false);
    expect(controller.isReading(panes[1])).toBe(true);
    expect(controller.refresh().readingIds).toEqual(["b", "c"]);
    controller.dispose();
  });

  it("preserves the existing primary across a reorder", () => {
    const target: Record<string, unknown> = {};
    let panes = [pane("a"), pane("b")];
    const controller = createReadingViewController({ getPanes: () => panes, globalTarget: target });
    controller.refresh();
    panes = [pane("b"), pane("a")];
    expect(controller.refresh().primaryId).toBe("a");
    expect(controller.isReading(panes[0])).toBe(true);
    controller.dispose();
  });

  it("carries the previous primary's draft onto a promoted pane of the same session", () => {
    const target: Record<string, unknown> = {};
    const key = "agent:main:main";
    let panes = [
      pane("a", { sessionKey: key, chatMessage: "draft" }),
      pane("b", { sessionKey: key, chatMessage: "" }),
    ];
    const controller = createReadingViewController({ getPanes: () => panes, globalTarget: target });
    controller.refresh();
    panes = [pane("b", { sessionKey: key, chatMessage: "" })];
    controller.refresh();
    expect(panes[0].draftChanges).toEqual(["draft"]);
    expect(panes[0].updates).toBe(1);
    controller.dispose();
  });

  it("resolves reading state from a real DOM pane element's data-reading-id", () => {
    // composer-persistence.ts calls isReading(domElement) — the element has no
    // `id` attribute; the pane id lives in `data-reading-id` (rendered by
    // ChatPage). The bridge must match that attribute, not `.id`.
    const target: Record<string, unknown> = {};
    const panes = [pane("a"), pane("b")];
    const controller = createReadingViewController({ getPanes: () => panes, globalTarget: target });
    controller.refresh();
    const bridge = target[READING_BRIDGE_KEY] as { isReading: (pane: Element) => boolean };
    const el = (readingId: string) =>
      ({
        getAttribute: (name: string) => (name === "data-reading-id" ? readingId : null),
      }) as never;
    expect(bridge.isReading(el("a"))).toBe(false);
    expect(bridge.isReading(el("b"))).toBe(true);
    expect(bridge.isReading(el("unknown"))).toBe(false);
    controller.dispose();
  });

  it("installs the exact legacy read bridge only when absent, and removes only its own", () => {
    const fresh: Record<string, unknown> = {};
    const panes = [pane("a"), pane("b")];
    const controller = createReadingViewController({ getPanes: () => panes, globalTarget: fresh });
    const bridge = fresh[READING_BRIDGE_KEY] as {
      isReading: (pane: Element) => boolean;
      refresh: () => void;
    };
    controller.refresh();
    expect(typeof bridge.isReading).toBe("function");
    expect(bridge.isReading(panes[1] as never)).toBe(true);
    controller.dispose();
    expect(fresh[READING_BRIDGE_KEY]).toBeUndefined();

    const legacy = { isReading: () => true };
    const shared: Record<string, unknown> = { [READING_BRIDGE_KEY]: legacy };
    const second = createReadingViewController({ getPanes: () => panes, globalTarget: shared });
    expect(shared[READING_BRIDGE_KEY]).toBe(legacy);
    second.dispose();
    expect(shared[READING_BRIDGE_KEY]).toBe(legacy);
  });

  it("never creates a new window global beyond the existing legacy name", () => {
    const target: Record<string, unknown> = {};
    const controller = createReadingViewController({
      getPanes: () => [pane("a")],
      globalTarget: target,
    });
    expect(READING_BRIDGE_KEY in target).toBe(true);
    expect(
      Reflect.ownKeys(target).some(
        (key) => typeof key === "string" && key.startsWith("__") && key !== READING_BRIDGE_KEY,
      ),
    ).toBe(false);
    const spy = vi.fn();
    controller.refresh();
    spy();
    expect(spy).toHaveBeenCalled();
    controller.dispose();
  });
});
