import { afterEach, expect, it } from "vitest";
import icons from "./boot/824-pinkie-icons.css?inline";
import sidebar from "./skin-sidebar-surface.css?inline";

const cleanup: HTMLElement[] = [];
afterEach(() => {
  for (const node of cleanup.splice(0)) {
    node.remove();
  }
});
it("keeps only the native balloon visible in the collapsed rail", () => {
  const style = document.createElement("style");
  style.textContent = icons + sidebar;
  document.head.append(style);
  const root = document.createElement("aside");
  root.className = "sidebar sidebar--collapsed";
  root.innerHTML =
    '<button class="sidebar-new-session"><span class="sidebar-new-session__icon">+</span><span class="pinkie-new-session-ic pinkie-ic">balloon</span><span class="label">new</span></button>';
  document.body.append(root);
  cleanup.push(style, root);
  const display = (selector: string) => getComputedStyle(root.querySelector(selector)!).display;
  expect(display(".pinkie-new-session-ic")).toBe("flex");
  expect(display(".sidebar-new-session__icon")).toBe("none");
  expect(display(".label")).toBe("none");
});
