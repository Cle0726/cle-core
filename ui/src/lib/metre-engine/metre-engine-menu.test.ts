// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createEngineMenu } from "./metre-engine-menu.ts";
import { createEngineStore } from "./metre-engine-store.ts";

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
