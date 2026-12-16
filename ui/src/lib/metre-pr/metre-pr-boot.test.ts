/* @vitest-environment jsdom */

// K6 metre-pr boot: Pinkie.metrePr publishing and workbench wiring through the bridge.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetrePr } from "./metre-pr-boot.ts";
import type { Workbench } from "./metre-pr.ts";

const WORKBENCH_KEY = "__pinkieWorkbench";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

function makeWorkbench(overrides: Partial<Workbench> = {}): Workbench {
  return {
    rpc: vi.fn(async () => ({ ready: true, current: null, recent: [] })),
    refreshPage: vi.fn(),
    open: vi.fn(),
    openPage: vi.fn(async () => {}),
    extraStatus: new Map(),
    renderStatus: vi.fn(),
    ...overrides,
  };
}

function makeTarget(extra: Record<string, unknown> = {}) {
  const target: Record<string, unknown> = {
    document,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    ...extra,
  };
  return target;
}

describe("installMetrePr", () => {
  it("publishes Pinkie.metrePr with the injection's shape", () => {
    const target = makeTarget({ [WORKBENCH_KEY]: makeWorkbench() });
    const pr = installMetrePr(target as never);
    expect(pr).not.toBeNull();
    expect((target.Pinkie as { metrePr: unknown }).metrePr).toBe(pr);
    for (const name of ["open", "mergeBlock", "render"] as const) {
      expect(typeof pr?.[name]).toBe("function");
    }
    expect(pr?.state).toMatchObject({ data: null, busy: "", number: 0, confirm: false });
  });

  it("keeps an existing Pinkie namespace and adds no other globals", () => {
    const pinkie = { crew: {} };
    const target = makeTarget({ Pinkie: pinkie, [WORKBENCH_KEY]: makeWorkbench() });
    const before = Object.keys(target).toSorted();
    installMetrePr(target as never);
    expect(target.Pinkie).toBe(pinkie);
    expect(Object.keys(pinkie)).toEqual(["crew", "metrePr"]);
    expect(Object.keys(target).toSorted()).toEqual(before);
  });

  it("is inert when the legacy injection already owns Pinkie.metrePr", () => {
    const legacy = { open: () => {} };
    const wb = makeWorkbench();
    const target = makeTarget({ Pinkie: { metrePr: legacy }, [WORKBENCH_KEY]: wb });
    expect(installMetrePr(target as never)).toBeNull();
    expect((target.Pinkie as { metrePr: unknown }).metrePr).toBe(legacy);
    expect(wb.extraStatus?.size).toBe(0);
  });

  it("is inert when Pinkie is not an object", () => {
    const target = makeTarget({ Pinkie: 1, [WORKBENCH_KEY]: makeWorkbench() });
    expect(installMetrePr(target as never)).toBeNull();
    expect(target.Pinkie).toBe(1);
  });

  it("returns null without a document", () => {
    expect(installMetrePr({} as never)).toBeNull();
  });

  it("registers the status item right away when the workbench is already there", () => {
    const wb = makeWorkbench();
    installMetrePr(makeTarget({ [WORKBENCH_KEY]: wb }) as never);
    expect(wb.extraStatus?.has("pr")).toBe(true);
    expect(wb.renderStatus).toHaveBeenCalledTimes(1);
  });

  it("registers once on DOMContentLoaded when the workbench arrives later", () => {
    const target = makeTarget();
    installMetrePr(target as never);
    const wb = makeWorkbench();
    target[WORKBENCH_KEY] = wb;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(wb.extraStatus?.has("pr")).toBe(true);
    expect(wb.renderStatus).toHaveBeenCalledTimes(1);
  });

  it("shows the status item only in Metre and opens the「PR」page from it", async () => {
    const wb = makeWorkbench();
    installMetrePr(makeTarget({ [WORKBENCH_KEY]: wb }) as never);
    const item = wb.extraStatus?.get("pr");
    expect(item?.()).toBeNull();

    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const button = item?.() as HTMLButtonElement;
    expect(button.className).toBe("pk-wb-status__item pk-mpr__status");
    expect(button.title).toBe("PR：审查、跟进、合并");
    expect(button.textContent).toBe("PR");
    button.click();
    await vi.waitFor(() => expect(wb.rpc).toHaveBeenCalledWith("pinkie.pr.status", {}, 60000));
    expect(wb.openPage).toHaveBeenCalledWith("pr", "PR", "git-pull-request", expect.any(Function));
    expect(wb.refreshPage).toHaveBeenCalledWith("pr");
  });

  it("dispose() removes the status item it added", () => {
    const wb = makeWorkbench();
    const pr = installMetrePr(makeTarget({ [WORKBENCH_KEY]: wb }) as never);
    pr?.dispose();
    expect(wb.extraStatus?.has("pr")).toBe(false);
  });
});
