import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
  startMetreBackdrop,
  type MetreBackdropBoot,
  type MetreBackdropTarget,
} from "./metre-backdrop-boot.ts";
import memoryCss from "../../styles/boot/272-metre-cat-memory.css?raw";
import catCss from "../../styles/chat/metre-cat.css?raw";
import displayCss from "../../styles/chat/metre-display.css?raw";
import backdropCss from "../../styles/metre-backdrop.css?raw";
import codeCss from "../../styles/metre-code.css?raw";
import keyCss from "../../styles/metre-keys.css?raw";

const target = window as unknown as MetreBackdropTarget;
let boot: MetreBackdropBoot | null;
const saved = new Map<string, unknown>();
const nodes: Element[] = [];
const root = document.documentElement;
function replace(slot: string, value: unknown) {
  saved.set(slot, target[slot]);
  target[slot] = value;
}
function useFixture(theme: "light" | "dark") {
  root.setAttribute("data-laolao-mode", "metre");
  root.setAttribute("data-theme", theme);
  if (theme === "dark") {
    root.setAttribute("data-pinkie-night", "");
  }
  const css = document.createElement("style");
  // Native leaf styles only. Tokens are the actual Metre palette, not a
  // replacement skin: this deliberately avoids claiming the retained skin's
  // important declarations have been migrated or beaten.
  css.textContent =
    backdropCss +
    codeCss +
    keyCss +
    displayCss +
    catCss +
    memoryCss +
    `
    html[data-laolao-mode=metre]{--metre-bg:#f7f6f3;--metre-surface:#faf9f5;--metre-text:#1f1e1d;--metre-line:#e8e6dc;--metre-muted:#73726c;--metre-hover:#eee;--metre-cobalt:#2f4bb0;--metre-sans:system-ui}
    html[data-theme=dark]{--metre-bg:#151514;--metre-surface:#2c2b28;--metre-text:#eceae4;--metre-line:#45434b;--metre-muted:#a3a19a;--metre-hover:#333}
    body{margin:0} main.content{width:100vw;height:100vh;box-sizing:border-box} .metre-css-fixture{position:relative;z-index:1;padding:8px}.agent-chat__input{position:absolute;bottom:90px;left:20px;width:calc(100vw - 40px);height:48px}.chat-assistant-attachments{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
  `;
  document.head.append(css);
  nodes.push(css);
  const main = document.createElement("main");
  main.className = "content content--chat";
  const fixture = document.createElement("div");
  fixture.className = "metre-css-fixture";
  fixture.innerHTML =
    '<section class="chat-group assistant"><div class="chat-bubble chat-text"><p>مرحبا <code>sample</code></p><pre><code class="hljs language-diff"><span class="hljs-addition">+ one</span></code></pre><div class="chat-assistant-attachments"><button class="laolao-delivery-card">A</button><button class="laolao-delivery-card">B</button></div></div></section><button class="pk-eng-btn">演示键</button><section class="agent-chat__input"><span class="pk-metre-perch"></span></section>';
  main.append(fixture);
  document.body.append(main);
  nodes.push(main);
  return main;
}
afterEach(() => {
  boot?.dispose();
  boot = null;
  for (const n of nodes.splice(0)) {
    n.remove();
  }
  for (const [slot, value] of saved) {
    if (value === undefined) {
      delete target[slot];
    } else {
      target[slot] = value;
    }
  }
  saved.clear();
  for (const attr of [
    "data-laolao-mode",
    "data-theme",
    "data-pinkie-night",
    "data-pinkie-reduce-motion",
    "data-pk-metre-backdrop",
    "data-metre-band-low",
  ]) {
    root.removeAttribute(attr);
  }
});

describe("Metre actual Chromium backdrop and native leaf styles", () => {
  it.each([
    [390, "light"],
    [820, "dark"],
  ] as const)(
    "mounts a single painted canvas, preserves leaf styles and follows class-only route at %dpx / %s",
    async (width, theme) => {
      await page.viewport(width, 640);
      const main = useFixture(theme);
      replace("Pinkie", {});
      replace("__pinkieMetreBoardData", {
        data: { sessions: [{ status: "running" }, { status: "done" }] },
      });
      boot = startMetreBackdrop(target);
      expect(boot?.bridge).toBe(target["__pinkieMetreBackdrop"]);
      expect(boot?.bridge.mounted).toBe(true);
      expect(boot?.bridge.lamps).toEqual(["run", "done"]);
      const canvas = document.querySelector<HTMLCanvasElement>(".pk-metre-backdrop")!;
      expect(canvas.width).toBeGreaterThan(0);
      expect(canvas.height).toBeGreaterThan(0);
      const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      expect(pixels.some((value, i) => i % 4 === 3 && value > 0)).toBe(true);
      expect(document.querySelectorAll(".pk-metre-backdrop")).toHaveLength(1);
      expect(getComputedStyle(canvas).pointerEvents).toBe("none");
      const inline = main.querySelector("p code")!;
      expect(getComputedStyle(inline).direction).toBe("ltr");
      expect(getComputedStyle(main.querySelector("p")!).unicodeBidi).toBe("plaintext");
      if (theme === "dark") {
        expect(getComputedStyle(inline).backgroundColor).toBe("rgb(44, 43, 40)");
      }
      expect(getComputedStyle(main.querySelector(".hljs-addition")!).display).toBe("inline-block");
      const cards = [...main.querySelectorAll(".laolao-delivery-card")];
      expect(cards[1].getBoundingClientRect().top).toBeGreaterThan(
        cards[0].getBoundingClientRect().top,
      );
      const key = main.querySelector<HTMLButtonElement>(".pk-eng-btn")!;
      key.focus();
      expect(getComputedStyle(key).outlineWidth).toBe("2px");
      root.setAttribute("data-pinkie-reduce-motion", "");
      boot?.bridge.sync();
      expect(boot?.bridge.running).toBe(false);
      expect(boot?.bridge.breathing).toBe(false);
      expect(getComputedStyle(main.querySelector(".pk-metre-perch")!).transitionDuration).toBe(
        "0s",
      );
      main.className = "content content--settings";
      await vi.waitFor(() => expect(boot?.bridge.mounted).toBe(false));
      main.className = "content content--chat";
      await vi.waitFor(() => expect(boot?.bridge.mounted).toBe(true));
      expect(document.querySelectorAll(".pk-metre-backdrop")).toHaveLength(1);
      root.setAttribute("data-laolao-mode", "chat");
      boot?.bridge.sync();
      expect(boot?.bridge.mounted).toBe(false);
      expect(getComputedStyle(main.querySelector(".pk-metre-perch")!).display).toBe("none");
    },
  );
});
