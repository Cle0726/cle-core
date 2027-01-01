/* @vitest-environment jsdom */

// K6 metre-outputs boot: wiring + publishing contract replacing laolao-metre-outputs.js (+ .css).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMetreOutputs,
  OUTPUTS_PAGE,
  type MetreOutputsHandle,
  type StatusItemFactory,
} from "./metre-outputs-boot.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(path.resolve(here, rel), "utf8");
// Built from pieces so this file itself never carries the banned tokens.
const IMPORTANT = ["!", "important"].join("");
const HOST_CONTEXT = [":host", "-context("].join("");

const SESSION = "agent:metre:dashboard:current";
const WORKBENCH_KEY = "__pinkieWorkbench";

let handle: MetreOutputsHandle | null = null;

function makeTarget(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    document,
    location: window.location,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    ...extra,
  };
}

function install(target: Record<string, unknown>): MetreOutputsHandle | null {
  handle = installMetreOutputs(target as never);
  return handle;
}

const writeCall = (id: string, name: string, file: string) => ({
  type: "toolCall",
  id,
  name,
  arguments: { path: file },
});

const HISTORY = [
  { role: "user", content: [{ type: "text", text: "写 a.ts" }] },
  {
    role: "assistant",
    content: [
      writeCall("w1", "write", "/proj/src/a.ts"),
      writeCall("w2", "edit", "/proj/src/a.ts"),
      writeCall("w3", "write", "/proj/tmp/failed.txt"),
      { type: "toolCall", id: "r1", name: "read", arguments: { path: "/proj/README.md" } },
    ],
  },
  { role: "toolResult", toolCallId: "w3", isError: true, content: "denied" },
  { role: "user", content: [{ type: "text", text: "再写 b.md" }] },
  { role: "assistant", content: [writeCall("w4", "write", "/proj/docs/b.md")] },
];

const ARTIFACTS = [
  { id: "art-1", path: "/proj/src/a.ts" },
  { id: "art-2", path: "/proj/out/chart.png" },
];

function mountPane(history: unknown[] = HISTORY): void {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state?: unknown;
  };
  pane.setAttribute("active", "");
  pane.state = { sessionKey: SESSION, chatMessages: history };
  document.body.append(pane);
}

function makeBench() {
  const box = document.createElement("div");
  box.className = "bench-page";
  let paint: ((box: HTMLElement) => void) | null = null;
  const bench = {
    state: { visible: true, active: "" },
    extraStatus: new Map<string, StatusItemFactory>(),
    renderStatus: vi.fn(),
    refreshPage: vi.fn((id: string) => {
      if (id === OUTPUTS_PAGE && paint) {
        box.replaceChildren();
        paint(box);
      }
    }),
    openPage: vi.fn(
      async (id: string, _title: string, _icon: string, render: (box: HTMLElement) => void) => {
        bench.state.active = `page:${id}`;
        paint = render;
        box.replaceChildren();
        render(box);
        document.body.append(box);
      },
    ),
    rpc: vi.fn(async () => ({ ok: true, items: ARTIFACTS })),
    rel: (p: string) => (p.startsWith("/proj/") ? p.slice("/proj/".length) : p),
    diff: vi.fn(async () => {}),
    open: vi.fn(async () => {}),
  };
  return { bench, box };
}

const flush = async () => {
  for (let i = 0; i < 3; i++) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

const statusOf = (bench: ReturnType<typeof makeBench>["bench"]) =>
  bench.extraStatus.get(OUTPUTS_PAGE)?.() as HTMLButtonElement | null | undefined;

beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.body.innerHTML = "";
});

afterEach(() => {
  handle?.dispose();
  handle = null;
  document.documentElement.removeAttribute("data-laolao-mode");
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("metre-outputs styles and source", () => {
  it("keeps metre-outputs.css out of styles.css (auto-imported from styles/boot by boot/registry.ts)", () => {
    expect(read("../../styles.css")).not.toContain("metre-outputs.css");
    expect(
      existsSync(path.join(import.meta.dirname, "../../styles/boot/743-metre-outputs.css")),
    ).toBe(true);
  });

  it("metre-outputs.css is Metre-scoped with no forced priority or host-context hooks", () => {
    const css = read("../../styles/boot/743-metre-outputs.css");
    expect(css).not.toContain(IMPORTANT);
    expect(css).not.toContain(HOST_CONTEXT);
    expect(css).toContain('html[data-laolao-mode="metre"] .pk-mout__row');
    expect(css).toContain(".pk-mout__status");
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{/g);
    let count = 0;
    for (const [, group] of selectors) {
      if (group.trim().startsWith("@")) {
        continue;
      }
      for (const selector of group.split(/,(?![^(]*\))/)) {
        expect(selector.trim()).toMatch(/^html\[data-laolao-mode="metre"\]\s/);
        expect(selector).toContain(".pk-mout");
        count++;
      }
    }
    expect(count).toBeGreaterThanOrEqual(15);
  });

  it("the boot uses no observers or timers", () => {
    const src = read("./metre-outputs-boot.ts");
    expect(src).not.toMatch(/new\s+MutationObserver|setInterval|setTimeout/);
  });
});

describe("installMetreOutputs", () => {
  it("yields to a legacy owner of Pinkie.metreOutputs", () => {
    const legacy = Object.freeze({ legacy: true });
    const { bench } = makeBench();
    const target = makeTarget({ Pinkie: { metreOutputs: legacy }, [WORKBENCH_KEY]: bench });
    expect(install(target)).toBeNull();
    expect((target.Pinkie as { metreOutputs: unknown }).metreOutputs).toBe(legacy);
    expect(bench.extraStatus.size).toBe(0);
  });

  it("publishes a frozen, non-writable API and keeps other Pinkie keys", () => {
    const other = {};
    const target = makeTarget({ Pinkie: { other } });
    const h = install(target);
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(pinkie.other).toBe(other);
    expect(pinkie.metreOutputs).toBe(h?.api);
    expect(Object.isFrozen(h?.api)).toBe(true);
    expect(Object.keys(h!.api).toSorted()).toEqual([
      "open",
      "openRow",
      "render",
      "rowsNow",
      "sessionOutputs",
      "state",
    ]);
    expect(Object.getOwnPropertyDescriptor(pinkie, "metreOutputs")?.writable).toBe(false);
  });

  it("registers a 「文件 N」 status item that opens the outputs page with deduped rows", async () => {
    mountPane();
    const { bench, box } = makeBench();
    const viewer = vi.fn();
    install(makeTarget({ [WORKBENCH_KEY]: bench, PinkieArtifacts: { openViewer: viewer } }));

    expect(bench.extraStatus.has(OUTPUTS_PAGE)).toBe(true);
    expect(bench.renderStatus).toHaveBeenCalled();
    const button = statusOf(bench);
    // a.ts (write + edit, deduped) and b.md; the failed write and the read don't count.
    expect(button?.textContent).toBe("文件 2");
    expect(button?.querySelector(".codicon-files")).not.toBeNull();

    button?.click();
    await flush();
    expect(bench.openPage).toHaveBeenCalledWith(
      "outputs",
      "本会话文件",
      "files",
      expect.any(Function),
    );
    expect(bench.rpc).toHaveBeenCalledWith(
      "pinkie.artifacts.list",
      { sessionKey: SESSION, mode: "all", limit: 200 },
      15000,
    );

    const rows = [...box.querySelectorAll<HTMLLIElement>(".pk-mout__row")];
    expect(rows.map((row) => row.dataset.path)).toEqual([
      "/proj/docs/b.md",
      "/proj/src/a.ts",
      "/proj/out/chart.png",
    ]);
    expect(rows.map((row) => row.querySelector(".pk-mout__when")?.textContent)).toEqual([
      "第 2 轮",
      "第 1 轮 · 改了 2 次",
      "作品库",
    ]);
    expect(rows[1].querySelector(".pk-mout__dir")?.textContent).toBe("src");
    expect(box.querySelector(".pk-mout__meta")?.textContent).toBe("3 个文件");
    expect(statusOf(bench)?.textContent).toBe("文件 3");

    rows[2].querySelector<HTMLButtonElement>(".pk-mout__name")?.click();
    rows[1].querySelector<HTMLButtonElement>(".pk-mout__name")?.click();
    await flush();
    expect(viewer).toHaveBeenCalledWith("art-2");
    expect(bench.diff).toHaveBeenCalledWith("src/a.ts");
  });

  it("shows the library error but still lists the chat's files", async () => {
    mountPane();
    const { bench, box } = makeBench();
    bench.rpc.mockResolvedValueOnce({ ok: false, error: "boom" } as never);
    const h = install(makeTarget({ [WORKBENCH_KEY]: bench }));
    await expect(h?.api.open()).resolves.toBe(true);
    expect(box.querySelector(".pk-mout__msg--error")?.textContent).toContain("boom");
    expect(box.querySelectorAll(".pk-mout__row")).toHaveLength(2);
  });

  it("registers once, and moves behind 「PR」 when that item appears later", () => {
    const { bench } = makeBench();
    const h = install(makeTarget({ [WORKBENCH_KEY]: bench }));
    h?.attach();
    h?.attach();
    expect([...bench.extraStatus.keys()]).toEqual([OUTPUTS_PAGE]);
    bench.extraStatus.set("pr", () => null);
    h?.attach();
    expect([...bench.extraStatus.keys()]).toEqual(["pr", OUTPUTS_PAGE]);
  });

  it("discards late failures and clears an open outputs page outside Metre", async () => {
    mountPane();
    const { bench, box } = makeBench();
    const h = install(makeTarget({ [WORKBENCH_KEY]: bench }))!;
    await h.api.open();
    const delayed = Promise.withResolvers<never>();
    bench.rpc.mockImplementationOnce(() => delayed.promise);
    const old = h.load();
    await h.load();
    delayed.reject(new Error("stale"));
    await old;
    expect(h.api.state.error).toBe("");
    expect(box.querySelectorAll(".pk-mout__row")).toHaveLength(3);
    document.documentElement.setAttribute("data-laolao-mode", "project");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(box.textContent).toBe("");
    expect(h.api.state.art).toBeNull();
  });

  it("repaints when leaving or entering Metre, not on unrelated mode tours", () => {
    const { bench } = makeBench();
    install(makeTarget({ [WORKBENCH_KEY]: bench }));
    const switchMode = (mode: string) => {
      document.documentElement.setAttribute("data-laolao-mode", mode);
      window.dispatchEvent(new Event("laolao:modechange"));
    };
    bench.renderStatus.mockClear();
    switchMode("project");
    expect(bench.renderStatus).toHaveBeenCalledOnce();
    bench.renderStatus.mockClear();
    for (const mode of ["thinking", "chat", "project"]) {
      switchMode(mode);
      window.dispatchEvent(new Event("pinkie:session-selected"));
    }
    expect(bench.renderStatus).not.toHaveBeenCalled();
    switchMode("metre");
    expect(bench.renderStatus).toHaveBeenCalledOnce();
  });

  it("is Metre-only: no status item and no page outside Metre", async () => {
    mountPane();
    const { bench } = makeBench();
    const h = install(makeTarget({ [WORKBENCH_KEY]: bench }));
    document.documentElement.setAttribute("data-laolao-mode", "project");
    expect(statusOf(bench)).toBeNull();
    await expect(h?.api.open()).resolves.toBe(false);
    expect(bench.openPage).not.toHaveBeenCalled();
    await h?.load();
    expect(bench.rpc).not.toHaveBeenCalled();
  });

  it("attaches late on laolao:splash-cleared when the workbench arrives after boot", () => {
    const target = makeTarget();
    install(target);
    const { bench } = makeBench();
    target[WORKBENCH_KEY] = bench;
    window.dispatchEvent(new Event("laolao:splash-cleared"));
    expect(bench.extraStatus.has(OUTPUTS_PAGE)).toBe(true);
  });

  it("attaches on DOMContentLoaded when a module script runs in the interactive state", () => {
    mountPane();
    Object.defineProperty(document, "readyState", { value: "interactive", configurable: true });
    try {
      const target = makeTarget();
      install(target);
      const { bench } = makeBench();
      target[WORKBENCH_KEY] = bench;
      expect(bench.extraStatus.has(OUTPUTS_PAGE)).toBe(false);
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(bench.extraStatus.has(OUTPUTS_PAGE)).toBe(true);
      expect(statusOf(bench)?.textContent).toBe("文件 2");
      expect(bench.renderStatus).toHaveBeenCalled();
    } finally {
      delete (document as unknown as { readyState?: unknown }).readyState;
    }
  });

  it("waits for DOMContentLoaded unless the document is already complete", () => {
    const add = vi.spyOn(document, "addEventListener");
    Object.defineProperty(document, "readyState", { value: "complete", configurable: true });
    try {
      install(makeTarget());
      expect(add).not.toHaveBeenCalledWith(
        "DOMContentLoaded",
        expect.anything(),
        expect.anything(),
      );
      handle?.dispose();

      Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
      const target = makeTarget();
      install(target);
      expect(add).toHaveBeenCalledWith("DOMContentLoaded", expect.any(Function), { once: true });
      const { bench } = makeBench();
      target[WORKBENCH_KEY] = bench;
      document.dispatchEvent(new Event("DOMContentLoaded"));
      expect(bench.extraStatus.has(OUTPUTS_PAGE)).toBe(true);
    } finally {
      delete (document as unknown as { readyState?: unknown }).readyState;
    }
  });

  it("repaints on this session's turn end only", () => {
    mountPane();
    const { bench } = makeBench();
    install(makeTarget({ [WORKBENCH_KEY]: bench }));
    bench.renderStatus.mockClear();
    const fire = (payload: Record<string, unknown>) =>
      window.dispatchEvent(
        new CustomEvent("pinkie:gateway-event", { detail: { event: "chat", payload } }),
      );
    fire({ sessionKey: "agent:metre:dashboard:child", state: "final" });
    fire({ sessionKey: SESSION, state: "delta" });
    expect(bench.renderStatus).not.toHaveBeenCalled();
    fire({ sessionKey: SESSION, state: "final" });
    expect(bench.renderStatus).toHaveBeenCalledTimes(1);
  });

  it("dispose() unregisters, unpublishes and stops listening", () => {
    mountPane();
    const { bench } = makeBench();
    const target = makeTarget({ [WORKBENCH_KEY]: bench });
    const h = install(target);
    h?.dispose();
    h?.dispose();
    expect(bench.extraStatus.has(OUTPUTS_PAGE)).toBe(false);
    expect((target.Pinkie as Record<string, unknown>).metreOutputs).toBeUndefined();
    bench.renderStatus.mockClear();
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { event: "chat", payload: { sessionKey: SESSION, state: "final" } },
      }),
    );
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(bench.renderStatus).not.toHaveBeenCalled();
    expect(bench.extraStatus.size).toBe(0);
  });
});
