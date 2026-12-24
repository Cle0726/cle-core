import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { anchorPageDialog, createPageBack } from "./icons-page-tools.ts";
import css from "../styles/boot/825-page-tools.css?inline";

let fixture: HTMLElement | undefined;
let style: HTMLStyleElement | undefined;
let controller: AbortController | undefined;
afterEach(() => {
  controller?.abort();
  fixture?.remove();
  style?.remove();
});

function mount() {
  style = document.createElement("style");
  // Reproduce the native responsive layout hiding the page header before the
  // namespaced page-tools rule restores it.
  style.textContent = `
    @media(max-width: 800px) { .content-header { display: none; } }
    .page-tools-fixture .content-header { gap: 8px; padding: 4px 8px; }
    ${css}
  `;
  document.head.append(style);
  fixture = document.createElement("main");
  fixture.className = "content page-tools-fixture";
  fixture.style.cssText = "position:fixed;inset:0 0 auto;color:#442233;background:white";
  document.body.append(fixture);
  return fixture;
}

it("keeps the back control visible at mobile width with exact page-mark size, theme ink and focus outline", async () => {
  await page.viewport(390, 360);
  const host = mount();
  host.innerHTML = '<section class="content-header"><div>设置</div></section>';
  const header = host.querySelector<HTMLElement>(".content-header")!;
  const button = createPageBack(() => {}, "返回聊天");
  button.classList.add("pinkie-page-back--route");
  header.prepend(button);
  expect(getComputedStyle(header).display).toBe("flex");
  expect(getComputedStyle(header).flexFlow).toBe("row wrap");
  // An inline-flex element is blockified to flex when it is a flex item.
  expect(getComputedStyle(button).display).toBe("flex");
  expect(getComputedStyle(button).gap).toBe("6px");
  expect(getComputedStyle(button).height).toBe("32px");
  expect(getComputedStyle(button).borderRadius).toBe("9px");
  const svg = button.querySelector("svg")!;
  expect(svg.getBoundingClientRect().width).toBe(16);
  expect(svg.getBoundingClientRect().height).toBe(16);
  expect(getComputedStyle(svg).stroke).toBe("rgb(68, 34, 51)");
  host.style.color = "#eeddcc";
  host.style.background = "#221122";
  expect(getComputedStyle(svg).stroke).toBe("rgb(238, 221, 204)");
  expect(getComputedStyle(button).color).toBe("rgb(238, 221, 204)");
  // Programmatic focus is keyboard-visible when there has been no pointer input.
  button.focus();
  expect(document.activeElement).toBe(button);
  expect(getComputedStyle(button).outlineWidth).toBe("2px");
  expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
});

it("repositions the real anchored panel on narrow/clipped viewport resize and restores focus through the closer", async () => {
  await page.viewport(760, 360);
  const host = mount();
  const anchor = document.createElement("button");
  anchor.textContent = "演示工具";
  anchor.style.cssText = "position:fixed;right:0;top:45%;width:20px;height:20px;";
  const panel = document.createElement("div");
  panel.style.cssText =
    "box-sizing:border-box;position:fixed;width:min(320px,calc(100vw - 16px));height:300px;max-height:calc(100vh - 56px);";
  const closer = document.createElement("button");
  closer.textContent = "关闭设置";
  panel.append(closer);
  let closes = 0;
  const close = () => {
    closes += 1;
    panel.remove();
    controller?.abort();
    anchor.focus();
  };
  closer.addEventListener("click", close);
  host.append(anchor, panel);
  controller = anchorPageDialog(panel, anchor, closer, close);
  const assertInside = () => {
    const rect = panel.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(8);
    expect(rect.top).toBeGreaterThanOrEqual(48);
    expect(rect.right).toBeLessThanOrEqual(innerWidth - 8);
    expect(rect.bottom).toBeLessThanOrEqual(innerHeight - 8);
  };
  assertInside();
  await page.viewport(270, 360);
  await expect.poll(assertInside).toBeUndefined();
  closer.focus();
  closer.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  expect(closes).toBe(1);
  expect(panel.isConnected).toBe(false);
  expect(document.activeElement).toBe(anchor);
});
