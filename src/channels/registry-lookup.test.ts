// Registry lookup tests cover id/alias indexing and snapshot cache invalidation.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ getActivePluginChannelRegistrySnapshotFromState: vi.fn() }));
vi.mock("../plugins/runtime-channel-state.js", () => state);

import {
  findRegisteredChannelPluginEntry,
  findRegisteredChannelPluginEntryById,
  listRegisteredChannelPluginEntries,
} from "./registry-lookup.js";

function entry(id: string, aliases?: string[]) {
  return { plugin: { id, meta: aliases ? { aliases } : {} } };
}

function setSnapshot(channels: unknown[] | undefined, version = 1) {
  const registry = channels ? { channels } : null;
  state.getActivePluginChannelRegistrySnapshotFromState.mockReturnValue({ registry, version });
  return registry;
}

describe("registry-lookup", () => {
  beforeEach(() => {
    state.getActivePluginChannelRegistrySnapshotFromState.mockReset();
  });

  it("finds entries by lowercase id and alias", () => {
    const tg = entry("Telegram", ["TG"]);
    setSnapshot([tg], 10);
    expect(findRegisteredChannelPluginEntry("telegram")).toBe(tg);
    expect(findRegisteredChannelPluginEntry("tg")).toBe(tg);
    expect(findRegisteredChannelPluginEntry("missing")).toBeUndefined();
  });

  it("keeps canonical ids ahead of later aliases (first writer wins)", () => {
    const a = entry("a");
    const b = entry("b", ["a"]);
    setSnapshot([a, b], 20);
    expect(findRegisteredChannelPluginEntry("a")).toBe(a);
  });

  it("findById ignores aliases and blank ids", () => {
    const tg = entry("telegram", ["tg"]);
    setSnapshot([tg], 30);
    expect(findRegisteredChannelPluginEntryById("TELEGRAM")).toBe(tg);
    expect(findRegisteredChannelPluginEntryById("tg")).toBeUndefined();
    expect(findRegisteredChannelPluginEntryById("  ")).toBeUndefined();
  });

  it("returns an empty list when the registry is missing", () => {
    setSnapshot(undefined, 40);
    expect(listRegisteredChannelPluginEntries()).toEqual([]);
  });

  it("reuses the cached lookup for an unchanged snapshot and rebuilds on version change", () => {
    const channels = [entry("x")];
    const registry = { channels };
    state.getActivePluginChannelRegistrySnapshotFromState.mockReturnValue({
      registry,
      version: 50,
    });
    const first = listRegisteredChannelPluginEntries();
    expect(listRegisteredChannelPluginEntries()).toBe(first);
    state.getActivePluginChannelRegistrySnapshotFromState.mockReturnValue({
      registry,
      version: 51,
    });
    expect(findRegisteredChannelPluginEntry("x")).toBe(channels[0]);
  });
});
