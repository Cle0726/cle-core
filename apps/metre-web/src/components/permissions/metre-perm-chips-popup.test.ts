/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MetrePermChips } from "./metre-perm-chips.js";
import type { ExecApprovalsGateway, ExecApprovalsSnapshot } from "./perm-policy.js";

function chip(el: MetrePermChips, id: "level" | "allowlist"): HTMLButtonElement {
  const node = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-chip-id="' + id + '"]');
  if (!node) {
    throw new Error("missing permission chip: " + id);
  }
  return node;
}

function panel(el: MetrePermChips): HTMLElement | null {
  return el.shadowRoot?.querySelector<HTMLElement>(".pk-perm-pop") ?? null;
}

async function mount(clientWidth: number, windowWidth: number, anchor: DOMRect) {
  vi.stubGlobal("innerWidth", windowWidth);
  vi.stubGlobal("innerHeight", 480);
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(clientWidth);
  const snapshot: ExecApprovalsSnapshot = {
    file: {
      version: 1,
      defaults: { security: "allowlist", ask: "on-miss" },
      agents: {},
    },
  };
  const get = vi.fn<ExecApprovalsGateway["get"]>().mockResolvedValue(snapshot);
  const set = vi.fn<ExecApprovalsGateway["set"]>().mockRejectedValue(new Error("fixture is read only"));
  const el = document.createElement("metre-perm-chips");
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(anchor);
  el.gateway = { get, set };
  document.body.append(el);
  await vi.waitFor(() => {
    expect(chip(el, "allowlist").disabled).toBe(false);
  });
  return { el, get, set };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("native composer permission popup viewport bounds", () => {
  it("fits the allowlist between viewport margins and toggles closed without writes", async () => {
    const { el, get, set } = await mount(260, 260, new DOMRect(198, 430, 53, 24));
    const trigger = chip(el, "allowlist");
    const reads = get.mock.calls.length;
    trigger.click();
    await el.updateComplete;
    const open = panel(el);
    expect(open?.getAttribute("role")).toBe("dialog");
    expect(open?.style.width).toBe("244px");
    expect(open?.style.left).toBe("8px");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(MetrePermChips.styles.cssText).toMatch(/\.pk-perm-pop\s*\{[^}]*box-sizing:\s*border-box/);

    trigger.click();
    await el.updateComplete;
    expect(panel(el)).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(get).toHaveBeenCalledTimes(reads);
    expect(set).not.toHaveBeenCalled();
  });

  it("clamps a narrow window using the visible client edge rather than the scrollbar gutter", async () => {
    const { el, set } = await mount(374, 390, new DOMRect(310, 430, 45, 24));
    chip(el, "level").click();
    await el.updateComplete;
    const open = panel(el);
    expect(open?.getAttribute("role")).toBe("menu");
    expect(open?.style.width).toBe("220px");
    expect(open?.style.left).toBe("146px");
    expect(set).not.toHaveBeenCalled();
  });
});
