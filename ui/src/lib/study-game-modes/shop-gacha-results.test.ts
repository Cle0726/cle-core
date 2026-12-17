// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createShopMode } from "./shop.ts";
import type { StudyGameHost } from "./types.ts";

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

async function openResults() {
  vi.useFakeTimers();
  const host = document.createElement("div");
  document.body.append(host);
  const call = vi.fn(async (method: string) => {
    if (method === "gacha.banners") {
      return [{ id: "star", name: "星星", cost: { single: { stars: 1 }, ten: { stars: 10 } } }];
    }
    if (method === "gacha.pull") {
      return {
        results: Array.from({ length: 10 }, () => ({ kind: "shards", rarity: "N", shards: 1 })),
        awards: [{ id: "one", source: { type: "gacha" } }],
      };
    }
    return {};
  });
  const game = {
    call,
    hud: vi.fn(),
    manifest: async () => ({}),
    refresh: async () => ({}),
    forms: async () => [],
    equippedForm: () => null,
    markSeen: vi.fn(),
  } as unknown as StudyGameHost;
  const runtime = await createShopMode({ game }).mountGacha(host);
  const ten = () => host.querySelector<HTMLButtonElement>(".pks-pull.is-ten")!;
  ten().click();
  await vi.advanceTimersByTimeAsync(100);
  const accept = host.querySelector<HTMLButtonElement>(".pks-results__ok")!;
  expect(document.activeElement).toBe(accept);
  return { host, runtime, ten, accept, call };
}

const escape = () => new KeyboardEvent("keydown", { key: "Escape", cancelable: true });

it("consumes Escape before desk navigation and acknowledges the results exactly once", async () => {
  const { host, runtime, ten, accept, call } = await openResults();
  const first = escape();
  runtime?.keydown?.(first);
  expect(first.defaultPrevented).toBe(true);
  accept.click();
  await vi.advanceTimersByTimeAsync(300);
  expect(host.querySelector(".pks-results")).toBeNull();
  expect(call.mock.calls.filter(([method]) => method === "awards.ack")).toHaveLength(1);
  expect(call.mock.calls.filter(([method]) => method === "gacha.pull")).toHaveLength(1);
  expect(document.activeElement).toBe(ten());
  const second = escape();
  runtime?.keydown?.(second);
  expect(second.defaultPrevented).toBe(false);
  runtime?.unmount?.();
});

it("allows keyboard scrolling through all ten rewards without accepting on grid Enter", async () => {
  const { host, runtime, accept } = await openResults();
  const grid = host.querySelector<HTMLElement>(".pks-results__grid")!;
  expect(grid.children).toHaveLength(10);
  expect(grid.tabIndex).toBe(0);
  grid.focus();
  grid.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await vi.advanceTimersByTimeAsync(300);
  expect(accept.isConnected).toBe(true);
  accept.click();
  await vi.advanceTimersByTimeAsync(300);
  expect(accept.isConnected).toBe(false);
  runtime?.unmount?.();
});
