/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { createRunStatusRuntime } from "../../pages/chat/run-status-runtime.ts";
import toolStream from "../boot/834-tool-stream.css?raw";
import processPill from "../boot/875-process-card.css?raw";
import layoutCss from "../layout.css?raw";
import runCss from "./run-status.css?raw";
import toolRows from "./tool-rows.css?raw";

it.each(["run", "slow", "warn", "done", "ask"])(
  "keeps native theme-only and legacy marker status in parity for %s",
  (tone) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:760px;height:500px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const root = doc.documentElement;
      const style = doc.createElement("style");
      style.textContent = [
        runCss.replace(/^@import[^;]+;/gm, ""),
        processPill,
        toolRows,
        toolStream,
      ].join("\n");
      doc.head.append(style);
      doc.body.className = "agent-chat__composer-shell";
      doc.body.innerHTML = `<section class="pk-run pinkie-run-native is-shown" data-tone="${tone}"><div class="pinkie-run-native__details"><div class="pk-run__body"><span class="pk-run__text">状态</span><span class="pk-run__meta">已用 7 秒</span><button class="pk-run__btn">停下</button></div></div></section>
      <div class="pinkie-process"><div class="pinkie-status-pill" data-state="done"><span class="pinkie-status__phrase">完成</span></div><button class="chat-tool-msg-summary chat-tool-msg-summary--error"><span class="laolao-tool-dot" data-kind="read"></span>fixture</button></div>`;
      const win = frame.contentWindow!;
      const css = (selector: string) => win.getComputedStyle(doc.querySelector(selector)!);
      const status = () => [
        css(".pk-run__body").backgroundColor,
        css(".pk-run__body").backgroundImage,
        css(".pk-run__text").color,
        css(".pk-run__meta").color,
        css(".pk-run__btn").backgroundColor,
        css(".pinkie-status__phrase").color,
        css(".pinkie-status-pill").backgroundColor,
      ];
      root.dataset.pinkieNight = "";
      const legacy = status();
      expect(legacy[0]).toBe(tone === "ask" ? "rgba(58, 32, 48, 0.94)" : "rgba(36, 27, 41, 0.9)");
      expect(legacy[5]).toBe("rgb(205, 189, 198)");
      expect(legacy[6]).toBe("rgba(40, 30, 46, 0.9)");
      // White behind translucent dark glass is its least favorable case.
      const luminance = (rgb: number[]) =>
        rgb
          .map((c) => c / 255)
          .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
          .reduce((sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index], 0);
      const contrast = (foreground: string, background: string) => {
        const fg = foreground.match(/[\d.]+/g)!.map(Number);
        const [r, g, b, a] = background.match(/[\d.]+/g)!.map(Number);
        const bg = [r, g, b].map((c) => c * a + 255 * (1 - a));
        return (luminance(fg) + 0.05) / (luminance(bg) + 0.05);
      };
      expect(contrast(legacy[2], legacy[0])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(legacy[3], legacy[0])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(legacy[5], legacy[6])).toBeGreaterThanOrEqual(4.5);

      delete root.dataset.pinkieNight;
      root.dataset.themeMode = "dark";
      expect(status()).toEqual(legacy);
      delete root.dataset.themeMode;
      root.dataset.theme = "dark";
      expect(status()).toEqual(legacy);
      root.dataset.themeMode = "light";
      expect(status()[1]).toContain("linear-gradient");
      expect(status()[2]).toBe(
        tone === "ask" || tone === "run" ? "rgb(98, 50, 71)" : "rgb(131, 26, 74)",
      );
      // Stage marker and arriving legacy dot must not draw a second dot, nor hide error meaning.
      const row = doc.querySelector(".chat-tool-msg-summary")!;
      expect(win.getComputedStyle(row, "::before").display).toBe("none");
      expect(css(".laolao-tool-dot").backgroundColor).toBe("rgb(229, 72, 77)");
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"])(
  "preserves opaque narrow ask panel and new message border in %s",
  (theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:390px;height:500px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.dataset.themeMode = theme;
      const style = doc.createElement("style");
      style.textContent = runCss.replace(/^@import[^;]+;/gm, "");
      doc.head.append(style);
      doc.body.innerHTML =
        '<div class="agent-chat__composer-shell"><div class="pinkie-run-native-container"><section class="pinkie-run-native is-open" data-tone="ask"><div class="pk-run__dot"></div><div class="pk-run__body"><span class="pk-run__text">状态</span><span class="pk-run__meta">等你</span><div class="pk-run__actions"></div></div></section></div><button class="chat-new-messages">新消息</button></div>';
      const css = (selector: string) =>
        frame.contentWindow!.getComputedStyle(doc.querySelector(selector)!);
      expect(css(".chat-new-messages").borderTopColor).toBe(
        theme === "dark" ? "rgb(154, 127, 141)" : "rgb(192, 80, 127)",
      );
      if (theme === "dark") {
        expect(css(".pk-run__body").backgroundColor).toBe("rgb(58, 32, 48)");
      } else {
        expect(css(".pk-run__body").backgroundImage).toContain("rgb(255, 230, 240)");
        expect(css(".pk-run__body").backgroundImage).toContain("rgb(255, 240, 246)");
      }
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"])(
  "styles the retained fixed .pk-run bar without the retired stylesheet in %s",
  (theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:760px;height:500px;border:0";
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.dataset.themeMode = theme;
      const style = doc.createElement("style");
      style.textContent = runCss.replace(/^@import[^;]+;/gm, "");
      doc.head.append(style);
      doc.body.innerHTML =
        '<section class="pk-run is-shown" data-layout="bar" data-tone="ask"><button class="pk-run__dot" aria-label="展开"></button><div class="pk-run__body"><span class="pk-run__text">等你确认</span><span class="pk-run__meta">已用 7 秒</span><div class="pk-run__actions"><button class="pk-run__btn" data-act="answer">去确认</button></div></div></section>';
      const section = doc.querySelector<HTMLElement>("section")!;
      const css = (selector: string) =>
        frame.contentWindow!.getComputedStyle(doc.querySelector(selector)!);
      expect(css(".pk-run").position).toBe("fixed");
      expect(css(".pk-run").height).toBe("34px");
      expect(css(".pk-run__body").display).toBe("flex");
      expect(css(".pk-run__body").borderRadius).toBe("17px");
      expect(css(".pk-run__dot").display).toBe("none");
      expect(css(".pk-run__meta").fontSize).toBe("12px");
      expect(css(".pk-run__meta").color).toBe(
        theme === "dark" ? "rgb(179, 159, 170)" : "rgb(140, 90, 115)",
      );
      expect(css(".pk-run__btn").height).toBe("26px");
      expect(css(".pk-run__btn").backgroundColor).toBe(
        theme === "dark" ? "rgb(176, 70, 111)" : "rgb(183, 61, 115)",
      );
      section.dataset.layout = "dot";
      expect(css(".pk-run__dot").display).toBe("grid");
      expect(css(".pk-run__dot").pointerEvents).toBe("auto");
      expect(css(".pk-run__body").visibility).toBe("hidden");
      expect(css(".pk-run__body").pointerEvents).toBe("none");
      section.classList.add("is-open");
      expect(css(".pk-run__body").visibility).toBe("visible");
      expect(css(".pk-run__body").pointerEvents).toBe("auto");
      expect(css(".pk-run__btn").height).toBe("32px");
      if (theme === "dark") {
        expect(css(".pk-run__body").backgroundColor).toBe("rgb(58, 32, 48)");
      } else {
        expect(css(".pk-run__body").backgroundImage).toContain("rgb(255, 230, 240)");
        expect(css(".pk-run__body").backgroundImage).toContain("rgb(255, 240, 246)");
      }
      section.dataset.layout = "bar";
      section.classList.remove("is-shown");
      expect(css(".pk-run__body").pointerEvents).toBe("none");
      section.hidden = true;
      expect(css(".pk-run").display).toBe("none");
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"])("keeps the legacy attention glyph font and geometry in %s", (theme) => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.themeMode = theme;
    const style = doc.createElement("style");
    style.textContent = layoutCss.replace(/^@import[^;]+;/gm, "");
    doc.head.append(style);
    doc.body.innerHTML =
      '<div class="sidebar-recent-session" data-pinkie-run="attention"><span class="sidebar-recent-session__name" style="font: 500 13px/1.55 system-ui">Attention</span></div>';
    const marker = frame.contentWindow!.getComputedStyle(
      doc.querySelector(".sidebar-recent-session__name")!,
      "::before",
    );
    expect(marker.content).toBe('"!"');
    expect(marker.width).toBe("13px");
    expect(marker.height).toBe("13px");
    expect(marker.fontSize).toBe("10px");
    expect(marker.lineHeight).toBe("13px");
    expect(marker.fontWeight).toBe("700");
    expect(marker.fontFamily).toBe("-apple-system, BlinkMacSystemFont, sans-serif");
  } finally {
    frame.remove();
  }
});

it("dispatches the native bridge render and coalesced liveness check in Chromium with synthetic requests", async () => {
  const calls: string[] = [];
  const views: unknown[] = [];
  const key = "agent:project:synthetic-browser";
  const runtime = createRunStatusRuntime({
    request: async (method) => {
      calls.push(method);
      if (method === "sessions.list") {
        return { sessions: [{ key, hasActiveRun: false }] };
      }
      return method === "pinkie.run.status" ? { active: true, runId: "synthetic-run" } : null;
    },
    onChange: () => {},
    emit: (event, detail) => {
      if (event === "pinkie:run-view") {
        views.push(detail);
      }
    },
    isActive: () => true,
  });
  try {
    await runtime.selectSession(key);
    runtime.event(
      {
        event: "agent",
        payload: {
          sessionKey: key,
          runId: "synthetic-run",
          stream: "lifecycle",
          data: { phase: "start" },
        },
      },
      Date.now() - 60_000,
    );
    const bridgeKey = "__pinkieRunStatus";
    const bridge = (
      window as Window & {
        [bridgeKey]?: {
          render: (force?: boolean) => void;
          verifyAlive: (sessionKey?: string) => Promise<void>;
        };
      }
    )[bridgeKey]!;
    calls.length = 0;
    bridge.render(true);
    expect(views).toHaveLength(1);
    expect(calls).toEqual([]);
    await Promise.all([bridge.verifyAlive(), bridge.verifyAlive(key)]);
    expect(calls).toEqual(["sessions.list"]);
    expect(runtime.view().kind).toBe("interrupted");
  } finally {
    runtime.dispose();
  }
});
