import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudyDeskViewSpec } from "../study-desk/index.ts";
import { buildVocabViewContext, registerVocabView, type VocabWireHost } from "./vocab-wire.ts";

const tick = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms);
  });

function makeHost() {
  const views = new Map<string, StudyDeskViewSpec>();
  const askBiqi = vi.fn(async () => {});
  const state = {};
  const host = {
    registerView: vi.fn((id: string, spec: StudyDeskViewSpec) => {
      views.set(id, spec);
      return () => views.delete(id);
    }),
    askBiqi,
    icon: vi.fn(),
    sticker: vi.fn(),
    go: vi.fn(),
    pages: () => [{ id: "p1", view: "vocab", focused: true, state }],
  } as unknown as VocabWireHost;
  return { host, views, askBiqi, state };
}

describe("N15 vocab wiring", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("registers the vocab view and unregisters cleanly without window globals", () => {
    const before = Object.keys(window).filter((k) => k.startsWith("__"));
    const { host, views } = makeHost();
    const dispose = registerVocabView(host);
    expect(views.get("vocab")?.title).toBe("生词本");
    dispose();
    expect(views.has("vocab")).toBe(false);
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(before);
  });

  it("adapts ctx: drill routing, askRef, reveal, focus", () => {
    const { host, askBiqi, state } = makeHost();
    const go = vi.fn();
    const reveal = vi.fn();
    const vctx = buildVocabViewContext(
      host,
      { request: vi.fn(), sessionKey: "s", go, pane: { state }, local: () => ({}) } as never,
      { onRevealOrigin: reveal },
    );
    vctx.startDrill?.({ source: "vocab", scope: { kind: "due" }, size: 10, returnTo: "vocab" });
    expect(go).toHaveBeenCalledWith("drill", {
      source: "vocab",
      scope: { kind: "due" },
      size: 10,
      returnTo: "vocab",
    });
    vctx.desk.askRef?.("word:w1", "ambulance");
    expect(askBiqi).toHaveBeenCalledWith(expect.stringContaining("ambulance"));
    vctx.desk.revealRef?.("word:w1");
    expect(reveal).toHaveBeenCalledWith("word:w1");
    expect(vctx.desk.isFocused?.()).toBe(true);
  });

  it("mounts through the registered spec and renders a word", async () => {
    const { host, views, state } = makeHost();
    registerVocabView(host);
    const root = document.createElement("div");
    document.body.append(root);
    const request = vi.fn(async (method: string) =>
      method === "pinkie.learning.vocab.list"
        ? {
            words: [{ id: "w1", word: "ambulance", status: "ready", meaning: "救护车" }],
            counts: { total: 1, due: 1, resting: 0, pending: 0, failed: 0 },
            exams: [],
            settings: { exams: [], primary: "" },
          }
        : {},
    );
    const handle = views.get("vocab")!.mount(root, {
      request,
      sessionKey: "s",
      go: vi.fn(),
      pane: { state },
      local: () => state,
    } as never) as { unmount: () => void };
    await tick(20);
    expect(root.querySelector(".v-word")?.textContent).toBe("ambulance");
    handle.unmount();
  });
});
