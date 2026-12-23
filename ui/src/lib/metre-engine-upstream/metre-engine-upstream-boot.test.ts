/* @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  UPSTREAM_EVENT,
  buildUpstreamItem,
  installMetreEngineUpstream,
  startMetreEngineUpstream,
  type MetreEngineUpstreamBoot,
  type MetreEngineUpstreamTarget,
} from "./metre-engine-upstream-boot.ts";
import { modelLabel } from "./metre-engine-upstream.ts";

let boot: MetreEngineUpstreamBoot | null = null;

function target(extra: Record<string, unknown> = {}): MetreEngineUpstreamTarget {
  return { document, ...extra };
}

function menuBody(): HTMLElement {
  const body = document.createElement("div");
  body.className = "pk-eng-menu__body";
  document.body.append(body);
  return body;
}

function fire(body: HTMLElement, detail: unknown): HTMLButtonElement[] {
  body.dispatchEvent(new CustomEvent(UPSTREAM_EVENT, { bubbles: true, detail }));
  return [...body.querySelectorAll<HTMLButtonElement>(".pk-eng-menu__item--upstream")];
}

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.innerHTML = "";
});

describe("startMetreEngineUpstream bridge", () => {
  it("publishes the frozen modelLabel bridge on window.Pinkie.metreEngineUpstream", () => {
    const t = target();
    boot = startMetreEngineUpstream(t);
    expect(boot).not.toBeNull();
    const bridge = (t.Pinkie as Record<string, { modelLabel: typeof modelLabel }>)
      .metreEngineUpstream;
    expect(bridge.modelLabel).toBe(modelLabel);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(bridge.modelLabel("mm/aws-quick/claude-opus-4-6-20260514")).toBe("Claude Opus 4.6");
  });

  it("preserves other window.Pinkie keys", () => {
    const t = target({ Pinkie: { domWatch: { x: 1 } } });
    boot = startMetreEngineUpstream(t);
    expect((t.Pinkie as Record<string, unknown>).domWatch).toEqual({ x: 1 });
  });

  it("stays inert when the legacy injection already owns the bridge", () => {
    const legacy = Object.freeze({ modelLabel: () => "legacy" });
    const t = target({ Pinkie: { metreEngineUpstream: legacy } });
    expect(startMetreEngineUpstream(t)).toBeNull();
    expect((t.Pinkie as Record<string, unknown>).metreEngineUpstream).toBe(legacy);
    // And it never paints a second row next to the legacy one.
    const body = menuBody();
    expect(
      fire(body, { row: { id: "codex", switchable: { to: "gw" } }, rows: [], go() {} }),
    ).toEqual([]);
  });

  it("does nothing when window.Pinkie is a non-object primitive", () => {
    const t = target({ Pinkie: "marker" });
    expect(startMetreEngineUpstream(t)).toBeNull();
    expect(t.Pinkie).toBe("marker");
  });

  it("swallows a late bare assignment instead of throwing", () => {
    const t = target();
    boot = startMetreEngineUpstream(t);
    const pinkie = t.Pinkie as Record<string, unknown>;
    expect(() => {
      pinkie.metreEngineUpstream = { modelLabel: () => "late" };
    }).not.toThrow();
    expect((pinkie.metreEngineUpstream as { modelLabel: unknown }).modelLabel).toBe(modelLabel);
  });

  it("dispose removes the listener and the bridge", () => {
    const t = target();
    boot = startMetreEngineUpstream(t);
    boot?.dispose();
    boot = null;
    expect(Object.hasOwn(t.Pinkie as object, "metreEngineUpstream")).toBe(false);
    const body = menuBody();
    expect(
      fire(body, { row: { id: "codex", switchable: { to: "gw" } }, rows: [], go() {} }),
    ).toEqual([]);
  });
});

describe("pk-eng-upstream row", () => {
  it("switchable engine: 「改用本机网关」 with no note, opens the target row", () => {
    boot = startMetreEngineUpstream(target());
    const go = vi.fn();
    const rows = [{ id: "codex", switchable: { to: "gw-codex" } }, { id: "gw-codex" }];
    const [item, ...rest] = fire(menuBody(), { row: rows[0], rows, go });
    expect(rest).toEqual([]);
    expect(item.type).toBe("button");
    expect(item.getAttribute("role")).toBe("menuitem");
    expect(item.className).toBe("pk-eng-menu__item pk-eng-menu__item--upstream");
    expect(item.querySelector(".pk-eng-menu__name")?.textContent).toBe("改用本机网关");
    expect(item.querySelector(".pk-eng-menu__note")).toBeNull();
    item.click();
    expect(go).toHaveBeenCalledWith("gw-codex");
  });

  it("switch target missing from the list: notes it is not ready but still goes", () => {
    boot = startMetreEngineUpstream(target());
    const go = vi.fn();
    const row = { id: "codex", switchable: { to: "gw-codex" } };
    const [item] = fire(menuBody(), { row, rows: [row], go });
    expect(item.querySelector(".pk-eng-menu__note")?.textContent).toBe("本机网关那一行还没准备好");
    item.click();
    expect(go).toHaveBeenCalledWith("gw-codex");
  });

  it("gateway row: 「改回我自己的账号」 back to its driver row", () => {
    boot = startMetreEngineUpstream(target());
    const go = vi.fn();
    const rows = [{ id: "codex" }, { id: "gw-codex", upstream: "pinkie", driver: "codex" }];
    const [item] = fire(menuBody(), { row: rows[1], rows, go });
    expect(item.querySelector(".pk-eng-menu__name")?.textContent).toBe("改回我自己的账号");
    expect(item.querySelector(".pk-eng-menu__note")).toBeNull();
    item.click();
    expect(go).toHaveBeenCalledWith("codex");
  });

  it("gateway row whose driver row is absent: draws nothing", () => {
    boot = startMetreEngineUpstream(target());
    const row = { id: "gw-codex", upstream: "pinkie", driver: "codex", switchable: { to: "x" } };
    expect(fire(menuBody(), { row, rows: [row], go() {} })).toEqual([]);
  });

  it("non-switchable engine with a reason: dimmed, aria-disabled, inert, with the reason", () => {
    boot = startMetreEngineUpstream(target());
    const go = vi.fn();
    const row = { id: "antigravity", switchable: { why: "要 API 密钥 <b>&</b>" } };
    const [item] = fire(menuBody(), { row, rows: [row], go });
    expect(item.classList.contains("pk-eng-menu__item--dim")).toBe(true);
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.tabIndex).toBe(-1);
    expect(item.querySelector(".pk-eng-menu__name")?.textContent).toBe("改用本机网关");
    const note = item.querySelector(".pk-eng-menu__note");
    expect(note?.textContent).toBe("用不了：要 API 密钥 <b>&</b>");
    expect(note?.querySelector("b")).toBeNull();
    const key = note?.querySelector<HTMLElement>("span");
    expect(key?.textContent).toBe("API 密钥");
    expect(key?.style.whiteSpace).toBe("nowrap");
    item.click();
    expect(go).not.toHaveBeenCalled();
  });

  it("older engine list without switchable: draws nothing", () => {
    boot = startMetreEngineUpstream(target());
    const row = { id: "claude" };
    expect(fire(menuBody(), { row, rows: [row], go() {} })).toEqual([]);
  });

  it("ignores malformed details (no row, or go not a function)", () => {
    boot = startMetreEngineUpstream(target());
    const body = menuBody();
    const row = { id: "codex", switchable: { to: "gw" } };
    expect(fire(body, null)).toEqual([]);
    expect(fire(body, { rows: [row], go() {} })).toEqual([]);
    expect(fire(body, { row, rows: [row], go: "nope" })).toEqual([]);
  });
});

describe("installMetreEngineUpstream", () => {
  let stop: (() => void) | null = null;

  function setReadyState(value: DocumentReadyState): void {
    Object.defineProperty(document, "readyState", { value, configurable: true });
  }

  const switchRow = { row: { id: "codex", switchable: { to: "gw" } }, rows: [], go() {} };

  afterEach(() => {
    stop?.();
    stop = null;
    delete (document as unknown as Record<string, unknown>).readyState;
  });

  it("interactive (how the entry module really runs): a legacy injection before DOMContentLoaded wins, one row only", () => {
    setReadyState("interactive");
    const t = target();
    stop = installMetreEngineUpstream(t);
    expect(t.Pinkie).toBeUndefined();
    // The legacy defer script runs next: claims the bridge, paints its own row.
    const legacy = { modelLabel: () => "legacy" };
    t.Pinkie = { metreEngineUpstream: legacy };
    const legacyRow = (event: Event) => {
      (event.target as Element).append(buildUpstreamItem(document, "改用本机网关", ""));
    };
    document.addEventListener(UPSTREAM_EVENT, legacyRow);
    try {
      document.dispatchEvent(new Event("DOMContentLoaded"));
      window.dispatchEvent(new Event("load"));
      expect((t.Pinkie as Record<string, unknown>).metreEngineUpstream).toBe(legacy);
      expect(fire(menuBody(), switchRow)).toHaveLength(1);
    } finally {
      document.removeEventListener(UPSTREAM_EVENT, legacyRow);
    }
  });

  it("interactive with no legacy injection: installs at DOMContentLoaded", () => {
    setReadyState("interactive");
    const t = target();
    stop = installMetreEngineUpstream(t);
    expect(t.Pinkie).toBeUndefined();
    expect(fire(menuBody(), switchRow)).toEqual([]);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    const pinkie = t.Pinkie as Record<string, { modelLabel: unknown }>;
    expect(pinkie.metreEngineUpstream.modelLabel).toBe(modelLabel);
    document.body.innerHTML = "";
    expect(fire(menuBody(), switchRow)).toHaveLength(1);
  });

  it("loading: installs at DOMContentLoaded", () => {
    setReadyState("loading");
    const t = target();
    stop = installMetreEngineUpstream(t);
    expect(t.Pinkie).toBeUndefined();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    const pinkie = t.Pinkie as Record<string, { modelLabel: unknown }>;
    expect(pinkie.metreEngineUpstream.modelLabel).toBe(modelLabel);
  });

  it("window load first, then DOMContentLoaded: starts exactly once", () => {
    setReadyState("interactive");
    const t = target();
    stop = installMetreEngineUpstream(t);
    window.dispatchEvent(new Event("load"));
    const pinkie = t.Pinkie as Record<string, { modelLabel: unknown }>;
    expect(pinkie.metreEngineUpstream.modelLabel).toBe(modelLabel);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(fire(menuBody(), switchRow)).toHaveLength(1);
  });

  it("complete: installs right away", () => {
    setReadyState("complete");
    const t = target();
    stop = installMetreEngineUpstream(t);
    const pinkie = t.Pinkie as Record<string, { modelLabel: unknown }>;
    expect(pinkie.metreEngineUpstream.modelLabel).toBe(modelLabel);
  });

  it("stop cancels a pending start", () => {
    setReadyState("interactive");
    const t = target();
    installMetreEngineUpstream(t)();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    window.dispatchEvent(new Event("load"));
    expect(t.Pinkie).toBeUndefined();
    expect(fire(menuBody(), switchRow)).toEqual([]);
  });

  it("stop disposes a started boot", () => {
    setReadyState("complete");
    const t = target();
    installMetreEngineUpstream(t)();
    expect(Object.hasOwn(t.Pinkie as object, "metreEngineUpstream")).toBe(false);
    expect(fire(menuBody(), switchRow)).toEqual([]);
  });
});
