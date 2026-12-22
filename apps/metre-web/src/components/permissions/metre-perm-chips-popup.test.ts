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

function escape(options: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    composed: true,
    cancelable: true,
    ...options,
  });
}

describe("native composer permission level keyboard", () => {
  it("focuses the checked level and returns to its own chip only on plain, unclaimed Escape", async () => {
    const { el, get, set } = await mount(390, 390, new DOMRect(310, 430, 45, 24));
    const opener = chip(el, "level");
    const reads = get.mock.calls.length;
    opener.focus();
    opener.click();
    await el.updateComplete;

    const selected = panel(el)?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    expect(selected).toBeTruthy();
    expect(el.shadowRoot?.activeElement).toBe(selected);

    for (const event of [escape({ isComposing: true }), escape({ keyCode: 229 })]) {
      selected!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(panel(el)).not.toBeNull();
    }
    const claimed = escape();
    claimed.preventDefault();
    selected!.dispatchEvent(claimed);
    expect(panel(el)).not.toBeNull();

    const plain = escape();
    selected!.dispatchEvent(plain);
    await el.updateComplete;
    expect(plain.defaultPrevented).toBe(true);
    expect(panel(el)).toBeNull();
    expect(el.shadowRoot?.activeElement).toBe(opener);
    expect(get).toHaveBeenCalledTimes(reads);
    expect(set).not.toHaveBeenCalled();
  });

  it("returns to the still-mounted overflow trigger after a folded level menu", async () => {
    const { el, set } = await mount(390, 390, new DOMRect(310, 430, 45, 24));
    el.layoutInputs = { ...el.layoutInputs, containerWidth: 120 };
    await el.updateComplete;
    const overflow = el.shadowRoot?.querySelector<HTMLButtonElement>(".pk-perm-overflow");
    expect(overflow).toBeTruthy();
    overflow!.focus();
    overflow!.click();
    await el.updateComplete;
    const choice = panel(el)?.querySelector<HTMLButtonElement>('[data-chip-id="level"]');
    expect(choice).toBeTruthy();
    choice!.focus();
    choice!.click();
    await el.updateComplete;

    const selected = panel(el)?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    expect(el.shadowRoot?.activeElement).toBe(selected);
    selected!.dispatchEvent(escape());
    await el.updateComplete;
    expect(panel(el)).toBeNull();
    expect(el.shadowRoot?.activeElement).toBe(overflow);
    expect(set).not.toHaveBeenCalled();
  });

  it("does not steal an intentionally moved focus before the menu is painted", async () => {
    const { el, set } = await mount(390, 390, new DOMRect(310, 430, 45, 24));
    const other = document.createElement("button");
    document.body.append(other);
    const opener = chip(el, "level");
    opener.focus();
    opener.click();
    other.focus();
    await el.updateComplete;

    expect(panel(el)).not.toBeNull();
    expect(document.activeElement).toBe(other);
    expect(set).not.toHaveBeenCalled();
  });
});

describe("Escape in permission popups", () => {
  it.each([
    ["allowlist", false, "input"],
    ["runtime-mode", false, "[data-runtime-mode]"],
    ["overflow", true, ".pk-perm-pop__item"],
    ["allowlist", true, "input"],
    ["runtime-mode", true, "[data-runtime-mode]"],
  ] as const)("dismisses %s and returns to its opener (folded=%s)", async (menu, folded, selector) => {
    const { el, set } = await mount(800, 800, new DOMRect(260, 410, 60, 24));
    el.runtimePolicy = { maxRuntimeMode: "full-access" };
    el.layoutInputs = { ...el.layoutInputs, containerWidth: folded ? 120 : 800 };
    await el.updateComplete;
    const trigger = folded ? ".pk-perm-overflow" : `[data-chip-id="${menu}"]`;
    const opener = el.shadowRoot!.querySelector<HTMLButtonElement>(trigger)!;
    opener.focus();
    opener.click();
    await el.updateComplete;
    if (folded && menu !== "overflow") {
      const choice = panel(el)!.querySelector<HTMLButtonElement>(`[data-chip-id="${menu}"]`)!;
      choice.focus();
      choice.click();
      await el.updateComplete;
      expect(el.shadowRoot?.activeElement).toBe(opener);
    }

    const control = panel(el)!.querySelector<HTMLElement>(selector)!;
    control.focus();
    const claimed = escape();
    claimed.preventDefault();
    for (const event of [claimed, escape({ isComposing: true }), escape({ keyCode: 229 })]) {
      control.dispatchEvent(event);
      await el.updateComplete;
      expect(panel(el)).not.toBeNull();
    }
    const outer = vi.fn();
    el.addEventListener("keydown", outer);
    const plain = escape();
    control.dispatchEvent(plain);
    await el.updateComplete;
    expect(plain.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
    expect(panel(el)).toBeNull();
    expect(el.shadowRoot?.activeElement).toBe(opener);
    expect(set).not.toHaveBeenCalled();

    opener.dispatchEvent(escape());
    expect(outer).toHaveBeenCalledOnce();
  });
});

it("closes the previous gateway's allowlist on disconnect", async () => {
  const { el, set } = await mount(800, 800, new DOMRect());
  chip(el, "allowlist").click();
  await el.updateComplete;
  expect(panel(el)).not.toBeNull();
  el.gateway = null;
  await el.updateComplete;
  expect(panel(el)).toBeNull();
  expect(el.shadowRoot?.querySelector('[data-chip-id="allowlist"]')).toBeNull();
  expect(set).not.toHaveBeenCalled();
});

it("does not follow a stale level read with an allowlist read on the next gateway", async () => {
  const { el, get, set } = await mount(800, 800, new DOMRect());
  const ask = await get();
  let finish!: (snapshot: ExecApprovalsSnapshot) => void;
  const slow = new Promise<ExecApprovalsSnapshot>((resolve) => { finish = resolve; });
  el.gateway = { get: () => slow, set };
  await el.updateComplete;
  const next = vi.fn<ExecApprovalsGateway["get"]>().mockResolvedValue({
    file: { version: 1, defaults: { security: "deny", ask: "off" }, agents: {} },
  });
  el.gateway = { get: next, set };
  await el.updateComplete;
  await vi.waitFor(() => expect(chip(el, "level").disabled).toBe(false));
  finish(ask);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(next).toHaveBeenCalledTimes(1);
  expect(el.shadowRoot?.querySelector('[data-chip-id="allowlist"]')).toBeNull();
  expect(set).not.toHaveBeenCalled();
});

it("names the allowlist field and identifies each removal target", async () => {
  const { el, set } = await mount(800, 800, new DOMRect());
  const patterns = ["tool-a", "tool-b"];
  el.gateway = {
    get: async () => ({
      file: {
        version: 1,
        defaults: { security: "allowlist", ask: "on-miss" },
        agents: { metre: { allowlist: patterns.map((pattern) => ({ pattern })) } },
      },
    }),
    set,
  };
  await el.updateComplete;
  await vi.waitFor(() => expect(chip(el, "allowlist").disabled).toBe(false));
  chip(el, "allowlist").click();
  await el.updateComplete;
  const dialog = panel(el)!;
  expect(dialog.querySelector("input")?.getAttribute("aria-label")).toBe("添加允许清单规则");
  const names = [...dialog.querySelectorAll(".pk-perm-allow__remove")].map((button) => button.getAttribute("aria-label"));
  expect(names).toEqual(["移除 tool-a", "移除 tool-b"]);
  expect(set).not.toHaveBeenCalled();
});

it.each(["success", "failure"])("ignores late level write %s while another gateway loads", async (result) => {
  const { el, get, set } = await mount(800, 800, new DOMRect());
  const snapshot = await get();
  let finish!: () => void;
  set.mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = () => result === "success" ? resolve(snapshot) : reject(new Error("old gateway"));
  }));
  chip(el, "level").click();
  await el.updateComplete;
  panel(el)!.querySelector<HTMLButtonElement>('[aria-checked="false"]')!.click();
  await vi.waitFor(() => expect(set).toHaveBeenCalledOnce());
  let loaded!: (snapshot: ExecApprovalsSnapshot) => void;
  const pending = new Promise<ExecApprovalsSnapshot>((resolve) => { loaded = resolve; });
  const next = vi.fn<ExecApprovalsGateway["get"]>().mockReturnValue(pending);
  el.gateway = { get: next, set };
  await el.updateComplete;
  finish();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(next).toHaveBeenCalledOnce();
  expect(chip(el, "level").disabled).toBe(true);
  expect(el.shadowRoot!.querySelector('[role="alert"]')).toBeNull();
  loaded(snapshot);
  await vi.waitFor(() => expect(chip(el, "level").disabled).toBe(false));
});

it("preserves the new gateway's draft when an old allowlist write succeeds", async () => {
  const { el, get, set } = await mount(800, 800, new DOMRect());
  const snapshot = await get();
  let finish!: () => void;
  set.mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve(snapshot);
  }));
  async function typePattern(value: string) {
    chip(el, "allowlist").click();
    await el.updateComplete;
    const input = panel(el)!.querySelector("input")!;
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;
  }
  await typePattern("old-tool");
  panel(el)!.querySelector<HTMLButtonElement>(".pk-perm-allow__add")!.click();
  await vi.waitFor(() => expect(set).toHaveBeenCalledOnce());
  el.gateway = { get: async () => snapshot, set };
  await el.updateComplete;
  await vi.waitFor(() => expect(chip(el, "allowlist").disabled).toBe(false));
  await typePattern("new-tool");
  finish();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(panel(el)!.querySelector("input")!.value).toBe("new-tool");
});
