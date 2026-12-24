/// <reference types="vite/client" />

import { expect, it } from "vitest";
import { MemoryDrawer } from "../components/memory-drawer.ts";
import baseCss from "./base.css?raw";
import memoryCss from "./memory.css?raw";

function expectHit(control: HTMLElement) {
  const { x, y, width, height } = control.getBoundingClientRect();
  const hit = control.ownerDocument.elementFromPoint(x + width / 2, y + height / 2);
  expect(control.contains(hit), control.textContent?.trim()).toBe(true);
}

it.each([
  [320, 568],
  [390, 500],
  [640, 360],
  [720, 500],
  [812, 375],
  [1366, 820],
])("keeps the memory footer and editor controls reachable at %d×%d", async (width, height) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:${height}px;border:0`;
  document.body.append(frame);
  const drawer = new MemoryDrawer();
  try {
    const doc = frame.contentDocument!;
    const style = doc.createElement("style");
    style.textContent = [baseCss, memoryCss].join("\n");
    doc.head.append(style);
    const records = Array.from({ length: 24 }, (_, i) => ({ id: String(i), text: `Memory ${i}` }));
    drawer.request = async (method, params) => {
      if (method !== "pinkie.memory.list") {
        throw new Error("Only synthetic list reads are expected");
      }
      const { query } = params as { query: string };
      return { records: records.filter((item) => item.text.includes(query)) };
    };
    doc.body.append(drawer);
    const cards = () => drawer.querySelectorAll(".laolao-memory-card");
    await expect.poll(() => cards().length).toBe(records.length);
    const panel = drawer.querySelector<HTMLElement>(".laolao-memory-panel")!;
    const footer = drawer.querySelector<HTMLElement>(".laolao-memory-foot > button")!;
    const editor = drawer.querySelector<HTMLElement>(".laolao-memory-editor")!;
    cards()[0].querySelector("button")!.click();
    await drawer.updateComplete;
    expect(editor.hidden).toBe(false);
    expect(panel.scrollWidth).toBe(panel.clientWidth);
    expect(panel.scrollHeight).toBe(panel.clientHeight);
    expectHit(footer);
    for (const button of editor.querySelectorAll("button")) {
      button.focus();
      expect(doc.activeElement).toBe(button);
      expectHit(button);
      expectHit(footer);
      expect(panel.scrollTop).toBe(0);
    }
    if (height >= 820) {
      expect(editor.scrollHeight).toBe(editor.clientHeight);
    }

    const search = drawer.querySelector<HTMLInputElement>(".laolao-memory-search")!;
    search.focus();
    expect(doc.activeElement).toBe(search);
    search.value = "missing";
    search.dispatchEvent(new Event("input"));
    await expect.poll(() => cards().length).toBe(0);
    const empty = drawer.querySelector<HTMLElement>(".laolao-memory-empty")!;
    const text = doc.createRange();
    text.selectNodeContents(empty);
    const list = drawer.querySelector<HTMLElement>(".laolao-memory-list")!.getBoundingClientRect();
    expect(editor.hidden).toBe(false);
    expect(text.getBoundingClientRect().top).toBeGreaterThanOrEqual(list.top);
    expect(text.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.bottom);
    expectHit(empty);
    expectHit(footer);

    editor.querySelector("button")!.click();
    await drawer.updateComplete;
    expect(editor.hidden).toBe(true);
    expectHit(empty);
    search.value = "";
    search.dispatchEvent(new Event("input"));
    await expect.poll(() => cards().length).toBe(records.length);
    const last = cards()[records.length - 1].querySelector("button")!;
    last.focus();
    expectHit(last);
    expectHit(footer);
  } finally {
    drawer.remove();
    frame.remove();
  }
});

it.each([
  ["project", 320, 245],
  ["metre", 390, 260],
] as const)("keeps %s clear confirmation reachable at %d×%d", async (mode, width, height) => {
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
    drawer.request = async (method) => {
      if (method !== "pinkie.memory.list") {
        throw new Error("Only synthetic list reads are expected");
      }
      return { records: [{ id: "m1", text: "Fixture" }] };
    };
    doc.body.append(drawer);
    await expect.poll(() => Boolean(drawer.querySelector(".laolao-memory-card"))).toBe(true);
    drawer.querySelector<HTMLButtonElement>(".laolao-memory-card button")!.click();
    await drawer.updateComplete;
    const editor = drawer.querySelector<HTMLElement>(".laolao-memory-editor")!;
    expect(editor.clientHeight).toBeGreaterThan(0);
    expect(editor.clientHeight).toBeLessThanOrEqual(Math.ceil(height * 0.42));
    const trigger = drawer.querySelector<HTMLButtonElement>(".laolao-memory-clear")!;
    expectHit(trigger);
    trigger.focus();
    trigger.click();
    await drawer.updateComplete;
    const controls = drawer.querySelectorAll<HTMLButtonElement>(".laolao-memory-confirm button");
    expect(doc.activeElement).toBe(controls[0]);
    for (const control of controls) {
      expectHit(control);
    }
    controls[0].click();
    await drawer.updateComplete;
    expect(doc.activeElement).toBe(trigger);
    expectHit(trigger);
    expect(editor.hidden).toBe(false);
  } finally {
    drawer.remove();
    frame.remove();
  }
});

it("keeps the retained Product editor scrollable without a native wrapper", () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "display:block;width:390px;height:500px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.laolaoMode = "chat";
    const style = doc.createElement("style");
    style.textContent = [baseCss, memoryCss].join("\n");
    doc.head.append(style);
    const editor = doc.createElement("section");
    editor.className = "laolao-memory-editor";
    const content = doc.createElement("div");
    content.style.height = "600px";
    editor.append(content);
    doc.body.append(editor);
    expect(editor.closest("openclaw-memory-drawer")).toBeNull();
    expect(doc.defaultView!.getComputedStyle(editor).overflowY).toBe("auto");
    expect(editor.clientHeight).toBeLessThanOrEqual(210);
    expect(editor.scrollHeight).toBeGreaterThan(editor.clientHeight);
  } finally {
    frame.remove();
  }
});
