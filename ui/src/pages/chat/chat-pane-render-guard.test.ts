// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  guardChatPaneRender,
  hasDetachedLitMarkers,
  PANE_REBUILD_MIN_INTERVAL_MS,
} from "./chat-pane-render-guard.ts";

describe("hasDetachedLitMarkers", () => {
  it("returns false for nullish panes, missing renderRoot, or healthy connected trees", () => {
    expect(hasDetachedLitMarkers(null)).toBe(false);
    expect(hasDetachedLitMarkers({})).toBe(false);
    const healthy = {
      renderRoot: {
        _$litPart$: {
          _$AA: { isConnected: true, nextSibling: { nodeType: 3 } },
          _$AH: "hello",
        },
      },
    };
    expect(hasDetachedLitMarkers(healthy)).toBe(false);
  });

  it("detects a detached _$AA anchor anywhere in nested _$AV / array parts", () => {
    const detached = {
      renderRoot: {
        _$litPart$: {
          _$AA: { isConnected: true },
          _$AH: {
            _$AV: [
              { _$AA: { isConnected: true }, _$AH: [] },
              { _$AA: { isConnected: false }, _$AH: "boom" },
            ],
          },
        },
      },
    };
    expect(hasDetachedLitMarkers(detached)).toBe(true);
  });

  it("detects a primitive _$AH whose anchor lost its text node sibling", () => {
    const missingText = {
      renderRoot: {
        _$litPart$: {
          _$AA: { isConnected: true, nextSibling: { nodeType: 1 } },
          _$AH: "rendered text",
        },
      },
    };
    expect(hasDetachedLitMarkers(missingText)).toBe(true);
  });
});

describe("guardChatPaneRender", () => {
  it("rebuilds the renderRoot on detached-marker update failure, restores tail scroll, and dispatches pinkie:chat-pane-rebuilt", () => {
    const clock = 10_000;
    const frames: Array<() => void> = [];
    const scrollToBottom = vi.fn();
    const setConnected = vi.fn();
    const replaceChildren = vi.fn();
    let calls = 0;

    class FakePane {
      state = {
        sessionKey: "agent:main:main",
        chatUserNearBottom: true,
        chatFollowLocked: false,
        scrollToBottom,
      };
      renderOptions: { renderBefore?: ChildNode | null } = {
        renderBefore: {} as ChildNode,
      };
      renderRoot: {
        _$litPart$?: { _$AA: { isConnected: boolean }; setConnected: typeof setConnected };
        replaceChildren: typeof replaceChildren;
      } = {
        _$litPart$: {
          _$AA: { isConnected: false },
          setConnected,
        },
        replaceChildren,
      };

      update(_changed: unknown): string {
        calls += 1;
        if (calls === 1) {
          throw new DOMException("NotFoundError: node is not a child");
        }
        return "rebuilt-ok";
      }
    }

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const events: CustomEvent[] = [];
    const onRebuilt = (ev: Event) => events.push(ev as CustomEvent);
    window.addEventListener("pinkie:chat-pane-rebuilt", onRebuilt);

    try {
      expect(
        guardChatPaneRender(FakePane, {
          now: () => clock,
          scheduleFrame: (cb) => frames.push(cb),
        }),
      ).toBe(true);

      const pane = new FakePane();
      expect(pane.update(new Map())).toBe("rebuilt-ok");
      expect(calls).toBe(2);
      expect(setConnected).toHaveBeenCalledWith(false);
      expect(pane.renderRoot["_$litPart$"]).toBeUndefined();
      expect(replaceChildren).toHaveBeenCalledTimes(1);
      expect(pane.renderOptions.renderBefore).toBeNull();
      expect(events).toHaveLength(1);
      expect(events[0].detail).toMatchObject({
        sessionKey: "agent:main:main",
      });
      expect(scrollToBottom).not.toHaveBeenCalled();
      for (const cb of frames) {
        cb();
      }
      expect(scrollToBottom).toHaveBeenCalledWith({ smooth: false });
    } finally {
      window.removeEventListener("pinkie:chat-pane-rebuilt", onRebuilt);
      warnSpy.mockRestore();
    }
  });

  it("enforces PANE_REBUILD_MIN_INTERVAL_MS cooldown to prevent infinite rebuild loops", () => {
    let clock = 20_000;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      class FlakyPane {
        renderRoot: {
          _$litPart$?: { _$AA: { isConnected: boolean } };
          replaceChildren: () => void;
        } = {
          _$litPart$: { _$AA: { isConnected: false } },
          replaceChildren: () => {},
        };
        shouldFail = true;
        update(_changed: unknown): string {
          if (this.shouldFail) {
            this.shouldFail = false;
            throw new Error("detached");
          }
          return "ok";
        }
      }

      guardChatPaneRender(FlakyPane, {
        now: () => clock,
        scheduleFrame: () => {},
      });
      const pane = new FlakyPane();
      expect(pane.update(null)).toBe("ok");

      // Second failure within cooldown rethrows instead of rebuilding again.
      clock += PANE_REBUILD_MIN_INTERVAL_MS - 1;
      pane.renderRoot["_$litPart$"] = { _$AA: { isConnected: false } };
      pane.shouldFail = true;
      expect(() => pane.update(null)).toThrow("detached");

      // After cooldown elapses, recovery works again.
      clock += 2;
      pane.renderRoot["_$litPart$"] = { _$AA: { isConnected: false } };
      pane.shouldFail = true;
      expect(pane.update(null)).toBe("ok");
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("rethrows unrelated update errors when Lit markers are healthy", () => {
    class HealthyErrorPane {
      renderRoot = {
        _$litPart$: { _$AA: { isConnected: true }, _$AH: [] },
        replaceChildren: vi.fn(),
      };
      update(): void {
        throw new Error("unrelated render bug");
      }
    }

    guardChatPaneRender(HealthyErrorPane);
    const pane = new HealthyErrorPane();
    expect(() => pane.update()).toThrow("unrelated render bug");
    expect(pane.renderRoot.replaceChildren).not.toHaveBeenCalled();
  });

  it("is idempotent and respects a pre-existing legacy __laolaoRenderGuard flag", () => {
    class PaneA {
      update(): void {}
    }
    expect(guardChatPaneRender(PaneA)).toBe(true);
    expect(guardChatPaneRender(PaneA)).toBe(false);
    expect((PaneA.prototype as { __laolaoRenderGuard?: boolean })["__laolaoRenderGuard"]).toBe(
      true,
    );

    class LegacyGuardedPane {
      update(): void {}
    }
    const original = LegacyGuardedPane.prototype.update;
    (LegacyGuardedPane.prototype as { __laolaoRenderGuard?: boolean })["__laolaoRenderGuard"] =
      true;
    expect(guardChatPaneRender(LegacyGuardedPane)).toBe(false);
    expect(LegacyGuardedPane.prototype.update).toBe(original);
  });
});
