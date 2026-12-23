import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import base from "./base.css?inline";
import chat from "./chat/layout.css?inline";
import classic from "./classic-shell.css?inline";
import theme from "./skin-theme.css?inline";
import subtraction from "./skin-ui-subtraction.css?inline";
import startup from "./startup-home.css?inline";

let fixture: HTMLElement | undefined;
let style: HTMLStyleElement | undefined;
let legacy: HTMLStyleElement | undefined;

afterEach(() => {
  fixture?.remove();
  style?.remove();
  legacy?.remove();
  for (const key of [
    "data-laolao-startup-home",
    "data-laolao-startup-ready",
    "data-laolao-classic-shell",
  ]) {
    document.documentElement.removeAttribute(key);
  }
});

const greeting = ".laolao-startup-home .agent-chat__welcome[data-laolao-minimal-welcome='1'] > h2";
const composer = ".chat-main > .agent-chat__composer-shell";

function mount() {
  for (const key of [
    "data-laolao-startup-home",
    "data-laolao-startup-ready",
    "data-laolao-classic-shell",
  ]) {
    document.documentElement.setAttribute(key, "1");
  }
  style = document.createElement("style");
  // Startup rules load through boot/070; later native skin rules remain present.
  style.textContent = [base, chat, classic, startup, theme, subtraction].join("\n");
  document.head.append(style);
  fixture = document.createElement("div");
  fixture.innerHTML = `
    <main class="chat-main" style="width:998px;max-width:100%;height:700px">
      <div class="chat-thread">旧聊天</div>
      <section class="laolao-startup-home"><div class="agent-chat__welcome" data-laolao-minimal-welcome="1">
        <h2 class="laolao-startup-home__greeting">今天也一起努力吧</h2>
      </div></section>
      <div class="agent-chat__composer-shell"><div class="agent-chat__input"><textarea></textarea></div></div>
      <div class="chat-queue">旧排队</div>
      <section class="laolao-startup-home__recent"></section>
    </main>`;
  document.body.append(fixture);
}

const css = (selector: string) => getComputedStyle(fixture!.querySelector(selector)!);

it.each([1280, 820])(
  "native startup home preserves the greeting and composer geometry at %dpx",
  async (width) => {
    await page.viewport(width, 800);
    mount();
    expect(css(greeting).fontSize).toBe(width > 900 ? "27px" : "22px");
    expect(css(composer).width).toBe("720px");
    expect(css(".chat-main > .chat-thread").display).toBe("none");
    expect(css(".chat-main > .chat-queue").display).toBe("none");
  },
);

it("documents the remaining legacy theme priority during mixed native/legacy startup", async () => {
  await page.viewport(1280, 800);
  mount();
  expect(css(greeting).fontSize).toBe("27px");
  expect(css(composer).width).toBe("720px");

  // Existing Product laolao-theme.css selectors have important priority.
  // Model just those declarations in a fixture; never modify the production
  // native styles to try to counter them with a new priority override.
  legacy = document.createElement("style");
  document.head.append(legacy);
  const sheet = legacy.sheet!;
  const text = sheet.insertRule(".agent-chat__welcome[data-laolao-minimal-welcome='1'] > h2 {}");
  (sheet.cssRules[text] as CSSStyleRule).style.setProperty("font-size", "18px", "important");
  const input = sheet.insertRule(
    "html:not([data-laolao-plain-composer]) .agent-chat__composer-shell {}",
  );
  (sheet.cssRules[input] as CSSStyleRule).style.setProperty(
    "width",
    "min(780px, calc(100% - 48px))",
    "important",
  );
  expect(css(greeting).fontSize).toBe("18px");
  expect(css(composer).width).toBe("780px");
  legacy.remove();
  expect(css(greeting).fontSize).toBe("27px");
  expect(css(composer).width).toBe("720px");
});
