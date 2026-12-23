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
