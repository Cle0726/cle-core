/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { installPressFeel } from "./press-feel.ts";

describe("press feel", () => {
  let uninstall = () => {};

  afterEach(() => {
    uninstall();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  function button(className: string) {
    const node = document.createElement("button");
    node.className = className;
    node.animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    document.body.append(node);
    return node;
  }

  const press = (node: Element) =>
    node.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));

  it("squashes a pressed button and springs it back on release", () => {
    uninstall = installPressFeel(document);
    const node = button("btn");
    press(node);
    node.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    expect(node.animate).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".pinkie-poke")).toBeNull();
  });

  it("pokes where a committing button was clicked", () => {
    uninstall = installPressFeel(document);
    const node = button("chat-send-btn");
    node.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 50 }));
    const mark = document.querySelector<HTMLElement>(".pinkie-poke");
    expect(mark?.style.left).toBe("40px");
    expect(mark?.style.top).toBe("50px");
  });

  it("leaves stop, disabled buttons and Metre alone", () => {
    uninstall = installPressFeel(document);
    const stop = button("chat-send-btn chat-send-btn--stop");
    stop.click();
    const off = button("btn");
    off.disabled = true;
    press(off);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const metre = button("chat-send-btn");
    press(metre);
    metre.click();
    expect(off.animate).not.toHaveBeenCalled();
    expect(metre.animate).not.toHaveBeenCalled();
    expect(document.querySelector(".pinkie-poke")).toBeNull();
  });
});
