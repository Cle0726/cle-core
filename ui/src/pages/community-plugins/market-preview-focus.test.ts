/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { marketResults, previewResult } from "./fixtures.ts";
import type { CommunityMarket } from "./market-page.ts";
import "./market-page.ts";

const fixtureResults = [
  marketResults[0],
  { ...marketResults[0], name: "Second tool", sourceSpec: "fixture:second" },
];

async function mount(readPreview = Promise.resolve(previewResult)) {
  const request = vi.fn(async (method: string) => {
    switch (method) {
      case "communityPlugins.status":
        return { enabled: true };
      case "communityPlugins.cancel":
        return { cancelled: true };
      case "communityPlugins.market.search":
        return { results: fixtureResults };
      case "communityPlugins.preview":
        return readPreview;
      default:
        throw new Error("Only synthetic market reads are supported");
    }
  });
  const element = document.createElement("openclaw-community-market") as CommunityMarket;
  element.client = { request } as unknown as GatewayBrowserClient;
  document.body.append(element);
  await vi.waitFor(() =>
    expect(element.querySelectorAll(".community-market__item")).toHaveLength(2),
  );
  return { element, request };
}

function detailButton(element: HTMLElement): HTMLButtonElement {
  return element.querySelectorAll<HTMLButtonElement>(".community-market__item-action")[1]!;
}

function backButton(element: HTMLElement): HTMLButtonElement {
  return element.querySelector<HTMLButtonElement>(".community-market__detail .btn")!;
}

afterEach(() => document.body.replaceChildren());

describe("Community Market detail focus", () => {
  it.each(["Back", "Escape"])(
    "focuses the preview and returns to the opener via %s",
    async (close) => {
      const { element, request } = await mount();
      const opener = detailButton(element);
      opener.focus();
      opener.click();
      await vi.waitFor(() => expect(document.activeElement).toBe(backButton(element)));

      const back = backButton(element);
      back.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
      );
      back.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", repeat: true, bubbles: true }),
      );
      await element.updateComplete;
      expect(back.isConnected).toBe(true);
      if (close === "Back") {
        back.click();
      } else {
        back.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      }
      await vi.waitFor(() => expect(document.activeElement).toBe(detailButton(element)));
      expect(back.isConnected).toBe(false);
      expect(request.mock.calls).toEqual([
        ["communityPlugins.status", {}],
        ["communityPlugins.market.search", { query: "" }],
        ["communityPlugins.preview", { sourceSpec: "fixture:second" }],
        ["communityPlugins.cancel", { token: "preview-token" }],
      ]);
    },
  );

  it("does not pull focus back from outside the market on a slow preview", async () => {
    const preview = Promise.withResolvers<typeof previewResult>();
    const { element } = await mount(preview.promise);
    const outside = document.createElement("button");
    document.body.append(outside);
    const opener = detailButton(element);
    opener.focus();
    opener.click();
    outside.focus();
    preview.resolve(previewResult);
    await vi.waitFor(() => expect(backButton(element)).toBeInstanceOf(HTMLButtonElement));
    expect(document.activeElement).toBe(outside);
  });
});
