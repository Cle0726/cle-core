import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { installComposerTray } from "./composer-tray-boot.ts";
import type { TrayController } from "./tray.ts";
import css from "../../styles/composer-extensions.css?inline";

let tray: TrayController | null = null;
let fixture: HTMLElement | undefined;
let style: HTMLStyleElement | undefined;

afterEach(() => {
  tray?.dispose();
  tray = null;
  fixture?.remove();
  style?.remove();
  document.documentElement.removeAttribute("data-pinkie-tray");
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-laolao-mode");
});

it.each([
  [390, false],
  [820, true],
] as const)(
  "preserves native tray keyboard boundaries at %dpx (night=%s)",
  async (width, night) => {
    await page.viewport(width, 540);
    document.documentElement.toggleAttribute("data-pinkie-night", night);
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    fixture = document.createElement("section");
    fixture.innerHTML = `
    <button data-tray-before>前一个按钮</button>
    <div class="agent-chat__input"><div class="agent-chat__composer-actions">
      <button class="pinkie-chip--web" aria-pressed="true">联网</button>
      <button class="laolao-research-btn" disabled>研究</button>
      <button class="laolao-web-gpt-collab">协作</button>
      <button class="chat-open-split-view" aria-pressed="false">拆分</button>
    </div></div>
    <button data-tray-after>后一个按钮</button>`;
    document.body.append(fixture);
    tray = installComposerTray(window as unknown as Record<string, unknown>);
    tray?.mount();

    const anchor = fixture.querySelector<HTMLButtonElement>(".pinkie-tray-btn")!;
    const before = fixture.querySelector<HTMLButtonElement>("[data-tray-before]")!;
    const after = fixture.querySelector<HTMLButtonElement>("[data-tray-after]")!;
    const item = (key: string) =>
      document.querySelector<HTMLButtonElement>(
        `.pinkie-tray__row[data-key="${key}"] .pinkie-tray__item`,
      )!;
    const opened = () => Boolean(document.querySelector(".pinkie-tray"));
    const open = async () => {
      await page.getByRole("button", { name: "工具箱：附件、联网、回答风格、深度研究等" }).click();
      expect(opened()).toBe(true);
    };

    await open();
    expect(document.activeElement).toBe(anchor);
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(item("split"));
    await userEvent.tab();
    expect(opened()).toBe(false);
    expect(document.activeElement).toBe(after);

    await open();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(item("web"));
    await userEvent.tab();
    expect(document.activeElement).toBe(item("webgpt"));
    await userEvent.tab();
    expect(document.activeElement).toBe(document.querySelector(".pinkie-tray__more"));
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(item("split"));
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(item("web"));
    await userEvent.tab({ shift: true });
    expect(opened()).toBe(false);
    expect(document.activeElement).toBe(before);

    await open();
    after.focus();
    expect(opened()).toBe(false);
    expect(document.activeElement).toBe(after);
    await open();
    await userEvent.keyboard("{Escape}");
    expect(opened()).toBe(false);
    expect(document.activeElement).toBe(anchor);
  },
);

it.each(["chat", "metre"])(
  "keeps %s side-by-side tray focus through the retained relay",
  async (mode) => {
    await page.viewport(820, 540);
    document.documentElement.dataset.laolaoMode = mode;
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    fixture = document.createElement("section");
    fixture.innerHTML = `
    <div class="agent-chat__input">
      <textarea aria-label="输入"></textarea>
      <div class="agent-chat__composer-actions">
        <button class="pinkie-sbs-toggle" aria-pressed="false">并排答</button>
      </div>
    </div>
    <button data-tray-after>其他控件</button>`;
    document.body.append(fixture);
    const target = window as unknown as Record<string, unknown>;
    const input = fixture.querySelector(".agent-chat__input")!;
    const composer = fixture.querySelector("textarea")!;
    const toggle = fixture.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle")!;
    let clicks = 0;
    const legacyTray = () =>
      Reflect.get(target, "__pinkieComposerTray") as
        | { forwards?: (node: HTMLElement) => boolean; rows?: TrayController["rows"] }
        | undefined;
    toggle.addEventListener("click", async () => {
      clicks++;
      // Same synchronous capture as the retained side-by-side injection, before awaiting.
      const focusComposer = !legacyTray()?.forwards?.(toggle);
      await Promise.resolve();
      toggle.setAttribute("aria-pressed", String(toggle.getAttribute("aria-pressed") !== "true"));
      if (focusComposer) {
        composer.focus();
      }
    });
    tray = installComposerTray(target);
    tray?.mount();
    const anchor = fixture.querySelector<HTMLButtonElement>(".pinkie-tray-btn")!;
    await page.elementLocator(anchor).click();
    const row = () =>
      document.querySelector<HTMLButtonElement>(
        '.pinkie-tray__row[data-key="sidebyside"] .pinkie-tray__item',
      )!;
    await page.elementLocator(row()).click();
    for (const expected of [true, false, true]) {
      await expect.poll(() => row()?.getAttribute("aria-checked")).toBe(String(expected));
      expect(anchor.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(row());
      expect(legacyTray()?.forwards?.(toggle)).toBe(false);
      expect(legacyTray()?.rows?.(input)).toContainEqual({
        key: "sidebyside",
        kind: "switch",
        on: expected,
      });
      if (expected === false || clicks === 1) {
        await userEvent.keyboard("{Enter}");
      }
    }
    expect(clicks).toBe(3);
    await userEvent.keyboard("{Escape}");
    expect(anchor.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(anchor);
    // Direct original action still focuses the composer: the relay flag is not sticky.
    toggle.click();
    await expect.poll(() => document.activeElement).toBe(composer);
    expect(clicks).toBe(4);
    document.documentElement.removeAttribute("data-laolao-mode");
  },
);
