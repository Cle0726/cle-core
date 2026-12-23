import { expect, it } from "vitest";
import { DOM_WATCH_API } from "./dom-watch-boot.ts";

it("batches reentrant native mutations and drops later work after disconnect", async () => {
  const host = document.createElement("div");
  host.id = "dom-watch-reentrant-probe";
  document.body.append(host);
  const batches: number[] = [];
  const observedNodes: number[] = [];
  const handle = DOM_WATCH_API.watch("#dom-watch-reentrant-probe", (nodes, records) => {
    const own = records.filter((record) => record.target === host && record.type === "childList");
    if (!own.length) {
      return;
    }
    batches.push(own.length);
    observedNodes.push(nodes.length);
    if (batches.length === 1) {
      host.append(document.createElement("i"));
    } else {
      handle.disconnect();
      host.append(document.createElement("b"));
    }
  });
  try {
    host.append(document.createElement("span"));
    await expect.poll(() => batches).toEqual([1, 1]);
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    expect(batches).toEqual([1, 1]);
    expect(observedNodes).toEqual([1, 1]);
  } finally {
    handle.disconnect();
    host.remove();
  }
});

it("real watchTree reconnect reuses original options for a falsey legacy argument", () => {
  const host = document.createElement("div");
  const handle = DOM_WATCH_API.watchTree(null, () => {}, { childList: true });
  try {
    handle.reconnect(host, false as unknown as MutationObserverInit);
    const child = document.createElement("span");
    host.append(child);
    const records = handle.takeRecords();
    expect(records).toHaveLength(1);
    expect(records[0].addedNodes[0]).toBe(child);
  } finally {
    handle.disconnect();
  }
});
