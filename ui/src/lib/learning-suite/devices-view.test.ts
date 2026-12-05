// Tests for interactive device-lab / illustrated-guide rendering.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createDeviceState, DEVICES, normalizeDevice, type DeviceName } from "./devices-engine.ts";
import {
  createDevices,
  type DeviceHost,
  type DeviceView,
  type DevicesDeps,
  type MemoryCell,
  type VisualRecord,
} from "./devices-view.ts";

function makeDeps(): DevicesDeps {
  return {
    document,
    requestAnimationFrame: (cb) => {
      cb();
      return 0;
    },
    cancelAnimationFrame: () => {},
    createResizeObserver: () => null,
  };
}

function makeHost(): DeviceHost {
  return {
    button: (text, onClick) => {
      const b = document.createElement("button");
      b.textContent = text;
      b.addEventListener("click", () => {
        void onClick();
      });
      return b;
    },
    preserve: (_el, fn) => fn(),
    uid: () => Math.random().toString(36).slice(2),
    call: async () => ({}),
  };
}

function makeView(visual: VisualRecord): DeviceView {
  const body = document.createElement("div");
  return {
    data: { visual },
    body,
    element: body,
    draw: () => {},
    disposed: false,
    visible: true,
    expanded: false,
    generation: 0,
    ref: { sessionKey: "s1" },
    enqueue: () => {},
    say: () => {},
    flush: async () => true,
  };
}

function buildDeviceLabVisual(id: string, device: DeviceName): VisualRecord {
  const normalized = normalizeDevice({
    kind: "device_lab",
    topic: "test",
    visual: { device },
  });
  const state = createDeviceState(normalized);
  return {
    id,
    kind: "device_lab",
    definition: normalized.definition,
    state,
  } as VisualRecord;
}

function buildGuideVisual(
  id: string,
  cards: unknown[],
  sizes: unknown[] = [],
  table: unknown = null,
): VisualRecord {
  const normalized = normalizeDevice({
    kind: "illustrated_guide",
    topic: "test",
    visual: { cards, sizes, table },
  });
  const state = createDeviceState(normalized);
  return {
    id,
    kind: "illustrated_guide",
    definition: normalized.definition,
    state,
  } as VisualRecord;
}

describe("createDevices render", () => {
  it("renders the zener device_lab with SVG circuit, stats, badges and sweep curve", () => {
    const api = createDevices(makeDeps());
    const h = makeHost();
    const view = makeView(buildDeviceLabVisual("v1", "zener"));
    api.render(view, h);
    const svgs = view.body.querySelectorAll(".pld-svg");
    expect(svgs.length).toBeGreaterThanOrEqual(2);
    expect(view.body.querySelectorAll(".pld-stat").length).toBe(6);
    expect(view.body.querySelectorAll(".pld-badge").length).toBeGreaterThanOrEqual(1);
  });

  it("renders decoder138 with an SVG chip diagram and full truth table", () => {
    const api = createDevices(makeDeps());
    const h = makeHost();
    const view = makeView(buildDeviceLabVisual("v2", "decoder138"));
    api.render(view, h);
    expect(view.body.querySelectorAll(".pld-svg").length).toBeGreaterThanOrEqual(1);
    const table = view.body.querySelector(".pld-table");
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll("tbody tr").length).toBe(8);
  });

  it("renders mux151 with an SVG chip diagram and a selected-input badge", () => {
    const api = createDevices(makeDeps());
    const h = makeHost();
    const view = makeView(buildDeviceLabVisual("v3", "mux151"));
    api.render(view, h);
    expect(view.body.querySelectorAll(".pld-svg").length).toBeGreaterThanOrEqual(1);
    const badges = Array.from(view.body.querySelectorAll(".pld-badge"));
    expect(badges.some((b) => (b.textContent ?? "").startsWith("通道"))).toBe(true);
  });

  it("renders counter161 with an SVG chip diagram and waveform, and reports 4 known devices", () => {
    const api = createDevices(makeDeps());
    const h = makeHost();
    const view = makeView(buildDeviceLabVisual("v4", "counter161"));
    api.render(view, h);
    expect(view.body.querySelectorAll(".pld-svg").length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(DEVICES).length).toBe(4);
  });

  it("renders an illustrated_guide with an SVG diagram and a parameter table", () => {
    const api = createDevices(makeDeps());
    const h = makeHost();
    const view = makeView(
      buildGuideVisual(
        "g1",
        [{ id: "c1", title: "稳压管", summary: "并联稳压", diagram: "zener" }],
        [],
        { columns: ["项", "值"], rows: [["Vz", "5.1V"]] },
      ),
    );
    api.render(view, h);
    expect(view.body.querySelector(".pld-svg")).not.toBeNull();
    expect(view.body.querySelector(".pld-table")).not.toBeNull();
  });

  it("renders memory cells and pointer rows, then cleanup empties deviceCleanups", () => {
    const api = createDevices(makeDeps());
    const h = makeHost();
    const view = makeView(buildDeviceLabVisual("v5", "zener"));
    const cells: MemoryCell[] = [
      { id: "a", name: "a", type: "int", values: [1] },
      { id: "b", name: "b", type: "int*", values: [0], pointer: { target: "a", index: 0 } },
    ];
    api.renderMemory(view.body, cells, h, view);
    expect(view.body.querySelector(".pld-memory")).not.toBeNull();
    expect(view.body.querySelectorAll(".pld-memory-row").length).toBe(2);

    const spy = vi.fn();
    (view.deviceCleanups ??= []).push(spy);
    api.cleanup(view);
    expect(spy).toHaveBeenCalled();
    expect(view.deviceCleanups?.length).toBe(0);
  });

  it("applyPatch batches more than 100 counter161 clock events and returns a defined state", () => {
    const api = createDevices(makeDeps());
    const visual = buildDeviceLabVisual("v6", "counter161");
    const events = Array.from({ length: 105 }, (_, i) => ({ id: `e${i}`, type: "tick" }));
    const state = api.applyPatch(visual, { events });
    expect(state).toBeDefined();
  });
});

describe("devices-view.ts source hygiene", () => {
  it("does not reach into MutationObserver or window.__ globals", () => {
    const candidates = [
      path.resolve(process.cwd(), "ui/src/lib/learning-suite/devices-view.ts"),
      path.resolve(process.cwd(), "src/lib/learning-suite/devices-view.ts"),
    ];
    const file = candidates.find((p) => existsSync(p));
    expect(file).toBeDefined();
    const content = readFileSync(file as string, "utf8");
    expect(content.includes("MutationObserver")).toBe(false);
    expect(content.includes("window.__")).toBe(false);
  });
});
