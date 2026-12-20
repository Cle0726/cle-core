/// <reference types="vite/client" />

import { expect, it } from "vitest";
import { MemoryDrawer } from "../components/memory-drawer.ts";
import baseCss from "./base.css?raw";
import memoryCss from "./memory.css?raw";

function expectHit(control: HTMLButtonElement) {
  const { x, y, width, height } = control.getBoundingClientRect();
  const hit = control.ownerDocument.elementFromPoint(x + width / 2, y + height / 2);
  expect(control.contains(hit), control.textContent?.trim()).toBe(true);
}

it.each([
  ["metre", 320, 240],
  ["metre", 390, 240],
  ["metre", 320, 265],
  ["metre", 390, 280],
  ["metre", 820, 375],
  ["chat", 320, 240],
] as const)("keeps the %s memory confirmation reachable at %d×%d", async (mode, width, height) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:${height}px;border:0`;
  document.body.append(frame);
  const drawer = new MemoryDrawer();
  try {
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.laolaoMode = mode;
    const style = doc.createElement("style");
    style.textContent = [baseCss, memoryCss].join("\n");
    doc.head.append(style);
    drawer.mode = mode;
    const requests: string[] = [];
    drawer.request = async (method) => {
      requests.push(method);
      if (method !== "pinkie.memory.list") {
        throw new Error("Only synthetic list reads are expected");
      }
      return { records: [{ id: "sample", kind: "preference", text: "Memory sample" }] };
    };
    doc.body.append(drawer);
    const cardEdit = () =>
      drawer.querySelector<HTMLButtonElement>(".laolao-memory-card__actions > button");
    await expect.poll(() => Boolean(cardEdit())).toBe(true);

    const panel = drawer.querySelector<HTMLElement>(".laolao-memory-panel")!;
    const editor = drawer.querySelector<HTMLElement>(".laolao-memory-editor")!;
    const clear = drawer.querySelector<HTMLButtonElement>(".laolao-memory-foot > button")!;
    const confirmation = drawer.querySelector<HTMLElement>(".laolao-memory-confirm")!;
    const [cancel, confirm] = [...confirmation.querySelectorAll("button")];

    cardEdit()!.click();
    await drawer.updateComplete;
    expect(editor.hidden).toBe(false);
    expect(confirmation.hidden).toBe(true);
    expectHit(clear);

    clear.click();
    await drawer.updateComplete;
    expect(confirmation.hidden).toBe(false);
    expectHit(cancel);
    expectHit(confirm);
    expect(panel.scrollHeight).toBe(panel.clientHeight);
    expect(panel.scrollWidth).toBe(panel.clientWidth);

    cancel.focus();
    expect(doc.activeElement).toBe(cancel);
    expectHit(cancel);
    cancel.click();
    await drawer.updateComplete;
    expect(confirmation.hidden).toBe(true);
    expect(editor.hidden).toBe(false);
    expect(panel.scrollTop).toBe(0);
    expectHit(clear);
    expect(requests).toEqual(["pinkie.memory.list"]);
  } finally {
    drawer.remove();
    frame.remove();
  }
});
