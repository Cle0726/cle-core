import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAGE_ICON_PATHS } from "../../lib/icons-page-tools.ts";
import {
  installPowerSettings,
  type PinkiePowerApi,
  type PinkieTuningLike,
  type PowerSettingsBootHandle,
  type PowerSettingsBootRoot,
} from "./power-settings-boot.ts";
import { POWER_GROUPS, POWER_LEVELS, powerSummary } from "./power-settings-model.ts";

const NATIVE_FLAG = "__pinkiePowerNative";
const POWER_KEY = "__pinkiePower";
const RAIL_POLL_MS = 1500;
const TUNING_EVENTS = ["pinkie:tuning-change", "pinkie:motion-change", "pinkie:ease-change"];

type FakeTuning = PinkieTuningLike & {
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  setLevel: ReturnType<typeof vi.fn>;
  setAuto: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
};

function makeTuning(): FakeTuning {
  const tuning: FakeTuning = {
    level: "standard",
    auto: true,
    overrides: {},
    easing: {},
    DEFAULTS: {},
    OPTIONS: {},
    get: vi.fn((key: string): unknown =>
      Object.hasOwn(tuning.overrides, key) ? tuning.overrides[key] : tuning.DEFAULTS[key],
    ),
    set: vi.fn((key: string, value: unknown): void => {
      tuning.overrides[key] = value;
    }),
    setLevel: vi.fn((id: string): void => {
      tuning.level = id;
    }),
    setAuto: vi.fn((on: boolean): void => {
      tuning.auto = on;
    }),
    reset: vi.fn((): void => {
      tuning.overrides = {};
    }),
  };
  return tuning;
}

interface RootOptions {
  tuning?: PinkieTuningLike | null;
  poll?: ((callback: () => void, intervalMs: number) => unknown) | null;
}

function makeRoot(options: RootOptions = {}): PowerSettingsBootRoot {
  const target = new EventTarget();
  const extras: Record<string, unknown> = {
    document,
    PinkieTuning: options.tuning ?? null,
    Pinkie: options.poll ? { domWatch: { poll: options.poll } } : null,
    requestAnimationFrame: (callback: FrameRequestCallback): number => {
      callback(0);
      return 0;
    },
  };
  return Object.assign(target, extras) as unknown as PowerSettingsBootRoot;
}

function makeRail(withRoundtable: boolean): {
  rail: HTMLDivElement;
  roundtable: HTMLButtonElement | null;
} {
  const rail = document.createElement("div");
  rail.className = "chat-workspace-rail";
  let roundtable: HTMLButtonElement | null = null;
  if (withRoundtable) {
    const party = document.createElement("button");
    party.id = "pinkie-party-entry";
    rail.append(party);
    roundtable = document.createElement("button");
    roundtable.id = "pinkie-roundtable-entry";
    rail.append(roundtable);
    const tail = document.createElement("button");
    tail.id = "rail-tail";
    rail.append(tail);
  }
  document.body.append(rail);
  return { rail, roundtable };
}

function sheet(): HTMLElement | null {
  return document.getElementById("pinkie-power");
}

function entry(): HTMLElement | null {
  return document.getElementById("pinkie-power-entry");
}

const handles: PowerSettingsBootHandle[] = [];

function install(root: PowerSettingsBootRoot): PowerSettingsBootHandle | null {
  const handle = installPowerSettings(root);
  if (handle) {
    handles.push(handle);
  }
  return handle;
}

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-power-open");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("installPowerSettings: native flag", () => {
  it("synchronously defines a non-enumerable, read-only native flag", () => {
    const root = makeRoot({ tuning: makeTuning() });
    install(root);

    expect(root[NATIVE_FLAG]).toBe(true);
    const descriptor = Object.getOwnPropertyDescriptor(root, NATIVE_FLAG);
    expect(descriptor).toBeDefined();
    expect(descriptor?.value).toBe(true);
    expect(descriptor?.enumerable).toBe(false);
    expect(descriptor?.writable).toBe(false);
    expect(Object.keys(root)).not.toContain(NATIVE_FLAG);
  });

  it("sets the native flag before DOMContentLoaded and defers activation while loading", () => {
    Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
    try {
      makeRail(false);
      const root = makeRoot({ tuning: makeTuning() });
      const handle = install(root);

      expect(root[NATIVE_FLAG]).toBe(true);
      expect(handle).not.toBeNull();
      expect(handle?.api).toBeNull();
      expect(root[POWER_KEY]).toBeUndefined();
      expect(entry()).toBeNull();

      document.dispatchEvent(new Event("DOMContentLoaded"));

      expect(handle?.api).not.toBeNull();
      expect(root[POWER_KEY]).toBe(handle?.api);
      expect(entry()).not.toBeNull();
    } finally {
      Reflect.deleteProperty(document, "readyState");
    }
  });

  it("returns null without a document", () => {
    const root = makeRoot();
    Reflect.deleteProperty(root, "document");
    expect(installPowerSettings(root)).toBeNull();
    expect(Object.hasOwn(root, NATIVE_FLAG)).toBe(false);
  });
});

describe("installPowerSettings: legacy-injection guard", () => {
  it("stays inert when a legacy script already published the power API", () => {
    makeRail(true);
    const legacy = Object.freeze({ legacy: true }) as unknown as PinkiePowerApi;
    const poll = vi.fn();
    const root = makeRoot({ tuning: makeTuning(), poll });
    root[POWER_KEY] = legacy;

    const handle = install(root);

    expect(handle).toBeNull();
    expect(root[NATIVE_FLAG]).toBe(true);
    expect(root[POWER_KEY]).toBe(legacy);
    expect(entry()).toBeNull();
    expect(sheet()).toBeNull();
    expect(poll).not.toHaveBeenCalled();
  });
});

describe("installPowerSettings: native mount and API surface", () => {
  it("publishes a frozen API with the expected surface", () => {
    makeRail(false);
    const root = makeRoot({ tuning: makeTuning() });
    const handle = install(root);
    const api = root[POWER_KEY];

    expect(api).toBeDefined();
    expect(handle?.api).toBe(api);
    expect(Object.isFrozen(api)).toBe(true);
    expect(typeof api?.open).toBe("function");
    expect(typeof api?.close).toBe("function");
    expect(typeof api?.summary).toBe("function");
    expect(api?.isOpen).toBe(false);
    expect(api?.GROUPS).toBe(POWER_GROUPS);
    expect(api?.LEVELS).toBe(POWER_LEVELS);
  });

  it("mounts the rail entry right after the roundtable entry", () => {
    const { rail, roundtable } = makeRail(true);
    install(makeRoot({ tuning: makeTuning() }));

    const button = entry();
    expect(button).not.toBeNull();
    expect(button?.tagName).toBe("BUTTON");
    expect(button?.parentElement).toBe(rail);
    expect(roundtable?.nextElementSibling).toBe(button);
    expect(button?.getAttribute("aria-label")).toBe("打开进阶调节");
    expect(button?.querySelector("img")).toBeNull();
    expect(button?.querySelector("svg")?.getAttribute("data-pinkie-ic")).toBe("power-tuning");
  });

  it("appends the rail entry when there is no roundtable entry", () => {
    const { rail } = makeRail(false);
    install(makeRoot({ tuning: makeTuning() }));

    expect(entry()?.parentElement).toBe(rail);
    expect(rail.lastElementChild).toBe(entry());
  });

  it("does not mount an entry when the rail is missing", () => {
    install(makeRoot({ tuning: makeTuning() }));
    expect(entry()).toBeNull();
  });

  it("registers the rail mount with Pinkie.domWatch.poll and remounts on poll", () => {
    const poll = vi.fn<(callback: () => void, intervalMs: number) => unknown>();
    install(makeRoot({ tuning: makeTuning(), poll }));

    expect(poll).toHaveBeenCalledTimes(1);
    expect(poll).toHaveBeenCalledWith(expect.any(Function), RAIL_POLL_MS);
    expect(entry()).toBeNull();

    const { rail, roundtable } = makeRail(true);
    const callback = poll.mock.calls[0][0];
    callback();

    expect(entry()?.parentElement).toBe(rail);
    expect(roundtable?.nextElementSibling).toBe(entry());

    callback();
    expect(document.querySelectorAll("#pinkie-power-entry")).toHaveLength(1);
  });

  it("open() builds and shows the sheet and marks the document", () => {
    makeRail(false);
    const root = makeRoot({ tuning: makeTuning() });
    install(root);
    const api = root[POWER_KEY];

    expect(sheet()).toBeNull();
    api?.open();

    const node = sheet();
    expect(node).not.toBeNull();
    expect(node?.hidden).toBe(false);
    expect(node?.classList.contains("is-open")).toBe(true);
    expect(api?.isOpen).toBe(true);
    expect(document.documentElement.hasAttribute("data-pinkie-power-open")).toBe(true);

    const dialog = node?.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.getAttribute("aria-labelledby")).toBe("pinkie-power-title");
    expect(document.getElementById("pinkie-power-title")).not.toBeNull();
    expect(node?.querySelectorAll("[data-level]")).toHaveLength(POWER_LEVELS.length);
    expect(node?.querySelectorAll(".pinkie-power__card")).toHaveLength(POWER_GROUPS.length);
    for (const group of POWER_GROUPS) {
      const icon = node?.querySelector(`.pinkie-power__card--${group.id} .pinkie-power__card-icon`);
      expect(icon?.textContent).toBe("");
      expect(icon?.getAttribute("aria-hidden")).toBe("true");
      expect(icon?.querySelector("svg.pinkie-page-mark")?.getAttribute("aria-hidden")).toBe("true");
      expect(icon?.querySelector("svg.pinkie-page-mark path")?.getAttribute("d")).toBe(
        PAGE_ICON_PATHS[group.id as keyof typeof PAGE_ICON_PATHS],
      );
    }

    api?.open();
    expect(document.querySelectorAll("#pinkie-power")).toHaveLength(1);
  });

  it("open() is a no-op without PinkieTuning", () => {
    const root = makeRoot({ tuning: null });
    install(root);
    root[POWER_KEY]?.open();

    expect(sheet()).toBeNull();
    expect(document.documentElement.hasAttribute("data-pinkie-power-open")).toBe(false);
  });

  it("clicking the rail entry opens the sheet", () => {
    makeRail(true);
    const root = makeRoot({ tuning: makeTuning() });
    install(root);

    entry()?.click();

    expect(sheet()?.hidden).toBe(false);
    expect(root[POWER_KEY]?.isOpen).toBe(true);
  });

  it("keeps the first reverse Tab inside the newly focused sheet, wraps both directions, and restores the opener", () => {
    makeRail(false);
    const root = makeRoot({ tuning: makeTuning() });
    install(root);
    const opener = entry()!;
    opener.focus();
    opener.click();
    const dialog = sheet()!.querySelector<HTMLElement>('[role="dialog"]')!;
    const first = dialog.querySelector<HTMLButtonElement>(".pinkie-power__close")!;
    const last = dialog.querySelector<HTMLButtonElement>(".pinkie-power__done")!;
    expect(document.activeElement).toBe(dialog);

    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      document.activeElement!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    tab(true);
    expect(document.activeElement).toBe(last);
    tab();
    expect(document.activeElement).toBe(first);
    tab(true);
    expect(document.activeElement).toBe(last);

    last.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(root[POWER_KEY]?.isOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("close() hides the sheet and clears the document mark", () => {
    const root = makeRoot({ tuning: makeTuning() });
    install(root);
    const api = root[POWER_KEY];
    api?.open();
    api?.close();

    const node = sheet();
    expect(node).not.toBeNull();
    expect(node?.hidden).toBe(true);
    expect(node?.classList.contains("is-open")).toBe(false);
    expect(api?.isOpen).toBe(false);
    expect(document.documentElement.hasAttribute("data-pinkie-power-open")).toBe(false);

    expect(() => api?.close()).not.toThrow();
  });

  it("closes on Escape, on the backdrop and on the close button", () => {
    const root = makeRoot({ tuning: makeTuning() });
    install(root);
    const api = root[POWER_KEY];

    api?.open();
    sheet()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(api?.isOpen).toBe(false);

    api?.open();
    sheet()?.click();
    expect(api?.isOpen).toBe(false);

    api?.open();
    sheet()?.querySelector<HTMLButtonElement>(".pinkie-power__close")?.click();
    expect(api?.isOpen).toBe(false);

    api?.open();
    sheet()?.querySelector<HTMLButtonElement>(".pinkie-power__done")?.click();
    expect(api?.isOpen).toBe(false);
  });

  it("clicking a level button calls PinkieTuning.setLevel and marks it pressed", () => {
    const tuning = makeTuning();
    const root = makeRoot({ tuning });
    install(root);
    root[POWER_KEY]?.open();

    const target = POWER_LEVELS.find((level) => level.id !== tuning.level) ?? POWER_LEVELS[0];
    const button = sheet()?.querySelector<HTMLButtonElement>(`[data-level="${target.id}"]`);
    expect(button).not.toBeNull();
    button?.click();

    expect(tuning.setLevel).toHaveBeenCalledTimes(1);
    expect(tuning.setLevel).toHaveBeenCalledWith(target.id);
    expect(button?.classList.contains("is-on")).toBe(true);
    expect(button?.getAttribute("aria-checked")).toBe("true");
    for (const other of sheet()?.querySelectorAll<HTMLButtonElement>("[data-level]") ?? []) {
      if (other !== button) {
        expect(other.getAttribute("aria-checked")).toBe("false");
      }
    }
    const status = sheet()?.querySelector(".pinkie-power__status");
    expect(status?.textContent).toContain(target.title);
  });

  it("reset calls PinkieTuning.reset", () => {
    const tuning = makeTuning();
    const root = makeRoot({ tuning });
    install(root);
    root[POWER_KEY]?.open();

    sheet()?.querySelector<HTMLButtonElement>(".pinkie-power__reset")?.click();
    expect(tuning.reset).toHaveBeenCalledTimes(1);
  });
});

describe("installPowerSettings: 轻量模式 and folded rows", () => {
  function makeLite() {
    const lite = {
      on: false,
      set: vi.fn((value: boolean): void => {
        lite.on = value;
      }),
    };
    return lite;
  }

  it("folds everything but the everyday rows behind 更多设置", () => {
    const root = makeRoot({ tuning: makeTuning() });
    install(root);
    root[POWER_KEY]?.open();
    const more = sheet()!.querySelector<HTMLButtonElement>(".pinkie-power__more")!;
    const folded = sheet()!.querySelector<HTMLElement>("#pinkie-power-more")!;
    expect(folded.hidden).toBe(true);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(folded.querySelectorAll(".pinkie-power__card")).toHaveLength(POWER_GROUPS.length - 1);
    more.click();
    expect(folded.hidden).toBe(false);
    expect(more.getAttribute("aria-expanded")).toBe("true");
  });

  it("switches 轻量模式 and greys out the ambience row while it is on", () => {
    const lite = makeLite();
    const root = makeRoot({ tuning: makeTuning() });
    root.Pinkie = { lite };
    install(root);
    root[POWER_KEY]?.open();
    const toggle = sheet()!.querySelector<HTMLButtonElement>('[role="switch"]')!;
    const ambience = [...sheet()!.querySelectorAll<HTMLElement>(".pinkie-power__row")].find((row) =>
      row.textContent?.includes("聊天背景氛围"),
    )!;
    const radios = () => [...ambience.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(radios().every((radio) => !radio.disabled)).toBe(true);

    toggle.click();
    expect(lite.set).toHaveBeenLastCalledWith(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(radios().every((radio) => radio.disabled)).toBe(true);

    sheet()!.querySelector<HTMLButtonElement>(".pinkie-power__reset")!.click();
    expect(lite.set).toHaveBeenLastCalledWith(false);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("wears 碧琪's marks: a small avatar and one, two, three stars on the levels", () => {
    const root = makeRoot({ tuning: makeTuning() });
    install(root);
    root[POWER_KEY]?.open();
    const avatar = sheet()!.querySelector<HTMLImageElement>(".pinkie-power__avatar")!;
    expect(avatar.getAttribute("src")).toBe("/laolao-mode-chat-sm.png");
    expect(avatar.alt).toBe("");
    const stars = [...sheet()!.querySelectorAll("[data-level] .pinkie-power__stars")];
    expect(stars.map((node) => node.children.length)).toEqual([1, 2, 3]);
    expect(stars.every((node) => node.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("shows no switch when the page has no 轻量模式", () => {
    const root = makeRoot({ tuning: makeTuning() });
    install(root);
    root[POWER_KEY]?.open();
    expect(sheet()!.querySelector('[role="switch"]')).toBeNull();
  });
});

describe("installPowerSettings: summary", () => {
  it("summary() mirrors powerSummary for the current level and overrides", () => {
    const tuning = makeTuning();
    const root = makeRoot({ tuning });
    install(root);
    const api = root[POWER_KEY];

    const before = api?.summary();
    expect(before).toEqual(powerSummary(tuning));

    tuning.overrides = { alpha: 1, beta: 2 };
    const after = api?.summary();
    expect(after).toEqual(powerSummary(tuning));
    expect(after).not.toEqual(before);

    const target = POWER_LEVELS.find((level) => level.id !== tuning.level) ?? POWER_LEVELS[0];
    tuning.level = target.id;
    expect(api?.summary()).toEqual(powerSummary(tuning));
  });

  it("dispatches pinkie:power-summary with the summary on sync", () => {
    const tuning = makeTuning();
    const root = makeRoot({ tuning });
    install(root);
    const seen: unknown[] = [];
    root.addEventListener("pinkie:power-summary", (event) => {
      seen.push((event as CustomEvent).detail);
    });

    root[POWER_KEY]?.open();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[seen.length - 1]).toEqual(powerSummary(tuning));

    tuning.overrides = { alpha: 1 };
    root.dispatchEvent(new Event("pinkie:tuning-change"));
    expect(seen[seen.length - 1]).toEqual(powerSummary(tuning));
  });
});

describe("installPowerSettings: dispose", () => {
  it("removes the sheet, entry, listeners, poll timer and the published API", () => {
    makeRail(true);
    const stop = vi.fn();
    const poll = vi.fn((): unknown => stop);
    const root = makeRoot({ tuning: makeTuning(), poll });
    const handle = installPowerSettings(root);
    expect(handle).not.toBeNull();
    root[POWER_KEY]?.open();
    expect(sheet()).not.toBeNull();
    expect(entry()).not.toBeNull();

    const removeSpy = vi.spyOn(root, "removeEventListener");
    handle?.dispose();

    expect(sheet()).toBeNull();
    expect(entry()).toBeNull();
    expect(stop).toHaveBeenCalledTimes(1);
    for (const type of TUNING_EVENTS) {
      expect(removeSpy).toHaveBeenCalledWith(type, expect.any(Function));
    }
    expect(Object.hasOwn(root, POWER_KEY)).toBe(false);
    expect(root[POWER_KEY]).toBeUndefined();
    expect(document.documentElement.hasAttribute("data-pinkie-power-open")).toBe(false);

    expect(() => handle?.dispose()).not.toThrow();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("clears an interval-id poll handle and stays inert afterwards", () => {
    makeRail(false);
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    const poll = vi.fn((): unknown => 4242);
    const root = makeRoot({ tuning: makeTuning(), poll });
    const handle = installPowerSettings(root);
    const api = root[POWER_KEY];

    handle?.dispose();

    expect(clearSpy).toHaveBeenCalledWith(4242);
    api?.open();
    expect(sheet()).toBeNull();
    expect(entry()).toBeNull();
  });

  it("stops an object poll handle", () => {
    const cancel = vi.fn();
    const root = makeRoot({ tuning: makeTuning(), poll: () => ({ cancel }) });
    const handle = installPowerSettings(root);
    handle?.dispose();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("does not delete an API it does not own", () => {
    const root = makeRoot({ tuning: makeTuning() });
    const handle = installPowerSettings(root);
    const foreign = Object.freeze({ foreign: true }) as unknown as PinkiePowerApi;
    root[POWER_KEY] = foreign;
    handle?.dispose();
    expect(root[POWER_KEY]).toBe(foreign);
  });
});

describe("power-settings.css guardrails", () => {
  const candidates = [
    path.resolve(process.cwd(), "ui/src/styles/power-settings.css"),
    path.resolve(process.cwd(), "src/styles/power-settings.css"),
  ];
  const cssPath = candidates.find((candidate) => fs.existsSync(candidate));

  it("exists", () => {
    expect(cssPath).toBeDefined();
  });

  it("uses no !important and styles the sheet, hidden state and entry", () => {
    const css = fs.readFileSync(cssPath ?? candidates[0], "utf8");
    expect(css.match(/!important/g) ?? []).toHaveLength(0);
    expect(css).toContain("#pinkie-power");
    expect(css).toContain("#pinkie-power[hidden]");
    expect(css).toContain("#pinkie-power-entry");
  });
});
