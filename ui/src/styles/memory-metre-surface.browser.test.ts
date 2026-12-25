/// <reference types="vite/client" />

import { expect, it } from "vitest";
import { MemoryDrawer } from "../components/memory-drawer.ts";
import baseCss from "./base.css?raw";
import glassCss from "./boot/990-glass.css?raw";
import memoryCss from "./memory.css?raw";
import metreCss from "./skin-metre.css?raw";

it.each([
  [
    "light",
    false,
    "rgba(31, 30, 29, 0.12) 0px 10px 32px 0px, rgba(31, 30, 29, 0.06) 0px 1px 2px 0px",
  ],
  ["dark", true, "rgba(0, 0, 0, 0.5) 0px 12px 36px 0px, rgba(0, 0, 0, 0.4) 0px 1px 2px 0px"],
] as const)(
  "keeps the Metre memory list and editor paper surface in %s",
  async (theme, night, shadow) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "display:block;width:1280px;height:800px;border:0";
    document.body.append(frame);
    const drawer = new MemoryDrawer();
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.dataset.laolaoMode = "metre";
      doc.documentElement.dataset.themeMode = theme;
      if (night) {
        doc.documentElement.dataset.pinkieNight = "";
      }
      // Real native style owners: Metre skin may load after the boot sheets.
      const style = doc.createElement("style");
      style.textContent = [baseCss, memoryCss, glassCss, metreCss].join("\n");
      doc.head.append(style);
      drawer.mode = "metre";
      drawer.request = async (method) => {
        expect(method).toBe("pinkie.memory.list");
        return { records: [{ id: "m1", kind: "preference", text: "Fixture" }] };
      };
      doc.body.append(drawer);
      await expect.poll(() => Boolean(drawer.querySelector(".laolao-memory-card"))).toBe(true);
      const panel = drawer.querySelector<HTMLElement>(".laolao-memory-panel")!;
      const card = drawer.querySelector<HTMLElement>(".laolao-memory-card")!;
      const editor = drawer.querySelector<HTMLElement>(".laolao-memory-editor")!;
      const search = drawer.querySelector<HTMLInputElement>(".laolao-memory-search")!;
      const css = (el: Element) => doc.defaultView!.getComputedStyle(el);
      const assertPaper = () => {
        expect(panel.getAttribute("role")).toBe("dialog");
        expect(panel.getAttribute("aria-modal")).toBe("true");
        expect(css(panel).borderRadius).toBe("12px");
        expect(css(panel).boxShadow).toBe(shadow);
        // Glass still owns the cell and search rounding.
        expect(css(card).borderRadius).toBe("18px");
        expect(css(search).borderRadius).toBe("999px");
        expect(panel.scrollWidth).toBe(panel.clientWidth);
      };
      assertPaper();
      card.querySelector("button")!.click();
      await drawer.updateComplete;
      expect(editor.hidden).toBe(false);
      expect(doc.activeElement).toBe(editor.querySelector("textarea"));
      assertPaper();

      // No other dialog or mode acquires the memory-specific surface.
      const otherDialog = doc.createElement("section");
      otherDialog.setAttribute("role", "dialog");
      doc.body.append(otherDialog);
      expect(css(otherDialog).boxShadow).toBe("rgba(31, 30, 29, 0.08) 0px 4px 16px 0px");
      doc.documentElement.dataset.laolaoMode = "project";
      expect(css(panel).borderRadius).toBe("26px");
      expect(css(panel).boxShadow).toBe(
        "rgba(91, 40, 67, 0.22) 0px 26px 74px 0px, rgba(255, 255, 255, 0.8) 0px 1px 0px 0px inset",
      );
    } finally {
      drawer.remove();
      frame.remove();
    }
  },
);

it("keeps the medium-height Metre editor at its legacy size without hiding search misses or actions", async () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "display:block;width:820px;height:500px;border:0";
  document.body.append(frame);
  const drawer = new MemoryDrawer();
  try {
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.laolaoMode = "metre";
    doc.documentElement.dataset.themeMode = "light";
    const style = doc.createElement("style");
    style.textContent = [baseCss, memoryCss, glassCss, metreCss].join("\n");
    doc.head.append(style);
    drawer.mode = "metre";
    drawer.request = async (method, params) => {
      expect(method).toBe("pinkie.memory.list");
      const { query } = params as { query: string };
      return {
        records: [
          { id: "sample1", kind: "preference", text: "Fixture one" },
          { id: "sample2", kind: "fact", text: "Fixture two", pinned: true },
        ].filter((record) => record.text.includes(query)),
      };
    };
    doc.body.append(drawer);
    await expect.poll(() => drawer.querySelectorAll(".laolao-memory-card").length).toBe(2);
    drawer
      .querySelector("button[aria-label='编辑这条记忆']")!
      .dispatchEvent(new MouseEvent("click"));
    await drawer.updateComplete;
    const editor = drawer.querySelector<HTMLElement>(".laolao-memory-editor")!;
    const panel = drawer.querySelector<HTMLElement>(".laolao-memory-panel")!;
    const footer = drawer.querySelector<HTMLButtonElement>(".laolao-memory-clear")!;
    const search = drawer.querySelector<HTMLInputElement>(".laolao-memory-search")!;
    const expectHit = (control: HTMLElement) => {
      const { x, y, width, height } = control.getBoundingClientRect();
      expect(control.contains(doc.elementFromPoint(x + width / 2, y + height / 2))).toBe(true);
    };
    expect(doc.activeElement).toBe(editor.querySelector("textarea"));
    expect(editor.getBoundingClientRect().height).toBe(210);
    expect(panel.scrollHeight).toBe(panel.clientHeight);
    expectHit(footer);
    for (const button of editor.querySelectorAll("button")) {
      button.focus();
      expect(doc.activeElement).toBe(button);
      expectHit(button);
      expectHit(footer);
    }
    search.focus();
    search.value = "missing";
    search.dispatchEvent(new Event("input"));
    await expect.poll(() => Boolean(drawer.querySelector(".laolao-memory-empty"))).toBe(true);
    const empty = drawer.querySelector<HTMLElement>(".laolao-memory-empty")!;
    const content = doc.createRange();
    content.selectNodeContents(empty);
    const list = drawer.querySelector(".laolao-memory-list")!.getBoundingClientRect();
    expect(content.getBoundingClientRect().top).toBeGreaterThanOrEqual(list.top);
    expect(content.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.bottom);
    expectHit(empty);
    expectHit(footer);
    expect(editor.hidden).toBe(false);
  } finally {
    drawer.remove();
    frame.remove();
  }
});
