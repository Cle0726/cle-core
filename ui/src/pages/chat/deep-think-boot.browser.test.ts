import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { startDeepThink } from "./deep-think-boot.ts";
import css from "../../styles/boot/745-deep-think.css?inline";
import nightSkin from "../../styles/skin-night.css?inline";
import skin from "../../styles/skin-theme.css?inline";

it("keeps the real native tier picker visible and usable with parked legacy tags", async () => {
  await page.viewport(820, 640);
  const fixture = document.createElement("div");
  fixture.innerHTML = `<div class="agent-chat__composer-combobox"><textarea></textarea></div>
    <div class="agent-chat__composer-actions"><button class="chat-send-btn">发送</button></div>`;
  document.body.append(fixture);
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const scripts = ["deep-think", "web-gpt-collab"].map((name) => {
    const script = document.createElement("script");
    script.type = "application/x-pinkie-legacy";
    script.src = `/laolao-${name}.js?v=fixture`;
    document.head.append(script);
    return script;
  });
  const events = new EventTarget();
  const boot = startDeepThink({
    document,
    location: { search: "?session=agent:main:fixture" },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    Pinkie: {},
  });
  try {
    const picker = document.querySelector<HTMLButtonElement>(".pinkie-deep-think__btn")!;
    expect(boot).not.toBeNull();
    expect(picker.getBoundingClientRect().width).toBeGreaterThan(0);
    picker.click();
    const choice = document.querySelector<HTMLButtonElement>(
      ".pinkie-deep-think__item[data-tier='boost']",
    )!;
    expect(choice.getBoundingClientRect().height).toBeGreaterThan(0);
    choice.click();
    expect(boot!.api.getTier()).toBe("boost");
    expect(picker.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".pinkie-deep-think-menu")).toBeNull();
  } finally {
    boot?.dispose();
    fixture.remove();
    style.remove();
    scripts.forEach((node) => node.remove());
  }
});

it.each([false, true])(
  "puts the native button in the legacy composer slot with the original outlined spark (night=%s)",
  async (night) => {
    await page.viewport(1280, 800);
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:1280px;height:800px;border:0";
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const style = doc.createElement("style");
    style.textContent = skin + "\n" + nightSkin + "\n" + css;
    doc.head.append(style);
    doc.documentElement.dataset.laolaoMode = "thinking";
    doc.documentElement.dataset.themeMode = night ? "dark" : "light";
    doc.documentElement.toggleAttribute("data-pinkie-night", night);
    doc.body.innerHTML = `<div class="agent-chat__input"><div class="agent-chat__composer-combobox"><textarea></textarea></div><div class="agent-chat__composer-actions"></div></div>`;
    const events = new EventTarget();
    const boot = startDeepThink({
      document: doc,
      location: { search: "?session=agent:thinking:fixture" },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      Pinkie: {},
    });
    try {
      const button = doc.querySelector<HTMLButtonElement>(".pinkie-deep-think__btn")!;
      expect(button.matches(".laolao-deep-think-btn[data-native-deep-think]")).toBe(true);
      expect(win.getComputedStyle(button).gridColumn).toBe("11");
      expect(button.getBoundingClientRect().height).toBe(28);
      const spark = button.querySelector("svg")!;
      const computed = win.getComputedStyle(spark);
      expect(spark.getBoundingClientRect().width).toBe(16);
      expect(spark.getBoundingClientRect().height).toBe(16);
      expect(computed.fill).toBe("none");
      expect(computed.stroke).toBe(computed.color);
      expect(computed.strokeWidth).toBe("1.45px");
      expect(boot!.mount()).toBe(true);
      expect(doc.querySelectorAll(".pinkie-deep-think__btn")).toHaveLength(1);
    } finally {
      boot?.dispose();
      frame.remove();
    }
  },
);
