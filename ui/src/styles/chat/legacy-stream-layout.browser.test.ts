/// <reference types="vite/client" />
import { expect, it } from "vitest";
import streamBoot from "../boot/834-tool-stream.css?raw";
import processBoot from "../boot/875-process-card.css?raw";
import layout from "../layout.css?raw";
import skinNight from "../skin-night.css?raw";
import process from "./process-card.css?raw";
import run from "./run-status.css?raw";
import stream from "./tool-stream.css?raw";

it.each(["light", "dark"])(
  "reserves the fixed legacy run dock, without altering native chrome (%s)",
  (theme) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      doc.documentElement.dataset.themeMode = theme;
      const style = doc.createElement("style");
      style.textContent = run.replace(/^@import[^;]+;/gm, "");
      doc.head.append(style);
      doc.body.innerHTML =
        '<section class="agent-chat__composer-shell" data-pinkie-composer-dock style="--pinkie-composer-dock-space:46px"><div class="pk-run is-shown"><span class="pk-run__meta">已用 1 秒</span></div><div class="pinkie-run-native pk-run"><span class="pk-run__meta">已用 1 秒</span></div></section><section class="agent-chat__composer-shell ordinary" style="--pinkie-composer-dock-space:46px"></section>';
      const css = (selector: string) => win.getComputedStyle(doc.querySelector(selector)!);
      expect(css("[data-pinkie-composer-dock]").paddingTop).toBe("46px");
      expect(css(".ordinary").paddingTop).toBe("0px");
      expect(css(".pk-run:not(.pinkie-run-native) .pk-run__meta").color).toBe(
        theme === "dark" ? "rgb(168, 149, 159)" : "rgb(140, 90, 115)",
      );
      expect(css(".pinkie-run-native .pk-run__meta").color).toBe(
        theme === "dark" ? "rgb(179, 159, 170)" : "rgb(140, 90, 115)",
      );
      doc
        .querySelector("[data-pinkie-composer-dock]")!
        .removeAttribute("data-pinkie-composer-dock");
      expect(css(".agent-chat__composer-shell").paddingTop).toBe("0px");
    } finally {
      frame.remove();
    }
  },
);

it("keeps the nested assistant timeline column at its legacy width and clears tool-shell chrome", () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1280px;height:800px;border:0";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.pinkieNativeGlass = "1";
    doc.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    const style = doc.createElement("style");
    style.textContent = [
      ".thread {container: pinkiechat / inline-size;width:710px}",
      ".chat-group.tool {display:grid;grid-template-columns:46px 1fr;}",
      ".chat-bubble--tool-shell {border-radius:14px}",
      // The base sheet already sets its duration from a custom property with importance.
      "* {animation-duration:var(--pinkie-reduced-motion-duration,0.01ms) !important;transition-duration:var(--pinkie-reduced-motion-duration,0.01ms) !important;}",
      process,
      stream,
      streamBoot,
    ].join("\n");
    doc.head.append(style);
    doc.body.innerHTML =
      '<div class="thread"><div class="pinkie-process"><div class="chat-group assistant chat-group--timeline-step"><div class="chat-group-messages">narration</div></div><div class="chat-group assistant chat-group--timeline-step chat-group--forwarded">forwarded</div></div><div class="chat-group tool chat-group--activity"><div class="chat-group-messages"><div class="chat-activity-group"><div class="chat-activity-group__body"><div class="chat-bubble--tool-shell"><div class="chat-tools-inline"><button class="chat-tool-msg-summary">tool</button></div></div></div></div></div></div><div class="ordinary">ordinary</div></div>';
    const css = (selector: string) => win.getComputedStyle(doc.querySelector(selector)!);
    expect(css(".chat-group.assistant:not(.chat-group--forwarded)").width).toBe("664px");
    expect(css(".chat-group--forwarded").width).toBe("710px");
    expect(css(".chat-group.tool > .chat-group-messages").gridColumn).toBe("1 / -1");
    expect(css(".chat-bubble--tool-shell").borderRadius).toBe("0px");
    for (const selector of [
      ".chat-group--activity",
      ".chat-activity-group",
      ".chat-activity-group__body",
      ".chat-bubble--tool-shell",
      ".chat-tools-inline",
      ".chat-tool-msg-summary",
      ".pinkie-process",
      ".pinkie-process .chat-group-messages",
    ]) {
      expect(css(selector).animationDuration, selector).toBe("0s");
    }
    expect(css(".ordinary").animationDuration).not.toBe("0s");
    doc.documentElement.dataset.laolaoMode = "metre";
    expect(css(".chat-group.assistant:not(.chat-group--forwarded)").width).toBe("710px");
  } finally {
    frame.remove();
  }
});

it("uses the same dark process capsule surface when the native status is a sibling of the details", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.dataset.pinkieNight = "";
    doc.documentElement.dataset.themeMode = "dark";
    const style = doc.createElement("style");
    style.textContent = [process, processBoot, skinNight].join("\n");
    doc.head.append(style);
    doc.body.innerHTML =
      '<div class="chat-group assistant chat-group--process"><div class="chat-group-messages"><details class="pinkie-process"></details><laolao-process-status class="pinkie-process__status"><div class="pinkie-status-pill" data-state="working"><span class="pinkie-status__phrase is-shimmer">working</span></div></laolao-process-status><div class="pinkie-process__status"><div class="pinkie-status" data-state="working"><span class="pinkie-status__phrase is-shimmer">working</span></div></div></div></div>';
    const css = (selector: string) => win.getComputedStyle(doc.querySelector(selector)!);
    const expected = css(".pinkie-status");
    const native = css(".pinkie-status-pill");
    expect(expected.backgroundColor).toBe("rgba(40, 30, 46, 0.9)");
    expect(native.backgroundColor).toBe(expected.backgroundColor);
    expect(native.boxShadow).toBe(expected.boxShadow);
    expect(native.color).toBe(expected.color);
    expect(css(".pinkie-status-pill .pinkie-status__phrase").backgroundImage).toBe(
      css(".pinkie-status .pinkie-status__phrase").backgroundImage,
    );
  } finally {
    frame.remove();
  }
});

it.each(["light", "dark"])(
  "retains the Product running and unread dot ink when the legacy sheet retires (%s)",
  (theme) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      doc.documentElement.dataset.themeMode = theme;
      doc.documentElement.style.cssText = "--accent:#3f8f92;--bg:#fff;--accent-strong:#237275";
      const style = doc.createElement("style");
      style.textContent = [
        layout.replace(/^@import[^;]+;/gm, ""),
        run.replace(/^@import[^;]+;/gm, ""),
      ].join("\n");
      doc.head.append(style);
      doc.body.innerHTML =
        '<div class="sidebar-recent-session" data-pinkie-run="running"><span class="sidebar-recent-session__name">running</span></div><div class="sidebar-recent-session" data-pinkie-run="unread"><span class="sidebar-recent-session__name">unread</span></div><div class="sidebar-recent-session" data-pinkie-run="attention"><span class="sidebar-recent-session__name">attention</span></div>';
      const marker = (state: string) =>
        win.getComputedStyle(
          doc.querySelector(`[data-pinkie-run="${state}"] .sidebar-recent-session__name`)!,
          "::before",
        );
      const ink = theme === "dark" ? "rgb(243, 166, 199)" : "rgb(233, 79, 145)";
      expect(marker("running").width).toBe("7px");
      expect(marker("running").boxShadow).toContain(ink);
      expect(marker("unread").backgroundColor).toBe(ink);
      expect(marker("attention").color).toBe("rgb(255, 255, 255)");
      expect(marker("attention").backgroundColor).toBe("rgb(194, 69, 124)");
      const legacyLink = doc.createElement("link");
      legacyLink.rel = "stylesheet";
      legacyLink.href = "data:text/css,/*laolao-run-status.css*/";
      doc.head.append(legacyLink);
      expect(marker("running").boxShadow).toContain("rgb(63, 143, 146)");
      legacyLink.setAttribute("data-pinkie-parked", "");
      expect(marker("running").boxShadow).toContain(ink);
      legacyLink.remove();
    } finally {
      frame.remove();
    }
  },
);
