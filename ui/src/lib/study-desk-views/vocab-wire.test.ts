import { afterEach, describe, expect, it, vi } from "vitest";
import { extractDeskRefsFromText } from "../study-desk/desk-chat.ts";
import type { StudyDeskViewSpec } from "../study-desk/index.ts";
import { buildVocabViewContext, registerVocabView, type VocabWireHost } from "./vocab-wire.ts";

const tick = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms);
  });

function makeHost() {
  const views = new Map<string, StudyDeskViewSpec>();
  const askBiqi = vi.fn(async (_text: string) => {});
  const notice = vi.fn();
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
    notice,
    pages: () => [{ id: "p1", view: "vocab", focused: true, state }],
  } as unknown as VocabWireHost;
  return { host, views, askBiqi, notice, state };
}

const handles: Array<{ unmount: () => void }> = [];

describe("N15 vocab wiring", () => {
  afterEach(() => {
    for (const handle of handles.splice(0)) {
      handle.unmount();
    }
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

  it("adapts ctx: drill routing, askRef, reveal, focus", async () => {
    const { host, askBiqi, state } = makeHost();
    const go = vi.fn();
    const reveal = vi.fn();
    const origin = { messageId: "m1", quote: "ambulance 是救护车" };
    const request = vi.fn(async () => ({ cards: [{ origin }] }));
    const vctx = buildVocabViewContext(
      host,
      { request, sessionKey: "s", go, pane: { state }, local: () => ({}) } as never,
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
    // Legacy laolao-study-desk.js text, with the marker desk-chat turns into a ref card.
    const sent = askBiqi.mock.calls.at(-1)?.[0];
    expect(sent).toBe("请帮我讲清楚「ambulance」，先引导我回忆。\n\n[[DESK_REF_V1 word:w1]]");
    expect(extractDeskRefsFromText(sent)).toEqual(["word:w1"]);
    vctx.desk.revealRef?.("word:w1");
    await vi.waitFor(() => expect(reveal).toHaveBeenCalledWith(origin));
    expect(request).toHaveBeenCalledWith("pinkie.learning.ref.resolve", { refs: ["word:w1"] });
    expect(vctx.desk.isFocused?.()).toBe(true);
  });

  it("reveal without a handler resolves the ref and notices the quote (never a no-op)", async () => {
    const { host, notice, state } = makeHost();
    const request = vi
      .fn()
      .mockResolvedValueOnce({ cards: [{ origin: { quote: "救护车来了" } }] })
      .mockResolvedValueOnce({ cards: [] })
      .mockRejectedValueOnce(new Error("网关未连接"));
    const vctx = buildVocabViewContext(host, {
      request,
      sessionKey: "s",
      go: vi.fn(),
      pane: { state },
      local: () => ({}),
    } as never);
    vctx.desk.revealRef?.("word:w1");
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith("出处是这句话：「救护车来了」"));
    vctx.desk.revealRef?.("word:w2");
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith("这一条没有记下出处"));
    vctx.desk.revealRef?.("word:w3");
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith("网关未连接"));
    expect(request).toHaveBeenCalledWith("pinkie.learning.ref.resolve", { refs: ["word:w1"] });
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
    handles.push(handle);
    await tick(20);
    expect(root.querySelector(".v-word")?.textContent).toBe("ambulance");
  });
});
