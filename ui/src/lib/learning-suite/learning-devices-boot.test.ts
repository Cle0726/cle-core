import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { createDeviceState, normalizeDevice } from "./devices-engine.ts";
import type { DeviceHost, DeviceView, MemoryCell, VisualRecord } from "./devices-view.ts";
import { installLearningDevices } from "./learning-devices-boot.ts";

const LEGACY_KEY = "__pinkieLearningDevices";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.resolve(repoRoot, rel), "utf8");

function makeTarget(extra: Record<string, unknown> = {}) {
  const observers: { observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] =
    [];
  class FakeResizeObserver {
    observe = vi.fn();
    disconnect = vi.fn();
    constructor(public callback: () => void) {
      observers.push(this);
    }
  }
  const frames: FrameRequestCallback[] = [];
  const target: Record<string, unknown> = {
    document,
    requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => frames.push(cb)),
    cancelAnimationFrame: vi.fn(),
    ResizeObserver: FakeResizeObserver,
    ...extra,
  };
  return { target, observers, frames };
}

function makeHost(sent: unknown[] = []): DeviceHost {
  let id = 0;
  return {
    button: (text, onClick, cls) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      if (cls) {
        b.className = cls;
      }
      b.addEventListener("click", () => void onClick());
      return b;
    },
    preserve: (_el, fn) => fn(),
    uid: () => `u${++id}`,
    call: async (method, params) => {
      sent.push([method, params]);
      return {};
    },
  };
}

function makeView(payload: unknown, said: unknown[] = []): DeviceView {
  const normalized = normalizeDevice(payload as never)!;
  const visual = {
    ...normalized,
    id: "act-1",
    state: createDeviceState(normalized as never),
  } as unknown as VisualRecord;
  const element = document.createElement("div");
  const body = document.createElement("div");
  element.append(body);
  return {
    data: { visual },
    body,
    element,
    draw: () => {},
    disposed: false,
    visible: true,
    expanded: true,
    generation: 1,
    ref: { sessionKey: "agent:learning:main" },
    enqueue: () => {},
    say: (message, isError) => said.push([message, Boolean(isError)]),
    flush: async () => true,
  };
}

describe("installLearningDevices", () => {
  it("publishes the injection's renderer API on Pinkie.learning.devices", async () => {
    const { target } = makeTarget();
    const bridge = installLearningDevices(target as never);
    expect(bridge).not.toBeNull();
    const pinkie = target.Pinkie as { learning: { devices: unknown } };
    expect(pinkie.learning.devices).toBe(bridge);
    for (const key of ["render", "renderMemory", "applyPatch", "cleanup"] as const) {
      expect(typeof bridge![key]).toBe("function");
    }
    await expect(bridge!.ready).resolves.toBeUndefined();
    expect(target[LEGACY_KEY]).toBeUndefined();
  });

  it("renders a device lab straight away (bundled engine, no loading placeholder)", () => {
    const { target } = makeTarget();
    const bridge = installLearningDevices(target as never)!;
    const view = makeView({ kind: "device_lab", visual: { device: "decoder138" } });
    bridge.render(view, makeHost());
    expect(view.body.querySelector(".pld-root")).not.toBeNull();
    expect(view.body.textContent).not.toContain("正在准备交互图");
    expect(view.body.querySelector(".pld-summary strong")?.textContent).toBe("74LS138 译码器");
  });

  it("says 碧琪 after handing the lab state to chat (copy matches the injection)", async () => {
    const { target } = makeTarget();
    const bridge = installLearningDevices(target as never)!;
    const said: unknown[] = [];
    const sent: unknown[] = [];
    const view = makeView({ kind: "device_lab", visual: { device: "zener" } }, said);
    bridge.render(view, makeHost(sent));
    const explain = [...view.body.querySelectorAll("button")].find(
      (b) => b.textContent === "解释我现在这一步",
    );
    explain!.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(sent).toHaveLength(1);
    expect(said).toContainEqual(["已把当前实验状态交给碧琪", false]);
  });

  it("draws pointer arrows through the page's ResizeObserver / rAF and cleans them up", () => {
    const { target, observers, frames } = makeTarget();
    const bridge = installLearningDevices(target as never)!;
    const view = makeView({ kind: "device_lab", visual: { device: "zener" } });
    const memory: MemoryCell[] = [
      { id: "a", name: "a", type: "int[2]", values: [1, 2] },
      { id: "p", name: "p", type: "int*", values: ["&a[1]"], pointer: { target: "a", index: 1 } },
    ];
    bridge.renderMemory(view.body, memory, makeHost(), view);
    expect(observers).toHaveLength(1);
    expect(observers[0].observe).toHaveBeenCalledWith(view.body.querySelector(".pld-memory-grid"));
    expect(frames).toHaveLength(1);
    bridge.cleanup(view);
    expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
    expect(target.cancelAnimationFrame).toHaveBeenCalledTimes(1);
    expect(view.deviceCleanups).toEqual([]);
  });

  it("works without ResizeObserver / rAF", () => {
    const { target } = makeTarget({ ResizeObserver: undefined, requestAnimationFrame: undefined });
    const bridge = installLearningDevices(target as never)!;
    const body = document.createElement("div");
    expect(() =>
      bridge.renderMemory(body, [{ id: "a", name: "a", type: "int", values: [1] }], makeHost()),
    ).not.toThrow();
    expect(body.querySelector(".pld-memory")).not.toBeNull();
  });

  it("is inert while the legacy injection owns __pinkieLearningDevices", () => {
    const legacy = { render: () => {} };
    const { target } = makeTarget({ [LEGACY_KEY]: legacy });
    expect(installLearningDevices(target as never)).toBeNull();
    expect(target.Pinkie).toBeUndefined();
    expect(target[LEGACY_KEY]).toBe(legacy);
  });

  it("shares Pinkie.learning with its siblings and never takes a filled slot", () => {
    const reminder = { refresh: () => {} };
    const pinkie = { learning: { reminder }, other: 1 };
    const { target } = makeTarget({ Pinkie: pinkie });
    const bridge = installLearningDevices(target as never);
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie.learning.reminder).toBe(reminder);
    expect((pinkie.learning as Record<string, unknown>).devices).toBe(bridge);
    expect(installLearningDevices(target as never)).toBeNull();
    bridge!.dispose();
    expect(Object.hasOwn(pinkie.learning, "devices")).toBe(false);
    expect(pinkie.learning.reminder).toBe(reminder);
  });

  it("leaves non-object Pinkie / learning values alone, and needs a document", () => {
    expect(installLearningDevices(makeTarget({ Pinkie: 1 }).target as never)).toBeNull();
    expect(
      installLearningDevices(makeTarget({ Pinkie: { learning: "x" } }).target as never),
    ).toBeNull();
    expect(installLearningDevices(makeTarget({ document: undefined }).target as never)).toBeNull();
  });
});

describe("learning-devices wiring", () => {
  const css = read("ui/src/styles/learning-devices.css");
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("moves the device styles out of the unimported learning-suite.css", () => {
    expect(code).toContain(".pld-root");
    expect(code).toContain(".pld-lightbox");
    expect(code).toContain(".pld-memory-trace-layout");
    expect(read("ui/src/styles/learning-suite.css")).not.toMatch(/\.pld-/);
    expect(read("ui/src/styles/boot/210-learning-devices.css")).toContain(
      '@import "../learning-devices.css";',
    );
  });

  it("follows the K6 CSS rules", () => {
    expect(code).not.toMatch(new RegExp(["!", "important"].join("")));
    expect(code).not.toMatch(/light-dark\(/);
    expect(code).not.toMatch(/:host-context/);
    // Pinkie night is [data-pinkie-night] (night-mode-boot.ts), not always data-theme-mode="dark".
    const flat = code.replace(/\s+/g, " ");
    const night = 'html:is([data-pinkie-night], [data-theme-mode="dark"])';
    expect(flat).toContain(`${night} :is(.pld-root, .pld-guide, .pld-memory) {`);
    expect(flat).toContain(`${night} .pld-lightbox {`);
    expect(code).not.toContain('[data-theme-mode="dark"], [data-theme-mode="dark"]');
    expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
  });

  it("outranks the host .pinkie-il-button rules by specificity alone", () => {
    const rule = (selector: string) => {
      const at = code.indexOf(selector);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return code.slice(at, code.indexOf("}", at));
    };
    expect(rule(".pinkie-il-button.pld-bit {")).toContain("min-height: 32px;");
    const pressed = rule('.pinkie-il-button.pld-bit[aria-pressed="true"]:hover {');
    expect(pressed).toContain("background: var(--pld-active);");
    expect(pressed).toContain("color: var(--pld-paper);");
    expect(pressed).toContain("border-color: var(--pld-active);");
    const image = rule(".pinkie-il-button.pld-image-button:hover {");
    for (const decl of [
      "border: 1px solid var(--pld-line);",
      "border-radius: 12px;",
      "padding: 0;",
      "background: var(--pld-paper);",
      "cursor: zoom-in;",
    ]) {
      expect(image).toContain(decl);
    }
    expect(rule(".pld-cell.pld-pointed-cell {")).toContain("border-color: var(--pld-active);");
    expect(rule(".pld-cell.pld-selected-cell {")).toContain("background: var(--pld-accent);");
    expect(rule(".pinkie-il-button.pld-pointer {")).toContain("white-space: normal;");
  });

  it("is installed from its boot module", () => {
    const main = read("ui/src/boot/940-learning-devices.ts");
    expect(main).toContain(
      'import { installLearningDevices } from "../lib/learning-suite/learning-devices-boot.ts";',
    );
    expect(main).toMatch(/^\s*installLearningDevices\(\);$/m);
  });
});
