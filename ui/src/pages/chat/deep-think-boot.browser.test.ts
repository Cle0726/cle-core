import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { startDeepThink } from "./deep-think-boot.ts";
import css from "../../styles/boot/745-deep-think.css?inline";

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
