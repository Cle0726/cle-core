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

it("retains the legacy icon placement priority through component styles", () => {
  const style = document.createElement("style");
  style.textContent = icons + sidebar;
  const root = document.createElement("aside");
  root.className = "sidebar sidebar--collapsed";
  root.innerHTML = `
    <button class="sidebar-new-session" style="display:block">
      <span class="sidebar-new-session__icon" style="display:inline-flex">+</span>
      <svg class="pinkie-new-session-ic pinkie-ic" style="display:none;width:24px;height:24px"></svg>
      <span class="label">new</span>
    </button>
    <button class="sidebar-new-session sidebar-new-session--worktree">
      <span class="sidebar-new-session__icon">+</span>
    </button>`;
  document.head.append(style);
  document.body.append(root);
  cleanup.push(style, root);
  const plus = root.querySelector(".sidebar-new-session__icon")!;
  const balloon = root.querySelector(".pinkie-new-session-ic")!;
  expect(getComputedStyle(plus).display).toBe("none");
  const placement = getComputedStyle(balloon);
  // The CSSOM declaration is inline-flex; the flex item is blockified by
  // Chromium just as in the legacy rail.
  expect(placement.display).toBe("flex");
  const collapsed = Array.from(style.sheet!.cssRules).find(
    (rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule &&
      rule.selectorText.includes("sidebar--collapsed") &&
      rule.selectorText.endsWith("> .pinkie-new-session-ic"),
  );
  expect(collapsed?.style.display).toBe("inline-flex");
  expect(collapsed?.style.getPropertyPriority("display")).toBe("important");
  expect(placement.width).toBe("17px");
  expect(placement.height).toBe("17px");
  expect(
    getComputedStyle(
      root.querySelector(".sidebar-new-session--worktree .sidebar-new-session__icon")!,
    ).display,
  ).not.toBe("none");
});
