// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreAllow } from "./metre-allow-boot.ts";
import {
  bareStar,
  createMetreAllow,
  entriesOf,
  friendlyError,
  levelIsRuleOnly,
  levelNote,
  problem,
  type ApprovalsFile,
  type MetreAllow,
} from "./metre-allow.ts";

type Call = { method: string; params: Record<string, unknown> };

const SIDEBAR_KEY = "__laolaoSidebar";

function clone<T>(value: T): T {
  return structuredClone(value);
}

function makeGateway(initial: ApprovalsFile) {
  let file = clone(initial);
  let rev = 1;
  let hash = "h1";
  const calls: Call[] = [];
  const setFailures: unknown[] = [];
  const gwRequest = vi.fn(async (method: string, params: unknown) => {
    const p = (params ?? {}) as Record<string, unknown>;
    calls.push({ method, params: clone(p) });
    if (method === "exec.approvals.get") {
      return { file: clone(file), hash };
    }
    if (method === "exec.approvals.set") {
      const failure = setFailures.shift();
      if (failure) {
        throw failure;
      }
      if (p.baseHash !== hash) {
        throw new Error("exec approvals changed since last load");
      }
      file = clone(p.file as ApprovalsFile);
      hash = `h${++rev}`;
      return { file: clone(file), hash };
    }
    throw new Error("unknown method");
  });
  return {
    gwRequest,
    calls,
    setFailures,
    get file() {
      return file;
    },
    sets: () => calls.filter((call) => call.method === "exec.approvals.set"),
    gets: () => calls.filter((call) => call.method === "exec.approvals.get"),
  };
}

const ASK_FILE: ApprovalsFile = {
  version: 1,
  defaults: { security: "full", ask: "off" },
  agents: {
    main: { security: "full", allowlist: [{ pattern: "rm" }] },
    metre: {
      security: "allowlist",
      ask: "on-miss",
      allowlist: [
        { id: "a1", pattern: "git" },
        { id: "a2", pattern: "/usr/local/bin/node", argPattern: "--version" },
      ],
    },
  },
};

function setupDom(mode = "metre"): Element {
  document.documentElement.setAttribute("data-laolao-mode", mode);
  document.body.innerHTML =
    '<div id="laolao-user-settings"><main class="pinkie-user-settings__scroll">' +
    '<section class="other-card"></section><footer class="pinkie-user-settings__footer"></footer>' +
    "</main></div>";
  return document.querySelector(".pinkie-user-settings__scroll")!;
}

const card = () => document.querySelector<HTMLElement>(".pk-metre-allow");
const status = () => document.querySelector<HTMLElement>(".pk-metre-allow__status")!;
const field = () => document.querySelector<HTMLInputElement>(".pk-metre-allow__input")!;
const addButton = () =>
  document.querySelector<HTMLButtonElement>(".pk-metre-allow__add .pinkie-user-settings__button")!;
const rows = () => [...document.querySelectorAll<HTMLElement>(".pk-metre-allow__item")];
const rowTitles = () =>
  rows().map((row) => row.querySelector(".pinkie-user-settings__row-title")?.textContent);

function typeAndAdd(value: string): void {
  field().value = value;
  field().dispatchEvent(new Event("input"));
  addButton().click();
}

let active: MetreAllow | null = null;

function start(initial: ApprovalsFile = ASK_FILE, mode = "metre") {
  setupDom(mode);
  const gateway = makeGateway(initial);
  let pollTick: (() => void) | null = null;
  const stop = vi.fn();
  const warn = vi.fn();
  active = createMetreAllow({
    doc: document,
    win: window,
    gwRequest: gateway.gwRequest,
    poll: (handler) => {
      pollTick = handler;
      return stop;
    },
    warn,
  });
  active.attach();
  return { gateway, tick: () => pollTick?.(), stop, warn };
}

afterEach(() => {
  active?.detach();
  active = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  const w = window as unknown as Record<string, unknown>;
  delete w.Pinkie;
  delete w[SIDEBAR_KEY];
});

describe("metre-allow pure helpers", () => {
  it("explains whether the list is in effect", () => {
    expect(levelNote({ agents: { metre: { security: "deny" } } })).toBe(
      "放手程度现在是「不跑命令」，这份清单暂时不起作用。",
    );
    expect(levelNote({ agents: { metre: { security: "allowlist", ask: "always" } } })).toBe(
      "放手程度现在是每条命令都先问你，清单暂时不起作用。",
    );
    expect(levelNote({ version: 1 })).toBe(
      "放手程度现在是「自动」：命令都直接跑，这份清单暂时不起作用；换到「问我」才按它放行。",
    );
    expect(levelNote(ASK_FILE)).toBe("清单里的命令直接跑，清单外的先问你。");
    expect(levelNote({ defaults: { security: "allowlist", ask: "off" } })).toBe(
      "清单里的命令直接跑，清单外的不跑。",
    );
    expect(
      levelNote({ agents: { metre: { security: "allowlist", allowlist: [{ pattern: " * " }] } } }),
    ).toBe("清单里有「全部命令」，所以都会直接跑，不再问你。");
  });

  it("flags only the plain list-rule restatement as explanation", () => {
    expect(levelIsRuleOnly(ASK_FILE)).toBe(true);
    expect(levelIsRuleOnly({ defaults: { security: "allowlist", ask: "off" } })).toBe(true);
    expect(levelIsRuleOnly({ agents: { metre: { security: "deny" } } })).toBe(false);
    expect(levelIsRuleOnly({ agents: { metre: { security: "allowlist", ask: "always" } } })).toBe(
      false,
    );
    expect(levelIsRuleOnly({ version: 1 })).toBe(false);
    expect(
      levelIsRuleOnly({
        agents: { metre: { security: "allowlist", allowlist: [{ pattern: "*" }] } },
      }),
    ).toBe(false);
  });

  it("only a bare * without argPattern counts as all commands", () => {
    expect(
      bareStar({ agents: { metre: { allowlist: [{ pattern: "*", argPattern: "-v" }] } } }),
    ).toBe(false);
    expect(bareStar({ agents: { metre: { allowlist: [{ pattern: "*" }] } } })).toBe(true);
  });

  it("drops malformed entries", () => {
    const file = {
      agents: {
        metre: { allowlist: [null, { pattern: "  " }, { pattern: 3 }, { pattern: "go" }] },
      },
    } as unknown as ApprovalsFile;
    expect(entriesOf(file).map((entry) => entry.pattern)).toEqual(["go"]);
    expect(entriesOf({ agents: { metre: { allowlist: "git" } } })).toEqual([]);
  });

  it("validates a new pattern with the injection's wording", () => {
    const list = [{ pattern: "git" }];
    expect(problem("", list)).toBe("先写一个命令名或路径。");
    expect(problem("a\nb", list)).toBe("一次只写一条，不要换行。");
    expect(problem("x".repeat(201), list)).toBe("太长了（最多 200 个字）。");
    expect(problem("git", list)).toBe("清单里已经有这一条了。");
    // Literal dedupe: GIT is not the existing git.
    expect(problem("GIT", list)).toBe("");
  });

  it("keeps only presentable Chinese error text", () => {
    expect(friendlyError(new Error("网关忙，请稍后"), "兜底")).toBe("网关忙，请稍后");
    expect(friendlyError(new Error("request timed out"), "兜底")).toBe("兜底");
    expect(friendlyError(new Error("出错 {code: 1}"), "兜底")).toBe("兜底");
    expect(friendlyError("出错 undefined", "兜底")).toBe("兜底");
    expect(friendlyError(null, "兜底")).toBe("兜底");
  });
});

describe("metre-allow card", () => {
  it("mounts once before the settings footer and stays hidden outside Metre", async () => {
    const { gateway } = start(ASK_FILE, "classic");
    const scroll = document.querySelector(".pinkie-user-settings__scroll")!;
    expect(card()).not.toBeNull();
    expect(card()!.nextElementSibling?.classList.contains("pinkie-user-settings__footer")).toBe(
      true,
    );
    expect(card()!.hidden).toBe(true);
    expect(gateway.gwRequest).not.toHaveBeenCalled();
    window.dispatchEvent(new CustomEvent("pinkie:settings-ready", { detail: scroll }));
    expect(document.querySelectorAll(".pk-metre-allow")).toHaveLength(1);
    expect(card()!.querySelector("h3")?.textContent).toBe("允许的命令");
    const icon = card()!.querySelector(".pinkie-user-settings__icon");
    expect(icon?.textContent).toBe("");
    const svg = icon?.querySelector("svg.pinkie-page-mark");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(
      "m12 2 8 3v6q0 7-8 11-8-4-8-11V5l8-3Zm-4 10 3 3 5-6",
    );
  });

  it("delegates the header icon to Pinkie.pageTools.putIcon when present", () => {
    const putIcon = vi.fn((host: Element, name: string) => {
      host.setAttribute("data-icon-name", name);
    });
    (window as unknown as Record<string, unknown>).Pinkie = { pageTools: { putIcon } };
    start(ASK_FILE, "classic");
    const icon = card()!.querySelector(".pinkie-user-settings__icon");
    expect(putIcon).toHaveBeenCalledWith(icon, "shield");
    expect(icon?.getAttribute("data-icon-name")).toBe("shield");
  });

  it("loads the metre allowlist and paints rows, path segments and arg hints", async () => {
    start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(card()!.hidden).toBe(false);
    expect(status().textContent).toBe("清单里的命令直接跑，清单外的先问你。");
    expect(rowTitles()).toEqual(["git", "/usr/local/bin/node"]);
    const segs = [...rows()[1].querySelectorAll(".pk-metre-allow__seg")].map((s) => s.textContent);
    expect(segs).toEqual(["/", "usr/", "local/", "bin/", "node"]);
    expect(rows()[1].textContent).toContain("参数：--version");
    expect(rows()[0].querySelector("button")?.getAttribute("aria-label")).toBe(
      "从允许清单里移除 git",
    );
    // First example not already in the list.
    expect(field().placeholder).toBe("例如 pnpm");
    expect(addButton().disabled).toBe(true);
  });

  it("shows the empty note and the next free example", async () => {
    start({
      agents: { metre: { security: "allowlist", allowlist: [{ pattern: "pnpm" }] } },
    });
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(field().placeholder).toBe("例如 node");
    active?.detach();
    active = null;
    start({ version: 1 });
    await vi.waitFor(() => expect(card()!.textContent).toContain("清单是空的。"));
  });

  it("adds an entry by rewriting only agents.metre.allowlist with baseHash", async () => {
    const { gateway } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    typeAndAdd("  pnpm  ");
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    const [set] = gateway.sets();
    expect(set.params.baseHash).toBe("h1");
    const written = set.params.file as ApprovalsFile;
    expect(written.defaults).toEqual(ASK_FILE.defaults);
    expect(written.agents?.main).toEqual(ASK_FILE.agents?.main);
    expect(written.agents?.metre?.security).toBe("allowlist");
    expect(written.agents?.metre?.ask).toBe("on-miss");
    expect(written.agents?.metre?.allowlist).toEqual([
      { id: "a1", pattern: "git" },
      { id: "a2", pattern: "/usr/local/bin/node", argPattern: "--version" },
      { pattern: "pnpm" },
    ]);
    expect(field().value).toBe("");
    expect(rowTitles()[2]).toBe("pnpm");
  });

  it("adds on Enter and refuses a duplicate without writing", async () => {
    const { gateway } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    field().value = "git";
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(status().textContent).toBe("清单里已经有这一条了。");
    expect(status().dataset.tone).toBe("warn");
    expect(gateway.sets()).toHaveLength(0);
  });

  it("needs a second click before adding a bare *", async () => {
    const { gateway } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    typeAndAdd("*");
    expect(status().textContent).toBe(
      "单独一个 * 会放行所有命令，以后不再问你。确定的话再点一次「确认放行全部」。",
    );
    expect(addButton().textContent).toBe("确认放行全部");
    expect(gateway.sets()).toHaveLength(0);
    addButton().click();
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    expect(rowTitles()[2]).toBe("全部命令（不再询问）");
    expect(rows()[2].classList.contains("pk-metre-allow__item--all")).toBe(true);
    expect(rows()[2].textContent).toContain("清单里有单独一个 *：所有命令都直接跑。");
    expect(status().textContent).toBe("清单里有「全部命令」，所以都会直接跑，不再问你。");
    expect(addButton().textContent).toBe("加进清单");
  });

  it("warns differently about * when the list is not in effect, and resets on edit", async () => {
    start({ version: 1 });
    await vi.waitFor(() => expect(card()!.textContent).toContain("清单是空的。"));
    typeAndAdd("*");
    expect(status().textContent).toBe(
      "单独一个 * 只有换到「问我」并且按允许清单放行时才会放行全部；现在的档位下清单不起作用。确定的话再点一次「确认放行全部」。",
    );
    field().value = "go";
    field().dispatchEvent(new Event("input"));
    expect(addButton().textContent).toBe("加进清单");
    // Same as the injection: editing only resets the note and the button; the status line waits for the next paint.
    expect(active!.state.note).toBe("");
    expect(active!.state.confirmAll).toBe(false);
  });

  it("ignores a stale reload that completes after a successful add", async () => {
    const { gateway } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    gateway.gwRequest.mockImplementationOnce(async () => {
      await gate;
      return { file: clone(ASK_FILE), hash: "h1" };
    });
    const pending = active!.reload();
    typeAndAdd("node");
    await vi.waitFor(() => expect(rowTitles()).toContain("node"));
    resume();
    await pending;
    expect(rowTitles()).toEqual(["git", "/usr/local/bin/node", "node"]);
    expect(gateway.sets()).toHaveLength(1);
  });

  it("re-reads and retries when the base hash changed under it", async () => {
    const { gateway } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    gateway.setFailures.push(new Error("exec approvals changed since last load"));
    typeAndAdd("cargo");
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    expect(gateway.sets()).toHaveLength(2);
    expect(gateway.gets()).toHaveLength(3);
    expect(status().dataset.tone).toBe("");
  });

  it("gives up after other errors with a friendly message and logs the raw one", async () => {
    const { gateway, warn } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const raw = new Error("permission denied by policy");
    gateway.setFailures.push(raw);
    typeAndAdd("cargo");
    await vi.waitFor(() =>
      expect(status().textContent).toBe("没存上：网关没有完成这次保存，请稍后再试。"),
    );
    expect(gateway.sets()).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith("[pinkie-metre-allow]", raw);
    expect(field().value).toBe("cargo");
  });

  it("removes by id, and drops allowlist when it becomes empty", async () => {
    const { gateway } = start({
      agents: { metre: { security: "allowlist", allowlist: [{ id: "x", pattern: "go" }] } },
    });
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    rows()[0].querySelector("button")!.click();
    await vi.waitFor(() => expect(card()!.textContent).toContain("清单是空的。"));
    const written = gateway.sets()[0].params.file as ApprovalsFile;
    expect(written.agents?.metre).toEqual({ security: "allowlist" });
  });

  it("re-reads when the popover is shown again, not while it stays visible", async () => {
    const { gateway, tick } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(gateway.gets()).toHaveLength(1);
    tick();
    expect(gateway.gets()).toHaveLength(1);
    const root = document.querySelector<HTMLElement>("#laolao-user-settings")!;
    root.hidden = true;
    tick();
    root.hidden = false;
    tick();
    expect(gateway.gets()).toHaveLength(2);
  });

  it("hides on leaving Metre and reloads on coming back", async () => {
    const { gateway } = start();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    document.documentElement.setAttribute("data-laolao-mode", "study");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(card()!.hidden).toBe(true);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(card()!.hidden).toBe(false);
    expect(gateway.gets()).toHaveLength(2);
  });

  it("stops the shared poll and listeners on detach", () => {
    const { stop } = start();
    active!.detach();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("installMetreAllow", () => {
  it("stays inert when the legacy injection owns Pinkie.metreAllow", () => {
    setupDom();
    const legacy = { reload: vi.fn() };
    (window as unknown as Record<string, unknown>).Pinkie = { metreAllow: legacy };
    expect(installMetreAllow(window as never)).toBeNull();
    expect(card()).toBeNull();
    expect((window as unknown as { Pinkie: { metreAllow: unknown } }).Pinkie.metreAllow).toBe(
      legacy,
    );
  });

  it("publishes Pinkie.metreAllow.reload, uses the sidebar gateway and the shared poll", async () => {
    setupDom();
    const gateway = makeGateway(ASK_FILE);
    const stop = vi.fn();
    const poll = vi.fn(() => ({ stop }));
    const w = window as unknown as Record<string, unknown>;
    w.Pinkie = { domWatch: { poll } };
    w[SIDEBAR_KEY] = { gwRequest: gateway.gwRequest };
    const before = Object.keys(window).length;
    active = installMetreAllow(window as never);
    expect(active).not.toBeNull();
    expect(Object.keys(window).length).toBe(before);
    const ns = w.Pinkie as { metreAllow: { reload: () => Promise<void> } };
    expect(Object.keys(ns.metreAllow)).toEqual(["reload"]);
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 1500);
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(gateway.gwRequest).toHaveBeenCalledWith("exec.approvals.get", {}, 10000);
    await ns.metreAllow.reload();
    expect(gateway.gets()).toHaveLength(2);
    active!.detach();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("reports a missing gateway in Chinese", async () => {
    setupDom();
    active = installMetreAllow(window as never);
    await vi.waitFor(() => expect(status().textContent).toBe("读不到审批设置：还没连上网关"));
    expect(field().disabled).toBe(true);
  });

  it("returns null without a document", () => {
    expect(installMetreAllow({} as never)).toBeNull();
  });
});
