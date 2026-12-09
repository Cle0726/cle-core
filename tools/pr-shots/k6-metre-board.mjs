// K6: Metre「总谱」console host (ported from laolao-metre-board.js, now installed
// from main.ts via metre-board-boot.ts, publishing window.__pinkieMetreBoard).
//
// Pinkie mode only: the board exists only in Metre. The script boots straight
// into Metre, opens the board through the host API and waits for the nine
// [data-metre-slot] cards. 1440 docks on the right; 820 falls back to the overlay.
//
// Legacy injection blocked: every request for laolao-metre-board.js is answered
// with an empty 200, so the panel in the shot is drawn by the cle-core module.
// laolao-metre-board.css is NOT blocked in this step: the styles move to
// ui/src/styles in the follow-up PR (two forced-priority rules need rework first).
// The script fails unless the .js was requested and blocked, and unless
// __pinkieMetreBoard is present (only cle-core can have published it).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const HOST_KEY = "__pinkieMetreBoard";
const BLOCKED = ["laolao-metre-board.js"];
const BLOCKED_RE = /\/laolao-metre-board\.js(?:\?|$)/;

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把三个声部排一下。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "三个声部已经排好。" }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "声部",
          displayName: "声部",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "三个声部已经排好。",
          updatedAt: now,
        },
      ],
    },
  },
};

// Coordinator 12:0x (kx8 report): on main the night board's pause key read as cream text on a
// cream fill (about 1.03:1). Measure both header keys at rest and hovered, with the legacy
// stylesheets still loaded, and require WCAG AA (4.5:1) for the enabled ones.
async function assertNightKeyContrast(page, board) {
  const measure = (selector) =>
    board.locator(selector).evaluate((el) => {
      const parse = (value) => {
        const nums = (value.match(/-?[\d.]+/g) || []).map(Number);
        if (value.startsWith("color(")) {
          const [r, g, b, a = 1] = nums;
          return [r * 255, g * 255, b * 255, a];
        }
        const [r, g, b, a = 1] = nums;
        return [r, g, b, a];
      };
      const layers = [];
      for (let node = el; node; node = node.parentElement) {
        const bg = parse(getComputedStyle(node).backgroundColor);
        if (bg[3] > 0) {
          layers.push(bg);
          if (bg[3] >= 1) {
            break;
          }
        }
      }
      let base = [255, 255, 255];
      for (const [r, g, b, a] of layers.toReversed()) {
        base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)];
      }
      const fg = parse(getComputedStyle(el).color);
      const ink = fg.slice(0, 3).map((c, i) => c * fg[3] + base[i] * (1 - fg[3]));
      const lum = (rgb) => {
        const [r, g, b] = rgb.map((c) => {
          const v = c / 255;
          return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const [hi, lo] = [lum(ink), lum(base)].toSorted((x, y) => y - x);
      const hex = (rgb) =>
        "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
      return {
        disabled: el.disabled,
        ratio: (hi + 0.05) / (lo + 0.05),
        ink: hex(ink),
        paper: hex(base),
      };
    });
  const pause = '[data-metre-action="pause"]';
  const stop = '[data-metre-action="stop"]';
  const rest = { pause: await measure(pause), stop: await measure(stop) };
  if (rest.pause.disabled) {
    throw new Error("night contrast check needs the pause key enabled (board-data enableActions)");
  }
  await board.locator(pause).hover();
  await page.waitForTimeout(300);
  const hovered = await measure(pause);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  const checks = [
    ["pause", rest.pause],
    ["pause:hover", hovered],
    ...(rest.stop.disabled ? [] : [["stop", rest.stop]]),
  ];
  for (const [label, m] of checks) {
    console.log(`night ${label}: ${m.ink} on ${m.paper} = ${m.ratio.toFixed(2)}:1`);
    if (m.ratio < 4.5) {
      throw new Error(
        `night ${label} key contrast ${m.ratio.toFixed(2)}:1 < 4.5:1 (${m.ink} on ${m.paper})`,
      );
    }
  }
}

await captureShots({
  name: "k6-metre-board",
  route: "chat",
  scenario,
  async setup({ page, theme }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      blocked.add(new URL(route.request().url()).pathname.split("/").pop());
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into Metre (the only mode the board opens in).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      localStorage.removeItem("pk.metre.board.width");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page
      .getByText("三个声部已经排好。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate((key) => {
      const host = globalThis[key];
      return Boolean(host && typeof host.open === "function" && Array.isArray(host.slots));
    }, HOST_KEY);
    if (!native) {
      throw new Error("__pinkieMetreBoard was not published by the cle-core module");
    }

    const opened = await page.evaluate((key) => globalThis[key].open(), HOST_KEY);
    if (!opened) {
      throw new Error("__pinkieMetreBoard.open() refused to open in Metre");
    }
    const board = page.locator("#pk-metre-board:not([hidden])");
    await board.waitFor({ timeout: 30_000 });
    await board.locator(".pk-metre-board__card").nth(8).waitFor({ timeout: 30_000 });
    const cards = await board.locator(".pk-metre-board__card").count();
    if (cards !== 9) {
      throw new Error(`expected 9 board cards, got ${cards}`);
    }
    const mode = await page.evaluate(() =>
      document.documentElement.getAttribute("data-metre-board"),
    );
    if (mode !== "dock" && mode !== "overlay") {
      throw new Error(`data-metre-board not set by the native host: ${mode}`);
    }
    if (theme === "dark") {
      await assertNightKeyContrast(page, board);
    }
    await page.waitForTimeout(400);
  },
});
