/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import base from "../styles.css?inline";

const bootStyles = import.meta.glob("./boot/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
}) as Record<string, string>;
const styles =
  base +
  Object.keys(bootStyles)
    .toSorted()
    .map((file) => bootStyles[file])
    .join("\n");

// Exact legacy startup composer declarations from Product's standalone sheet.
// Their priority is only needed as the independent coexisting reference.
const legacyStartup = `
html[data-laolao-startup-home="1"] .chat-main > .agent-chat__composer-shell {
  order: 1;
  width: var(--laolao-home-col) !important;
  max-width: none !important;
  margin-inline: auto !important;
}
`;

function measure(theme: string, legacy: boolean) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1280px;height:800px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const view = frame.contentWindow!;
    doc.documentElement.setAttribute("data-laolao-startup-home", "1");
    doc.documentElement.setAttribute("data-laolao-startup-ready", "1");
    doc.documentElement.setAttribute("data-laolao-classic-shell", "1");
    doc.documentElement.setAttribute("data-laolao-mode", "chat");
    doc.documentElement.setAttribute("data-theme-mode", theme);
    if (theme === "dark") {
      doc.documentElement.setAttribute("data-pinkie-night", "");
    }
    const style = doc.createElement("style");
    style.textContent = styles + (legacy ? legacyStartup : "");
    doc.head.append(style);
    doc.body.innerHTML = `
      <main class="chat-main" style="width:998px;height:700px">
        <div class="chat-thread">历史消息</div>
        <section class="laolao-startup-home"><div class="agent-chat__welcome" data-laolao-minimal-welcome="1"><h2>欢迎回来</h2></div></section>
        <div class="agent-chat__composer-shell"><div class="agent-chat__input"><textarea></textarea></div></div>
        <section class="laolao-startup-home__recent"></section>
      </main>`;
    const composer = doc.querySelector<HTMLElement>(".agent-chat__composer-shell")!;
    const computed = view.getComputedStyle(composer);
    const rect = composer.getBoundingClientRect();
    return { width: rect.width, x: rect.x, left: computed.marginLeft, right: computed.marginRight };
  } finally {
    frame.remove();
  }
}

describe("startup composer after later native skin layers", () => {
  it.each(["light", "dark"])("matches the old 720px centered column in %s", (theme) => {
    const net = measure(theme, false);
    const coexist = measure(theme, true);
    expect(coexist.width).toBe(720);
    expect(net).toEqual(coexist);
    expect(net.left).toBe(net.right);
  });
});
