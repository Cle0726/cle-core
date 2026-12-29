// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createEngineMenu } from "./metre-engine-menu.ts";
import { createEngineStore, type EngineCatalog } from "./metre-engine-store.ts";

it.each([false, true])("ignores a dismissed menu's late players (reopened: %s)", async (reopen) => {
  let resolve!: (value: unknown) => void;
  const first = new Promise<unknown>((done) => {
    resolve = done;
  });
  const latest = { players: [{ id: "p", name: "最新", engine: "metre", level: "auto" }] };
  const players = vi.fn().mockReturnValueOnce(first).mockResolvedValue(latest);
  const store = createEngineStore({
    rpc: async (method) =>
      method === "pinkie.engines.players" ? players() : { enabled: true, engines: [] },
    toast: vi.fn(),
    sessionKey: () => "session",
  });
  const anchor = document.body.appendChild(document.createElement("button"));
  const menu = createEngineMenu({
    doc: document,
    win: window,
    store,
    isMetre: () => true,
    repaint: vi.fn(),
  });
  try {
    const pending = menu.open(anchor);
    menu.close();
    if (reopen) {
      await menu.open(anchor);
      expect(document.querySelector(".pk-eng-menu")?.textContent).toContain("最新");
    }
    resolve({ players: [] });
    await pending;
    expect(store.cast).toEqual(reopen ? latest : null);
  } finally {
    menu.close();
    anchor.remove();
  }
});

function chooserFixture() {
  let key = "agent:metre:test:a";
  let metre = true;
  const cast = {
    players: [
      {
        id: "p",
        name: "测试乐手",
        engine: "codex",
        model: "synthetic",
        level: "approval-required",
      },
    ],
  };
  const catalog: EngineCatalog = {
    enabled: false,
    engines: [
      { id: "codex", name: "Codex", state: "signin", models: [] },
      { id: "claudeAgent", name: "Claude Code", state: "signin", models: [] },
    ],
  };
  const players = vi.fn().mockResolvedValue(cast);
  const rpc = vi.fn(async (method: string) => {
    if (method === "pinkie.engines.players") {
      return players();
    }
    if (method === "pinkie.engines.catalog") {
      return catalog;
    }
    throw new Error("No engine action is allowed in the chooser focus fixture");
  });
  const store = createEngineStore({ rpc, toast: vi.fn(), sessionKey: () => key });
  const anchor = document.body.appendChild(document.createElement("button"));
  const outside = document.body.appendChild(document.createElement("button"));
  const menu = createEngineMenu({
    doc: document,
    win: window,
    store,
    isMetre: () => metre,
    repaint: vi.fn(),
  });
  menu.attach();
  const rects = vi
    .spyOn(HTMLElement.prototype, "getClientRects")
    .mockImplementation(function (this: HTMLElement) {
      return { length: this.hidden ? 0 : 1 } as DOMRectList;
    });
  return {
    menu,
    anchor,
    outside,
    store,
    rpc,
    catalog,
    players,
    setKey(value: string) {
      key = value;
    },
    setMetre(value: boolean) {
      metre = value;
    },
    cleanup() {
      menu.detach();
      anchor.remove();
      outside.remove();
      rects.mockRestore();
    },
  };
}
const dispatchKey = (key: string, element: HTMLElement, extra: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
  element.dispatchEvent(event);
  return event;
};
const options = () => [
  ...document.querySelectorAll<HTMLElement>(
    ".pk-eng-menu .pk-eng-menu__item,.pk-eng-menu .pk-eng-menu__back",
  ),
];

it("follows the focused chip to its selected option, navigates visible choices and restores focus", async () => {
  const f = chooserFixture();
  try {
    f.anchor.focus();
    await f.menu.open(f.anchor);
    const [metre, codex, claude] = options();
    expect(document.activeElement).toBe(metre);
    expect(metre?.dataset.engineChoice).toBe("metre");
    expect(dispatchKey("ArrowDown", metre).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(codex);
    expect(dispatchKey("End", codex).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(claude);
    codex.hidden = true;
    expect(dispatchKey("ArrowUp", claude).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(metre);
    expect(dispatchKey("Home", metre, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKey("ArrowDown", metre, { isComposing: true }).defaultPrevented).toBe(false);
    expect(dispatchKey("Escape", metre).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(f.anchor);
    expect(f.menu.isOpen()).toBe(false);
    await f.menu.open(f.anchor, "engines", "codex");
    expect((document.activeElement as HTMLElement)?.dataset.engineChoice).toBe("codex");
    expect(
      f.rpc.mock.calls.every(([method]) =>
        ["pinkie.engines.catalog", "pinkie.engines.players"].includes(method),
      ),
    ).toBe(true);
  } finally {
    f.cleanup();
  }
});

it("does not steal focus or consume Escape from an unrelated control while a menu loads or is open", async () => {
  const f = chooserFixture();
  let resolve!: (value: unknown) => void;
  f.players.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  try {
    f.anchor.focus();
    const waiting = f.menu.open(f.anchor);
    f.outside.focus();
    resolve({ players: [] });
    await waiting;
    expect(document.activeElement).toBe(f.outside);
    expect(dispatchKey("Escape", f.outside).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(f.outside);
    expect(f.menu.isOpen()).toBe(false);
  } finally {
    f.cleanup();
  }
});

it.each(["session", "mode", "anchor"])(
  "rejects late menu options after %s no longer owns the menu",
  async (boundary) => {
    const f = chooserFixture();
    let resolve!: (value: unknown) => void;
    f.players.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    try {
      const waiting = f.menu.open(f.anchor);
      if (boundary === "session") {
        f.setKey("agent:metre:test:b");
      }
      if (boundary === "mode") {
        f.setMetre(false);
      }
      if (boundary === "anchor") {
        f.anchor.remove();
      }
      resolve({ players: [{ id: "late", name: "过期" }] });
      await waiting;
      expect(f.menu.isOpen()).toBe(false);
      expect(f.store.cast).toBeNull();
      expect(document.querySelector(".pk-eng-menu")).toBeNull();
    } finally {
      f.cleanup();
    }
  },
);

it("ignores a stale option click and closes a previously owned menu without choosing an engine", async () => {
  const f = chooserFixture();
  try {
    await f.menu.open(f.anchor);
    const prior = options()[0];
    f.setKey("agent:metre:test:b");
    prior.click();
    expect(
      f.rpc.mock.calls.every(([method]) =>
        ["pinkie.engines.catalog", "pinkie.engines.players"].includes(method),
      ),
    ).toBe(true);
    expect(f.menu.isOpen()).toBe(false);
  } finally {
    f.cleanup();
  }
});

it("cannot open for a missing session, inactive mode, detached anchor or lagging store session", async () => {
  const f = chooserFixture();
  try {
    f.setMetre(false);
    await f.menu.open(f.anchor);
    expect(f.menu.isOpen()).toBe(false);
    f.setMetre(true);
    f.store.key = "agent:metre:test:stale";
    await f.menu.open(f.anchor);
    expect(f.menu.isOpen()).toBe(false);
    f.store.key = "";
    f.setKey("");
    await f.menu.open(f.anchor);
    expect(f.menu.isOpen()).toBe(false);
    f.setKey("agent:metre:test:a");
    f.anchor.remove();
    await f.menu.open(f.anchor);
    expect(f.menu.isOpen()).toBe(false);
    expect(f.rpc).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});

it("model Back follows the owning engine rather than losing focus or changing the selection", async () => {
  const f = chooserFixture();
  f.catalog.enabled = true;
  const codex = f.catalog.engines![0];
  codex.state = "ready";
  codex.models = [
    { slug: "synthetic-a", name: "模型 A" },
    { slug: "synthetic-b", name: "模型 B" },
  ];
  f.store.view = { pref: { engine: "metre" } };
  try {
    f.anchor.focus();
    await f.menu.open(f.anchor, "models", "codex");
    const [back, firstModel] = options();
    expect(document.activeElement).toBe(firstModel);
    expect(dispatchKey("Home", firstModel).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(back);
    back.click();
    await vi.waitFor(() =>
      expect((document.activeElement as HTMLElement)?.dataset.engineChoice).toBe("codex"),
    );
    expect(f.store.pref().engine).toBe("metre");
    expect(
      f.rpc.mock.calls.every(([method]) =>
        ["pinkie.engines.catalog", "pinkie.engines.players"].includes(method),
      ),
    ).toBe(true);
  } finally {
    f.cleanup();
  }
});

it("keyboard events on a nested player removal control never select or authorize that player", async () => {
  const f = chooserFixture();
  f.catalog.enabled = true;
  const codex = f.catalog.engines![0];
  codex.state = "ready";
  try {
    await f.menu.open(f.anchor);
    const drop = document.querySelector<HTMLButtonElement>(".pk-eng-menu__drop")!;
    drop.focus();
    expect(dispatchKey("Enter", drop).defaultPrevented).toBe(false);
    expect(dispatchKey(" ", drop).defaultPrevented).toBe(false);
    expect(f.menu.isOpen()).toBe(true);
    expect(
      f.rpc.mock.calls.every(([method]) =>
        ["pinkie.engines.catalog", "pinkie.engines.players"].includes(method),
      ),
    ).toBe(true);
  } finally {
    f.cleanup();
  }
});

it("caps both menu layers outside a four-line draft in a short 820px viewport", async () => {
  const f = chooserFixture();
  const dock = document.createElement("div");
  dock.className = "pk-eng-dock";
  const frame = document.createElement("div");
  frame.className = "pk-eng-input";
  dock.append(frame);
  frame.append(f.anchor);
  document.body.append(dock);
  const geometry = (top: number, bottom: number, left: number, width: number) =>
    ({ top, bottom, left, width, right: left + width, height: bottom - top }) as DOMRect;
  vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(geometry(188, 400, 200, 580));
  vi.spyOn(f.anchor, "getBoundingClientRect").mockReturnValue(geometry(360, 384, 210, 72));
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(820);
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(440);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.style.maxHeight ? Number.parseInt(this.style.maxHeight, 10) : 320;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
  try {
    f.catalog.enabled = true;
    f.catalog.engines![0].state = "ready";
    f.catalog.engines![0].models = [{ slug: "a", name: "模型 A" }];
    for (const step of ["engines", "models"] as const) {
      await f.menu.open(f.anchor, step, "codex");
      const node = document.querySelector<HTMLElement>(".pk-eng-menu")!;
      expect(node.style.maxHeight).toBe("168px");
      const top = Number.parseInt(node.style.top, 10);
      expect(top).toBeGreaterThanOrEqual(12);
      expect(top + node.offsetHeight).toBeLessThanOrEqual(180);
      if (step === "models") {
        expect(node.querySelector(".pk-eng-menu__back")?.parentElement).toBe(node);
      }
    }
  } finally {
    f.cleanup();
    dock.remove();
    vi.restoreAllMocks();
  }
});

it("closes when another composer chip is pressed, and leaves its own chip as the toggle", async () => {
  const f = chooserFixture();
  const other = document.body.appendChild(document.createElement("button"));
  other.className = "pk-eng-chip pk-perm-chip";
  try {
    f.anchor.className = "pk-eng-chip";
    await f.menu.open(f.anchor);
    // The outside listener is attached on the next tick.
    await new Promise((done) => {
      setTimeout(done, 0);
    });
    f.anchor.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(f.menu.isOpen()).toBe(true);
    other.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(f.menu.isOpen()).toBe(false);
    expect(document.querySelector(".pk-eng-menu")).toBeNull();
  } finally {
    other.remove();
    f.cleanup();
  }
});
