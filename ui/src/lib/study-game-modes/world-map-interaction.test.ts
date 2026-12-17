// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudyGameHost, StudyWorldData } from "./types.ts";
import { createWorldMode } from "./world.ts";

const worldFixture = {
  title: "上岸之书",
  regions: [
    {
      id: "listening",
      name: "听力港",
      order: 1,
      nodes: [{ id: "first", name: "听一句问话", state: "fog" }],
    },
  ],
} satisfies StudyWorldData;

async function mountMap() {
  const host = document.createElement("div");
  document.body.append(host);
  const startNode = vi.fn();
  const game = {
    call: async <T>() => worldFixture as T,
    manifest: async () => ({}),
    forms: async () => [],
    state: async () => null,
    hud: () => {},
    art: () => "",
    startNode,
  } as Pick<StudyGameHost, "call" | "manifest" | "forms" | "state" | "hud" | "art" | "startNode">;
  const mode = createWorldMode({ game: game as StudyGameHost, document });
  const runtime = await mode.mountMap(host, { local: () => ({ mapMode: "flat" }) });
  const pick = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  return {
    runtime,
    pin: pick<HTMLButtonElement>(".pkw-pin"),
    card: pick<HTMLDivElement>(".pkw-card"),
    startNode,
  };
}

const escape = () => new KeyboardEvent("keydown", { key: "Escape", cancelable: true });

afterEach(() => document.body.replaceChildren());

describe("world map level card", () => {
  it("moves focus into the card and consumes only the Escape that dismisses it", async () => {
    const { runtime, pin, card, startNode } = await mountMap();
    pin.focus();
    pin.click();

    const action = card.querySelector<HTMLButtonElement>(".pkg-btn");
    expect(card.hidden).toBe(false);
    expect(document.activeElement).toBe(action);
    action?.click();
    expect(startNode).toHaveBeenCalledWith(worldFixture.regions[0].nodes[0], "learn", action);

    const dismiss = escape();
    runtime?.keydown?.(dismiss);
    expect(dismiss.defaultPrevented).toBe(true);
    expect(card.hidden).toBe(true);
    expect(document.activeElement).toBe(pin);

    const back = escape();
    runtime?.keydown?.(back);
    expect(back.defaultPrevented).toBe(false);
    runtime?.unmount?.();
  });

  it("returns focus to the originating map pin when the card close button is used", async () => {
    const { runtime, pin, card } = await mountMap();
    pin.click();
    const close = card.querySelector<HTMLButtonElement>(".pkw-card__x");
    close?.focus();
    close?.click();

    expect(card.hidden).toBe(true);
    expect(document.activeElement).toBe(pin);
    runtime?.unmount?.();
  });
});
