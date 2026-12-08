/* @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMetreEngineUpstream,
  type MetreEngineUpstreamBridge,
} from "./metre-engine-upstream-boot.ts";
import { modelLabel } from "./metre-engine-upstream.ts";

type FakeWin = Record<string, unknown> & { document: Document };

let bridges: MetreEngineUpstreamBridge[] = [];

function setup(): { win: FakeWin; doc: Document; menu: HTMLElement } {
  const doc = document.implementation.createHTMLDocument("t");
  const menu = doc.createElement("div");
  menu.className = "pk-eng-menu__body";
  doc.body.append(menu);
  return { win: { document: doc }, doc, menu };
}

function install(win: FakeWin): MetreEngineUpstreamBridge {
  const b = installMetreEngineUpstream(win as unknown as Window)!;
  bridges.push(b);
  return b;
}

function fire(menu: Element, detail: unknown): void {
  menu.dispatchEvent(new CustomEvent("pk-eng-upstream", { bubbles: true, detail }));
}

const rows = [
  { id: "codex", switchable: { to: "codex-pinkie" } },
  { id: "codex-pinkie", upstream: "pinkie", driver: "codex" },
  { id: "cursor", switchable: { why: "需要先在 Cursor 里填 API 密钥" } },
  { id: "claude", switchable: { to: "claude-pinkie" } },
  { id: "old" },
];
const byId = (id: string) => rows.find((r) => r.id === id)!;
const upstreamItems = (menu: Element) => menu.querySelectorAll(".pk-eng-menu__item--upstream");

afterEach(() => {
  for (const b of bridges) {
    b.dispose();
  }
  bridges = [];
});

describe("installMetreEngineUpstream", () => {
  it("publishes Pinkie.metreEngineUpstream {modelLabel, dispose}, frozen, keeping other keys", () => {
    const { win } = setup();
    win.Pinkie = { other: 1 };
    const b = install(win);
    const pinkie = win.Pinkie as Record<string, unknown>;
    expect(pinkie.metreEngineUpstream).toBe(b);
    expect(pinkie.other).toBe(1);
    expect(Object.keys(b).toSorted()).toEqual(["dispose", "modelLabel"]);
    expect(Object.isFrozen(b)).toBe(true);
    expect(b.modelLabel).toBe(modelLabel);
    expect(b.modelLabel("mm/aws-quick/claude-opus-4-6-20260514")).toBe("Claude Opus 4.6");
  });

  it("creates the Pinkie namespace when missing and adds no other global", () => {
    const { win } = setup();
    install(win);
    expect(Object.keys(win).toSorted()).toEqual(["Pinkie", "document"]);
  });

  it("is inert when Pinkie.metreEngineUpstream is already there", () => {
    const { win, menu } = setup();
    const legacy = Object.freeze({ modelLabel: () => "x" });
    win.Pinkie = { metreEngineUpstream: legacy };
    expect(installMetreEngineUpstream(win as unknown as Window)).toBeNull();
    expect((win.Pinkie as Record<string, unknown>).metreEngineUpstream).toBe(legacy);
    fire(menu, { row: byId("codex"), rows, go: vi.fn() });
    expect(upstreamItems(menu)).toHaveLength(0);
  });

  it("switchable row: appends 改用本机网关 that opens the target's model list", () => {
    const { win, menu } = setup();
    install(win);
    const go = vi.fn();
    fire(menu, { row: byId("codex"), rows, go });
    const [item] = upstreamItems(menu);
    expect(item.tagName).toBe("BUTTON");
    expect(item.getAttribute("type")).toBe("button");
    expect(item.getAttribute("role")).toBe("menuitem");
    expect(item.querySelector(".pk-eng-menu__name")?.textContent).toBe("改用本机网关");
    expect(item.querySelector(".pk-eng-menu__note")).toBeNull();
    (item as HTMLButtonElement).click();
    expect(go).toHaveBeenCalledWith("codex-pinkie");
  });

  it("switchable row whose target is missing still goes there, with a not-ready note", () => {
    const { win, menu } = setup();
    install(win);
    const go = vi.fn();
    fire(menu, { row: byId("claude"), rows, go });
    const [item] = upstreamItems(menu);
    expect(item.querySelector(".pk-eng-menu__note")?.textContent).toBe("本机网关那一行还没准备好");
    (item as HTMLButtonElement).click();
    expect(go).toHaveBeenCalledWith("claude-pinkie");
  });

  it("gateway row: appends 改回我自己的账号 that opens the driver's row", () => {
    const { win, menu } = setup();
    install(win);
    const go = vi.fn();
    fire(menu, { row: byId("codex-pinkie"), rows, go });
    const [item] = upstreamItems(menu);
    expect(item.querySelector(".pk-eng-menu__name")?.textContent).toBe("改回我自己的账号");
    (item as HTMLButtonElement).click();
    expect(go).toHaveBeenCalledWith("codex");
    fire(menu, { row: { id: "x", upstream: "pinkie", driver: "gone" }, rows, go });
    expect(upstreamItems(menu)).toHaveLength(1);
  });

  it("unswitchable row with a reason: a dimmed aria-disabled row, 密钥 kept on one line, escaped", () => {
    const { win, menu } = setup();
    install(win);
    const go = vi.fn();
    fire(menu, { row: byId("cursor"), rows, go });
    const [item] = upstreamItems(menu) as NodeListOf<HTMLButtonElement>;
    expect(item.classList.contains("pk-eng-menu__item--dim")).toBe(true);
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.tabIndex).toBe(-1);
    const note = item.querySelector(".pk-eng-menu__note")!;
    expect(note.textContent).toBe("用不了：需要先在 Cursor 里填 API 密钥");
    expect(note.querySelector("span")?.textContent).toBe("API 密钥");
    expect(note.querySelector("span")?.getAttribute("style")).toBe("white-space:nowrap");
    item.click();
    expect(go).not.toHaveBeenCalled();

    fire(menu, { row: { id: "y", switchable: { why: "<b>坏</b>" } }, rows, go });
    const last = upstreamItems(menu)[1];
    expect(last.querySelector("b")).toBeNull();
    expect(last.querySelector(".pk-eng-menu__note")?.textContent).toBe("用不了：<b>坏</b>");
  });

  it("draws nothing for an old catalog row or a malformed event", () => {
    const { win, doc, menu } = setup();
    install(win);
    fire(menu, { row: byId("old"), rows, go: vi.fn() });
    fire(menu, { row: byId("codex"), rows });
    fire(menu, null);
    doc.dispatchEvent(
      new CustomEvent("pk-eng-upstream", { detail: { row: byId("codex"), rows, go: vi.fn() } }),
    );
    expect(upstreamItems(menu)).toHaveLength(0);
  });

  it("yields once the legacy injection overwrote Pinkie.metreEngineUpstream: one row only", () => {
    const { win, menu } = setup();
    install(win);
    // What the injection does at load: plain assignment, then its own listener.
    (win.Pinkie as Record<string, unknown>).metreEngineUpstream = Object.freeze({
      modelLabel: () => "",
    });
    fire(menu, { row: byId("codex"), rows, go: vi.fn() });
    expect(upstreamItems(menu)).toHaveLength(0);
  });

  it("dispose removes the listener and the bridge", () => {
    const { win, menu } = setup();
    const b = installMetreEngineUpstream(win as unknown as Window)!;
    b.dispose();
    expect("metreEngineUpstream" in (win.Pinkie as object)).toBe(false);
    fire(menu, { row: byId("codex"), rows, go: vi.fn() });
    expect(upstreamItems(menu)).toHaveLength(0);
  });
});
