import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { compactMock } = vi.hoisted(() => ({ compactMock: vi.fn() }));

vi.mock("../agents/embedded-agent-runner/compact.runtime.js", () => ({
  compactEmbeddedAgentSessionDirect: compactMock,
}));

type MemoryStateModule = typeof import("../plugins/memory-state.js");
let clearMemoryPluginState: MemoryStateModule["clearMemoryPluginState"];
let registerMemoryPromptSection: MemoryStateModule["registerMemoryPromptSection"];
type DelegateModule = typeof import("./delegate.js");
let delegateCompactionToRuntime: DelegateModule["delegateCompactionToRuntime"];
let buildMemorySystemPromptAddition: DelegateModule["buildMemorySystemPromptAddition"];

async function loadFreshDelegate() {
  vi.resetModules();
  ({ delegateCompactionToRuntime, buildMemorySystemPromptAddition } =
    await import("./delegate.js"));
  ({ clearMemoryPluginState, registerMemoryPromptSection } =
    await import("../plugins/memory-state.js"));
}

describe("delegateCompactionToRuntime", () => {
  beforeEach(async () => {
    await loadFreshDelegate();
    compactMock.mockReset();
    compactMock.mockResolvedValue({ ok: true, compacted: false, reason: "noop" });
  });

  it("forwards public params and falls back to process.cwd() for workspaceDir", async () => {
    await delegateCompactionToRuntime({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
      tokenBudget: 1000,
      force: true,
      customInstructions: "keep it short",
    });
    expect(compactMock.mock.calls[0]?.[0]).toMatchObject({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
      tokenBudget: 1000,
      force: true,
      customInstructions: "keep it short",
      workspaceDir: process.cwd(),
    });
  });

  it("uses runtimeContext.workspaceDir when it is a string", async () => {
    await delegateCompactionToRuntime({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
      runtimeContext: { workspaceDir: "/work/dir" } as never,
    });
    expect(compactMock.mock.calls[0]?.[0]).toMatchObject({ workspaceDir: "/work/dir" });
  });

  it("prefers params.currentTokenCount over runtimeContext", async () => {
    await delegateCompactionToRuntime({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
      currentTokenCount: 42,
      runtimeContext: { currentTokenCount: 99 } as never,
    });
    expect(compactMock.mock.calls[0]?.[0]).toMatchObject({ currentTokenCount: 42 });
  });

  it("floors a positive finite runtimeContext token count", async () => {
    await delegateCompactionToRuntime({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
      runtimeContext: { currentTokenCount: 12.9 } as never,
    });
    expect(compactMock.mock.calls[0]?.[0]).toMatchObject({ currentTokenCount: 12 });
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY, "7"])(
    "does not normalize invalid runtimeContext token count %s (passed through as-is)",
    async (bad) => {
      await delegateCompactionToRuntime({
        sessionId: "s1",
        sessionFile: "/tmp/s1.jsonl",
        runtimeContext: { currentTokenCount: bad } as never,
      });
      const forwarded = compactMock.mock.calls[0]?.[0] as { currentTokenCount?: unknown };
      // The spread of runtimeContext carries the raw value; delegate never rewrites it.
      expect(Object.is(forwarded.currentTokenCount, bad)).toBe(true);
    },
  );

  it("maps the runtime result and builds a sessionTarget from the input session", async () => {
    compactMock.mockResolvedValue({
      ok: true,
      compacted: true,
      result: {
        summary: "sum",
        firstKeptEntryId: "e1",
        tokensBefore: 100,
        tokensAfter: 40,
      },
    });
    const result = await delegateCompactionToRuntime({
      sessionId: "s1",
      sessionKey: "key1",
      sessionFile: "/tmp/s1.jsonl",
      runtimeContext: { agentId: "agent-a" } as never,
    });
    expect(result.compacted).toBe(true);
    expect(result.result).toMatchObject({
      summary: "sum",
      firstKeptEntryId: "e1",
      tokensBefore: 100,
      tokensAfter: 40,
      sessionTarget: {
        kind: "file",
        agentId: "agent-a",
        sessionId: "s1",
        sessionKey: "key1",
        sessionFile: "/tmp/s1.jsonl",
      },
    });
  });

  it("uses the rotated session reported by the runtime and omits absent agent/key", async () => {
    compactMock.mockResolvedValue({
      ok: true,
      compacted: true,
      result: {
        summary: "s",
        firstKeptEntryId: "e",
        tokensBefore: 1,
        tokensAfter: 1,
        sessionId: "s2",
        sessionFile: "/tmp/s2.jsonl",
      },
    });
    const result = await delegateCompactionToRuntime({
      sessionId: "s1",
      sessionFile: "/tmp/s1.jsonl",
    });
    expect(result.result?.sessionTarget).toEqual({
      kind: "file",
      sessionId: "s2",
      sessionFile: "/tmp/s2.jsonl",
    });
  });
});

describe("buildMemorySystemPromptAddition", () => {
  beforeEach(async () => {
    await loadFreshDelegate();
    clearMemoryPluginState();
  });
  afterEach(() => clearMemoryPluginState());

  it("returns undefined when no memory prompt section is registered", () => {
    expect(buildMemorySystemPromptAddition({ availableTools: new Set() })).toBeUndefined();
  });

  it("returns the normalized section and passes tools/citations to the builder", () => {
    const builder = vi.fn(() => ["## Memory", "Use memory_search."]);
    registerMemoryPromptSection(builder);
    const tools = new Set(["memory_search"]);
    const out = buildMemorySystemPromptAddition({ availableTools: tools, citationsMode: "on" });
    expect(builder).toHaveBeenCalledWith({ availableTools: tools, citationsMode: "on" });
    expect(out).toContain("## Memory");
    expect(out).toContain("Use memory_search.");
  });

  it("returns undefined when the section normalizes to empty", () => {
    registerMemoryPromptSection(() => ["", "  "]);
    expect(buildMemorySystemPromptAddition({ availableTools: new Set() })).toBeUndefined();
  });
});
