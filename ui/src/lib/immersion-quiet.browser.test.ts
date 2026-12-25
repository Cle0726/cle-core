import { expect, it } from "vitest";
import { installDomWatch } from "./dom-watch/dom-watch-boot.ts";
import { installImmersion, resetImmersionForTests } from "./immersion-boot.ts";
import { installQuiet, resetQuietForTests } from "./quiet-boot.ts";

it("keeps native immersion dormant through the Metre splash, then releases real effects on Quiet", async () => {
  const root = document.documentElement;
  const attrs = ["data-laolao-mode", "data-laolao-splash-metre", "data-pinkie-quiet"];
  const old = attrs.map((key) => root.getAttribute(key));
  const target = Object.assign(new EventTarget(), {
    document,
    matchMedia: () => ({ matches: false }),
    MutationObserver,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    performance,
  });
  const fixture = document.createElement("div");
  fixture.innerHTML =
    '<div class="agent-chat__composer-combobox"><textarea>测试</textarea></div><div class="chat-thread"><div class="chat-group assistant"><div class="chat-bubble">回复</div></div></div>';
  document.body.append(fixture);
  const input = fixture.querySelector("textarea")!;
  const nextFrame = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  try {
    root.removeAttribute("data-laolao-mode");
    root.setAttribute("data-laolao-splash-metre", "");
    installDomWatch(target);
    const quiet = installQuiet(target)!;
    const immersion = installImmersion(target)!;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    immersion.flyAway();
    await nextFrame();
    expect(quiet.list()).toContainEqual({ name: "immersion", suspended: true });
    expect(immersion.energy).toBe(0);
    expect(document.querySelector(".r3-ghost")).toBeNull();
    root.setAttribute("data-laolao-mode", "chat");
    await nextFrame();
    expect(quiet.list()).toContainEqual({ name: "immersion", suspended: false });
    immersion.flyAway();
    immersion.sheen();
    const ghost = document.querySelector(".r3-ghost")!;
    const [animation] = ghost.getAnimations();
    expect(animation?.playState).toBe("running");
    expect(fixture.querySelector(".r3-sheen")).not.toBeNull();
    root.setAttribute("data-laolao-mode", "metre");
    await nextFrame();
    expect(quiet.list()).toContainEqual({ name: "immersion", suspended: true });
    expect(animation.playState).toBe("idle");
    expect(ghost.isConnected).toBe(false);
    expect(fixture.querySelector(".r3-sheen")).toBeNull();
    expect(immersion.energy).toBe(0);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(immersion.energy).toBe(0);
    root.setAttribute("data-laolao-mode", "chat");
    await nextFrame();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(immersion.energy).toBe(0.12);
  } finally {
    resetImmersionForTests();
    resetQuietForTests();
    fixture.remove();
    attrs.forEach((key, i) => {
      if (old[i] === null) {
        root.removeAttribute(key);
      } else {
        root.setAttribute(key, old[i]!);
      }
    });
  }
});
