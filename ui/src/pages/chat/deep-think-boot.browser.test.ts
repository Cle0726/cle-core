import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { startDeepThink } from "./deep-think-boot.ts";
import panelCss from "../../lib/deep-think/panels.css?inline";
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
    const exactName = page.getByRole("button", {
      name: "极致思考：让碧琪多想几轮再答",
      exact: true,
    });
    const forbiddenName = page.getByRole("button", { name: "选择思考强度", exact: true });
    expect(exactName.elements()).toEqual([picker]);
    expect(forbiddenName.elements()).toHaveLength(0);
    const modelEffort = document.createElement("button");
    modelEffort.setAttribute("aria-label", "选择思考强度");
    fixture.append(modelEffort);
    expect(forbiddenName.elements()).toEqual([modelEffort]);
    expect(exactName.elements()).toEqual([picker]);
    modelEffort.remove();

    picker.click();
    const choice = document.querySelector<HTMLButtonElement>(
      ".pinkie-deep-think__item[data-tier='boost']",
    )!;
    expect(choice.getBoundingClientRect().height).toBeGreaterThan(0);
    choice.click();
    expect(boot!.api.getTier()).toBe("boost");
    expect(picker.getAttribute("aria-pressed")).toBe("true");
    const badge = picker.querySelector<HTMLElement>(".pinkie-deep-think__badge")!;
    const badgeStyle = getComputedStyle(badge);
    expect(badge.textContent).toBe("Ⅱ");
    expect(badgeStyle.top).toBe("-6px");
    expect(badgeStyle.right).toBe("-5px");
    expect(badgeStyle.height).toBe("13px");
    expect(badge.getBoundingClientRect().width).toBe(17);
    expect(badgeStyle.backgroundColor).toBe("rgb(217, 138, 74)");
    expect(
      page.getByRole("button", { name: "极致思考已固定为加强档", exact: true }).elements(),
    ).toEqual([picker]);
    expect(forbiddenName.elements()).toHaveLength(0);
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
    style.textContent = skin + "\n" + nightSkin + "\n" + panelCss + "\n" + css;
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
      // The owner marker is shared by the inline trigger and fixed panels.
      // The inline composer control must not acquire the panel's overlay layer.
      expect(win.getComputedStyle(button).zIndex).toBe("auto");
      const bounds = button.getBoundingClientRect();
      const sibling = doc.createElement("button");
      sibling.style.cssText = `position: fixed; z-index: 1; left: ${bounds.x}px; top: ${bounds.y}px; width: 14px; height: 28px`;
      doc.body.append(sibling);
      expect(doc.elementFromPoint(bounds.x + 7, bounds.y + 14)).toBe(sibling);
      sibling.remove();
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

it.each([
  [1440, false, 334],
  [820, true, 334],
  [390, false, 310],
] as const)(
  "preserves the legacy menu geometry at %d (night=%s)",
  async (width, night, menuWidth) => {
    await page.viewport(width, 800);
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:800px;border:0`;
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const style = doc.createElement("style");
    style.textContent = skin + "\n" + nightSkin + "\n" + panelCss + "\n" + css;
    doc.head.append(style);
    doc.documentElement.dataset.laolaoMode = "thinking";
    doc.documentElement.dataset.themeMode = night ? "dark" : "light";
    doc.documentElement.toggleAttribute("data-pinkie-night", night);
    doc.body.innerHTML = `<div class="agent-chat__input" style="position:fixed;bottom:10px;left:10px;right:10px"><div class="agent-chat__composer-combobox"><textarea></textarea></div><div class="agent-chat__composer-actions"></div></div>`;
    const events = new EventTarget();
    const boot = startDeepThink({
      document: doc,
      location: { search: "?session=agent:thinking:menu-parity" },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      Pinkie: {},
      __pinkieMotion: { reduce: true },
    });
    try {
      const button = doc.querySelector<HTMLButtonElement>(".pinkie-deep-think__btn")!;
      button.click();
      const outer = doc.querySelector<HTMLElement>("#pinkie-deep-think-menu")!;
      const inner = doc.querySelector<HTMLElement>("#laolao-deep-think-menu")!;
      expect(outer.contains(inner)).toBe(true);
      expect(win.getComputedStyle(outer).zIndex).toBe("2147483000");
      expect(doc.querySelectorAll("[role='menu']")).toHaveLength(1);
      await Promise.all(
        inner.getAnimations({ subtree: true }).map((animation) => animation.finished),
      );
      const bounds = inner.getBoundingClientRect();
      expect(bounds.width).toBe(menuWidth);
      expect(win.getComputedStyle(inner).fontSize).toBe(win.getComputedStyle(doc.body).fontSize);
      expect(bounds.height).toBeGreaterThan(200);
      expect(bounds.x).toBeGreaterThanOrEqual(10);
      expect(bounds.right).toBeLessThanOrEqual(width - 10);
      const shellBounds = outer.getBoundingClientRect();
      expect(shellBounds.toJSON()).toEqual(bounds.toJSON());
      const choices = inner.querySelector<HTMLElement>(".laolao-deep-think-menu__choices")!;
      expect(win.getComputedStyle(choices).gridTemplateColumns.split(" ")).toHaveLength(2);
      const items = [
        ...choices.querySelectorAll<HTMLButtonElement>(".laolao-deep-think-menu__item"),
      ];
      expect(items).toHaveLength(4);
      expect(win.getComputedStyle(items[0]).fontSize).toBe("11.5px");
      expect(items[0].getBoundingClientRect().y).toBe(items[1].getBoundingClientRect().y);
      expect(items[2].getBoundingClientRect().y).toBe(items[3].getBoundingClientRect().y);
      expect(items[2].getBoundingClientRect().y).toBeGreaterThan(
        items[0].getBoundingClientRect().y,
      );
      expect(
        items.map((item) => item.querySelector(".laolao-deep-think-menu__numeral")?.textContent),
      ).toEqual(["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ"]);
      const hint = inner.querySelector<HTMLElement>(".laolao-deep-think-menu__hint")!;
      items[3].focus();
      expect(hint.textContent).toBe(boot!.api.tiers[3].short);
      expect(boot!.mount()).toBe(true);
      expect(inner.isConnected).toBe(true);
      // The existing native Metre permission popover positions the shell instead
      // of the menu. Moving it must also move the legacy reader's actual menu.
      outer.style.left = "22px";
      expect(inner.getBoundingClientRect().x).toBe(22);
      items[1].click();
      expect(boot!.api.getTier()).toBe("boost");
      expect(outer.isConnected).toBe(false);
      expect(inner.isConnected).toBe(false);
    } finally {
      boot?.dispose();
      frame.remove();
    }
  },
);

it("keeps the real menu on the unpressed layout anchor during composer press motion", async () => {
  await page.viewport(1280, 800);
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1280px;height:800px;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const style = doc.createElement("style");
  style.textContent = css;
  doc.head.append(style);
  doc.body.innerHTML = `<div class="agent-chat__composer-actions" style="position:fixed;left:1000px;top:440px"></div>`;
  const events = new EventTarget();
  const boot = startDeepThink({
    document: doc,
    location: { search: "?session=agent:thinking:press-anchor" },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    Pinkie: {},
    __pinkieMotion: { reduce: true },
  });
  try {
    const button = doc.querySelector<HTMLButtonElement>(".pinkie-deep-think__btn")!;
    button.style.height = "28px";
    button.style.margin = "0";
    button.style.transition = "none";
    button.style.transformOrigin = "15px 14px";
    const stable = button.getBoundingClientRect();
    // Keep the actual native motion declaration applied during the click to
    // reproduce WebKit's stale press sample deterministically in Chromium too.
    button.style.transform = "translate3d(0, 1px, 0) scale(0.97)";
    const pressed = button.getBoundingClientRect();
    expect(pressed.right).toBeLessThan(stable.right);
    expect(pressed.top).toBeGreaterThan(stable.top);
    button.click();
    const shell = doc.querySelector<HTMLElement>("#pinkie-deep-think-menu")!;
    const menu = doc.querySelector<HTMLElement>("#laolao-deep-think-menu")!;
    await Promise.all(menu.getAnimations({ subtree: true }).map((a) => a.finished));
    const bounds = menu.getBoundingClientRect();
    expect(bounds.right).toBe(stable.right);
    expect(bounds.bottom).toBe(stable.top - 8);
    expect(shell.getBoundingClientRect().toJSON()).toEqual(bounds.toJSON());
    expect(button.getBoundingClientRect().toJSON()).toEqual(pressed.toJSON());
    expect(win.getComputedStyle(button).transform).not.toBe("none");
    // Existing consumers can still reposition the shell while it is open.
    shell.style.left = "22px";
    expect(menu.getBoundingClientRect().x).toBe(22);
    button.click();
    expect(shell.isConnected).toBe(false);
    expect(menu.isConnected).toBe(false);
  } finally {
    boot?.dispose();
    frame.remove();
  }
});

function rgba(value: string): number[] {
  const channels = value.match(/[\d.]+/g)?.map(Number) ?? [];
  expect(channels.length).toBeGreaterThanOrEqual(3);
  return [channels[0], channels[1], channels[2], channels[3] ?? 1];
}

function composite(fg: number[], bg: number[]): number[] {
  return fg.slice(0, 3).map((channel, index) => channel * fg[3] + bg[index] * (1 - fg[3]));
}

function luminance(rgb: number[]): number {
  const linear = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a: number[], b: number[]): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

it.each(["data-theme-mode", "data-pinkie-night"])(
  "keeps the native plain-composer night trigger legible in all active states (%s)",
  async (nightAttribute) => {
    await page.viewport(1440, 820);
    const root = document.documentElement;
    const previousAttributes = [
      "data-theme-mode",
      "data-pinkie-night",
      "data-laolao-plain-composer",
    ].map((name) => [name, root.getAttribute(name)] as const);
    root.removeAttribute("data-theme-mode");
    root.removeAttribute("data-pinkie-night");
    root.setAttribute(nightAttribute, nightAttribute === "data-theme-mode" ? "dark" : "");
    root.setAttribute("data-laolao-plain-composer", "");
    const fixture = document.createElement("div");
    fixture.style.cssText = "position:fixed;bottom:10px;left:10px;right:10px";
    fixture.innerHTML = `<div class="agent-chat__composer-combobox"><textarea></textarea></div>
      <div class="agent-chat__composer-actions"></div><button style="position:fixed;bottom:10px;right:10px">离开思考按钮</button>`;
    document.body.append(fixture);
    const style = document.createElement("style");
    style.textContent = skin + "\n" + nightSkin + "\n" + panelCss + "\n" + css;
    document.head.append(style);
    const events = new EventTarget();
    const boot = startDeepThink({
      document,
      location: { search: "?session=agent:thinking:night-contrast" },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      Pinkie: {},
      __pinkieMotion: { reduce: true },
    });
    try {
      const button = fixture.querySelector<HTMLButtonElement>(".pinkie-deep-think__btn")!;
      const picker = page.elementLocator(button);
      const away = page.getByRole("button", { name: "离开思考按钮", exact: true });
      const styleOf = () => getComputedStyle(button);
      // B11-T5's three real night surface colors. Check computed values, not
      // source strings: the old cascade lost the border in the native-only path.
      const surfaces = [
        [20, 15, 23],
        [36, 27, 41],
        [42, 32, 48],
      ];
      const checkActive = async () => {
        await expect.poll(() => styleOf().backgroundColor).toBe("rgba(255, 255, 255, 0.07)");
        await expect.poll(() => styleOf().borderTopColor).toBe("rgba(205, 189, 198, 0.7)");
        expect(styleOf().boxShadow).toBe("none");
        expect(styleOf().borderTopWidth).toBe("1px");
        const stroke = rgba(getComputedStyle(button.querySelector("svg")!).stroke);
        for (const surface of surfaces) {
          const fill = composite(rgba(styleOf().backgroundColor), surface);
          const edge = composite(rgba(styleOf().borderTopColor), surface);
          expect(contrast(composite(stroke, fill), fill)).toBeGreaterThanOrEqual(3);
          expect(Math.min(contrast(edge, surface), contrast(edge, fill))).toBeGreaterThanOrEqual(3);
        }
      };
      await away.hover();
      await expect.poll(() => styleOf().backgroundColor).toBe("rgba(0, 0, 0, 0)");
      await expect.poll(() => styleOf().borderTopColor).toBe("rgba(0, 0, 0, 0)");

      await picker.hover();
      expect(button.matches(":hover")).toBe(true);
      await checkActive();

      await picker.click();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      await checkActive();

      await away.hover();
      expect(button.matches(":hover")).toBe(false);
      expect(button.getAttribute("aria-expanded")).toBe("true");
      await checkActive();

      await page
        .elementLocator(
          document.querySelector<HTMLButtonElement>(".pinkie-deep-think__item[data-tier='boost']")!,
        )
        .click();
      await away.hover();
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(button.getAttribute("aria-expanded")).toBe("false");
      await checkActive();
      // Actual light-mode appearance must continue to use the pre-existing pink
      // accent treatment instead of inheriting the night-only rule.
      root.removeAttribute(nightAttribute);
      root.setAttribute("data-theme-mode", "light");
      await expect.poll(() => styleOf().backgroundColor).toBe("rgba(217, 80, 141, 0.14)");
      await expect.poll(() => styleOf().borderTopColor).toBe("rgba(217, 80, 141, 0.36)");
    } finally {
      boot?.dispose();
      fixture.remove();
      style.remove();
      for (const [name, value] of previousAttributes) {
        if (value === null) {
          root.removeAttribute(name);
        } else {
          root.setAttribute(name, value);
        }
      }
    }
  },
);

it.each([false, true])(
  "renders the expanded active legacy status panel geometry and paint (night=%s)",
  async (night) => {
    await page.viewport(1280, 800);
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:1280px;height:800px;border:0";
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const { createProgressPanels } = await import("../../lib/deep-think/panels.ts");
    const style = doc.createElement("style");
    style.textContent =
      "* { box-sizing: border-box }\n" + skin + "\n" + nightSkin + "\n" + panelCss;
    doc.head.append(style);
    doc.documentElement.dataset.themeMode = night ? "dark" : "light";
    doc.documentElement.toggleAttribute("data-pinkie-night", night);
    doc.body.innerHTML =
      '<div class="agent-chat__composer-actions" style="position:fixed;bottom:10px;right:12px;width:500px;height:30px"></div>';
    const panels = createProgressPanels({
      document: doc,
      session: () => "agent:main:fixture",
      metre: () => false,
      enabled: () => true,
      request: async (method, { sessionKey }) =>
        method === "pinkie.deepThink.status"
          ? {
              active: true,
              tier: "full",
              phase: "working",
              required: 3,
              completed: 1,
              pending: 2,
              roles: [
                { role: "writer", label: "写手", required: 2, completed: 1, pending: 1 },
                { role: "checker", label: "审稿", required: 1, completed: 0, pending: 1 },
              ],
            }
          : { sessionKey },
      adoptTier: () => {},
      publish: () => {},
      emit: () => {},
      dock: () => undefined,
    });
    try {
      panels.refresh(true);
      await expect.poll(() => doc.querySelector("#laolao-deep-think-status")).not.toBeNull();
      const panel = doc.querySelector<HTMLElement>("#laolao-deep-think-status")!;
      const summary = panel.querySelector<HTMLButtonElement>(".laolao-deep-think-status__summary")!;
      const details = panel.querySelector<HTMLElement>(".laolao-deep-think-status__details")!;
      const track = panel.querySelector<HTMLElement>(".laolao-deep-think-status__track")!;
      expect(win.getComputedStyle(details).display).toBe("none");
      summary.click();
      expect(summary.getAttribute("aria-expanded")).toBe("true");
      expect(panel.offsetWidth).toBe(360);
      expect(win.getComputedStyle(panel).zIndex).toBe("2147482800");
      const modal = doc.createElement("div");
      modal.className = "laolao-modal-mask";
      doc.body.append(modal);
      expect(win.getComputedStyle(panel).zIndex).toBe("99997");
      modal.remove();
      expect(win.getComputedStyle(panel).zIndex).toBe("2147482800");
      expect(win.getComputedStyle(panel).borderRadius).toBe("16px");
      expect(win.getComputedStyle(panel).backgroundImage).toBe(
        "linear-gradient(145deg, rgba(255, 252, 253, 0.9), rgba(249, 226, 239, 0.84))",
      );
      expect(win.getComputedStyle(summary).display).toBe("grid");
      expect(win.getComputedStyle(details).display).toBe("grid");
      expect(win.getComputedStyle(details).gridTemplateColumns).toBe("163px 163px");
      expect(win.getComputedStyle(track, "::after").content).toBe('""');
      expect(win.getComputedStyle(track, "::after").opacity).toBe("0.85");
      expect(win.getComputedStyle(track.querySelector("span")!).backgroundImage).toContain(
        "linear-gradient",
      );
      expect(details.textContent).toContain("写手");
      expect(details.textContent).toContain("审稿");
      summary.click();
      expect(summary.getAttribute("aria-expanded")).toBe("false");
      expect(win.getComputedStyle(details).display).toBe("none");
    } finally {
      panels.reset();
      frame.remove();
    }
  },
);
