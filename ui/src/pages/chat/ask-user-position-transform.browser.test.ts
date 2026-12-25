import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { placeAskCard } from "./ask-user-position.ts";

let pane: HTMLElement | undefined;
afterEach(() => pane?.remove());
it("positions the mobile ask card in viewport coordinates even inside a translated pane", async () => {
  await page.viewport(390, 800);
  pane = document.createElement("div");
  pane.style.cssText =
    "position:absolute;left:0;top:0;width:390px;height:750px;transform:translateY(38px)";
  const anchor = document.createElement("div");
  anchor.style.cssText = "position:absolute;left:18px;top:620px;width:354px;height:80px";
  const card = document.createElement("div");
  card.style.cssText = "position:fixed;height:120px;box-sizing:border-box";
  pane.append(anchor, card);
  document.body.append(pane);
  const rect = anchor.getBoundingClientRect();
  placeAskCard(card, rect, { left: 0, top: 0, width: 390, height: 800 });
  expect(card.getBoundingClientRect().bottom).toBeCloseTo(rect.top - 10, 0);
  expect(card.getBoundingClientRect().left).toBeCloseTo(rect.left, 0);
});
