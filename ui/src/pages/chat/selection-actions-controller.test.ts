/* @vitest-environment jsdom */

// K6-15 selection-actions controller: TDD contract for the native registry
// that preserves the injection's `register` / `selection-ready` reading bridge.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSelectionActionsController,
  type SelectionActionsControllerOptions,
} from "./selection-actions-controller.ts";
import type { ActionRegistration } from "./selection-actions-helpers.ts";

const action = (id: string, order = 0): ActionRegistration => ({
  id,
  order,
  when: () => true,
  create: () => document.createElement("button"),
  run: vi.fn(),
});

function makeHarness(overrides: Partial<SelectionActionsControllerOptions> = {}) {
  const readyEvents: Event[] = [];
  const options: SelectionActionsControllerOptions = {
    onReady: (event) => readyEvents.push(event),
    legacyActive: () => false,
    ...overrides,
  };
  return { options, readyEvents, controller: createSelectionActionsController(options) };
}

describe("createSelectionActionsController", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("registers actions and emits selection-ready once", () => {
    const { controller, readyEvents } = makeHarness();
    controller.register("ask", action("ask", 2));
    expect(controller.getActions().map((item) => item.id)).toEqual(["ask"]);
    expect(readyEvents).toHaveLength(1);
    expect(readyEvents[0].type).toBe("pinkie:selection-ready");
  });

  it("replaces an existing action with the same id", () => {
    const { controller } = makeHarness();
    controller.register("ask", action("ask", 2));
    controller.register("ask", action("ask-new", 1));
    expect(controller.getActions().map((item) => item.id)).toEqual(["ask-new"]);
  });

  it("unregisters an action by id", () => {
    const { controller } = makeHarness();
    controller.register("ask", action("ask"));
    expect(controller.unregister("ask")).toBe(true);
    expect(controller.getActions()).toEqual([]);
    expect(controller.unregister("ask")).toBe(false);
  });

  it("is a no-op while a foreign legacy controller is present", () => {
    const { controller, readyEvents } = makeHarness({ legacyActive: () => true });
    controller.register("ask", action("ask"));
    expect(controller.getActions()).toEqual([]);
    expect(readyEvents).toHaveLength(0);
  });

  it("does not emit selection-ready twice after legacy is removed", () => {
    let legacy = true;
    const { controller, readyEvents } = makeHarness({ legacyActive: () => legacy });
    controller.register("ask", action("ask"));
    legacy = false;
    controller.register("note", action("note"));
    expect(readyEvents).toHaveLength(1);
    expect(controller.getActions().map((item) => item.id)).toEqual(["note"]);
  });

  it("dispose clears all actions", () => {
    const { controller } = makeHarness();
    controller.register("ask", action("ask"));
    controller.dispose();
    expect(controller.getActions()).toEqual([]);
  });
});
