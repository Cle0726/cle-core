// Control UI tests cover effective-tools request loading.
import { describe, expect, it, vi } from "vitest";
import {
  buildToolsEffectiveRequestKey,
  loadToolsEffective,
  refreshVisibleToolsEffectiveForCurrentSession,
  resetToolsEffectiveState,
} from "./tools-effective.ts";

function makeState(overrides: Record<string, unknown> = {}) {
  return {
    chatModelCatalog: [],
    client: { request: vi.fn().mockResolvedValue({ tools: [] }) },
    connected: true,
    sessions: { state: { modelOverrides: {} } },
    sessionsResult: null,
    toolsEffectiveError: null,
    toolsEffectiveLoading: false,
    toolsEffectiveLoadingKey: null,
    toolsEffectiveResult: null,
    toolsEffectiveResultKey: null,
    ...overrides,
  } as never as Record<string, any>;
}

describe("buildToolsEffectiveRequestKey", () => {
  it("uses the default marker without model info", () => {
    expect(
      buildToolsEffectiveRequestKey(makeState() as never, { agentId: " a ", sessionKey: " s " }),
    ).toBe("a:s:model=(default)");
  });

  it("uses the server default model when the override is null", () => {
    const state = makeState({
      sessions: { state: { modelOverrides: { s: null } } },
      sessionsResult: { defaults: { model: "gpt-x", modelProvider: "p" }, sessions: [] },
    });
    const key = buildToolsEffectiveRequestKey(state as never, { agentId: "a", sessionKey: "s" });
    expect(key.startsWith("a:s:model=")).toBe(true);
    expect(key).toContain("gpt-x");
  });

  it("uses a cached override value", () => {
    const state = makeState({
      sessions: { state: { modelOverrides: { s: "p/m1" } } },
    });
    const key = buildToolsEffectiveRequestKey(state as never, { agentId: "a", sessionKey: "s" });
    expect(key).toContain("m1");
  });
});

describe("loadToolsEffective", () => {
  it("skips when disconnected or params are blank", async () => {
    const state = makeState({ connected: false });
    await loadToolsEffective(state as never, { agentId: "a", sessionKey: "s" });
    expect(state.client.request).not.toHaveBeenCalled();
    const ok = makeState();
    await loadToolsEffective(ok as never, { agentId: " ", sessionKey: "s" });
    await loadToolsEffective(ok as never, { agentId: "a", sessionKey: "" });
    expect(ok.client.request).not.toHaveBeenCalled();
  });

  it("stores the result and clears loading state", async () => {
    const state = makeState();
    await loadToolsEffective(state as never, { agentId: " a ", sessionKey: " s " });
    expect(state.client.request).toHaveBeenCalledWith("tools.effective", {
      agentId: "a",
      sessionKey: "s",
    });
    expect(state.toolsEffectiveResult).toEqual({ tools: [] });
    expect(state.toolsEffectiveResultKey).toBe("a:s:model=(default)");
    expect(state.toolsEffectiveLoading).toBe(false);
    expect(state.toolsEffectiveLoadingKey).toBeNull();
  });

  it("skips a duplicate in-flight request for the same key", async () => {
    const state = makeState({
      toolsEffectiveLoading: true,
      toolsEffectiveLoadingKey: "a:s:model=(default)",
    });
    await loadToolsEffective(state as never, { agentId: "a", sessionKey: "s" });
    expect(state.client.request).not.toHaveBeenCalled();
  });

  it("records errors, honoring onError", async () => {
    const state = makeState();
    state.client.request.mockRejectedValue(new Error("boom"));
    await loadToolsEffective(
      state as never,
      { agentId: "a", sessionKey: "s" },
      { onError: (e) => `custom:${(e as Error).message}` },
    );
    expect(state.toolsEffectiveError).toBe("custom:boom");
    expect(state.toolsEffectiveLoading).toBe(false);
  });

  it("drops ignored responses", async () => {
    const state = makeState();
    await loadToolsEffective(
      state as never,
      { agentId: "a", sessionKey: "s" },
      { ignoreResponse: () => true },
    );
    expect(state.toolsEffectiveResult).toBeNull();
    expect(state.toolsEffectiveResultKey).toBeNull();
  });
});

describe("resetToolsEffectiveState", () => {
  it("clears all fields", () => {
    const state = makeState({
      toolsEffectiveResult: { tools: [1] },
      toolsEffectiveResultKey: "k",
      toolsEffectiveError: "e",
      toolsEffectiveLoading: true,
      toolsEffectiveLoadingKey: "k",
    });
    resetToolsEffectiveState(state as never);
    expect(state.toolsEffectiveResult).toBeNull();
    expect(state.toolsEffectiveResultKey).toBeNull();
    expect(state.toolsEffectiveError).toBeNull();
    expect(state.toolsEffectiveLoading).toBe(false);
    expect(state.toolsEffectiveLoadingKey).toBeNull();
  });
});

describe("refreshVisibleToolsEffectiveForCurrentSession", () => {
  it("returns undefined unless the tools panel shows the session's agent", () => {
    const base = makeState({ sessionKey: "agent:a1:main", agentsPanel: "tools" });
    expect(
      refreshVisibleToolsEffectiveForCurrentSession({ ...base, sessionKey: " " } as never),
    ).toBeUndefined();
    expect(
      refreshVisibleToolsEffectiveForCurrentSession({
        ...base,
        agentsPanel: "files",
        agentsSelectedId: "a1",
      } as never),
    ).toBeUndefined();
    expect(
      refreshVisibleToolsEffectiveForCurrentSession({ ...base, agentsSelectedId: null } as never),
    ).toBeUndefined();
    expect(
      refreshVisibleToolsEffectiveForCurrentSession({
        ...base,
        agentsSelectedId: "other",
      } as never),
    ).toBeUndefined();
  });

  it("loads when the selected agent matches the session agent", async () => {
    const state = makeState({
      sessionKey: "agent:a1:main",
      agentsPanel: "tools",
      agentsSelectedId: "a1",
    });
    await refreshVisibleToolsEffectiveForCurrentSession(state as never);
    expect(state.client.request).toHaveBeenCalledWith("tools.effective", {
      agentId: "a1",
      sessionKey: "agent:a1:main",
    });
  });
});
